/**
 * Модельний тест запису тренувань у SQLite: довільна послідовність дій
 * життєвого циклу (створити, додати вправу й підхід, видалити підхід чи
 * вправу, завершити, видалити тренування) крутиться на референсній моделі в
 * памʼяті, а diff моделі пишеться в справжній SQLite (sqlite-wasm воркера). Після кожного запису
 * читач бачить рівно модель, а outbox, програний як «останній оп на id»,
 * дає серверу ті самі живі рядки. Запис пачкою кількох дій і повтор того
 * самого запису не змінюють результату.
 */
import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";

import { ensureOutboxSchema } from "../../../../../core/syncEngine/outboxSchema.js";
import { EMPTY_FIZRUK_DUAL_WRITE_STATE } from "../../fizrukDualWriteState.js";
import {
  clearFizrukSqliteCache,
  refreshFizrukSqliteState,
} from "../../sqliteReader.js";
import { applyFizrukDualWriteOps } from "../adapter.js";
import {
  diffFizrukDualWriteOps,
  type FizrukWorkoutSnapshot,
} from "../diff/index.js";
import {
  createWorkerTestSqlite,
  type WorkerTestSqlite,
} from "./workerTestSqlite.js";

const UID = "user-1";
const silent = () => {};

type Cmd =
  | { t: "create" }
  | { t: "addItem"; w: number }
  | { t: "addSet"; w: number; i: number; kg: number; reps: number }
  | { t: "deleteSet"; w: number; i: number; s: number }
  | { t: "removeItem"; w: number; i: number }
  | { t: "finish"; w: number }
  | { t: "deleteWorkout"; w: number }
  | { t: "flush"; repeat: boolean };

const idx = fc.nat({ max: 7 });
// Ваги: без перекосу в бік додавання підходи майже не народжуються, бо
// їм потрібен ланцюжок «створити -> вправа -> підхід».
const cmdArb: fc.Arbitrary<Cmd> = fc.oneof(
  { weight: 2, arbitrary: fc.constant<Cmd>({ t: "create" }) },
  {
    weight: 3,
    arbitrary: fc.record({ t: fc.constant("addItem" as const), w: idx }),
  },
  {
    weight: 6,
    arbitrary: fc.record({
      t: fc.constant("addSet" as const),
      w: idx,
      i: idx,
      kg: fc.integer({ min: 0, max: 200 }),
      reps: fc.integer({ min: 0, max: 20 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      t: fc.constant("deleteSet" as const),
      w: idx,
      i: idx,
      s: idx,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      t: fc.constant("removeItem" as const),
      w: idx,
      i: idx,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ t: fc.constant("finish" as const), w: idx }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ t: fc.constant("deleteWorkout" as const), w: idx }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      t: fc.constant("flush" as const),
      repeat: fc.boolean(),
    }),
  },
);

function pick<T>(list: readonly T[], n: number): T | undefined {
  return list.length > 0 ? list[n % list.length] : undefined;
}

/** Референсна модель: незмінні оновлення, як у `useWorkoutsLifecycle`. */
function step(
  workouts: FizrukWorkoutSnapshot[],
  cmd: Cmd,
  seq: { n: number },
): FizrukWorkoutSnapshot[] {
  const target = "w" in cmd ? pick(workouts, cmd.w) : undefined;
  const replace = (next: FizrukWorkoutSnapshot) =>
    workouts.map((w) => (w.id === next.id ? next : w));
  switch (cmd.t) {
    case "create": {
      seq.n += 1;
      const startedAt = new Date(
        Date.UTC(2026, 4, 1) + seq.n * 3_600_000,
      ).toISOString();
      return [
        ...workouts,
        {
          id: `w${seq.n}`,
          startedAt,
          endedAt: null,
          items: [],
          groups: [],
          warmup: null,
          cooldown: null,
          note: "",
        },
      ];
    }
    case "addItem": {
      if (!target) return workouts;
      seq.n += 1;
      return replace({
        ...target,
        items: [
          ...target.items,
          {
            id: `i${seq.n}`,
            exerciseId: "bench_press_barbell",
            nameUk: "Жим",
            primaryGroup: "chest",
            musclesPrimary: ["chest"],
            musclesSecondary: [],
            type: "strength",
            sets: [],
          },
        ],
      });
    }
    case "addSet":
    case "deleteSet":
    case "removeItem": {
      const item = target && pick(target.items, cmd.i);
      if (!target || !item) return workouts;
      const items =
        cmd.t === "removeItem"
          ? target.items.filter((it) => it.id !== item.id)
          : target.items.map((it) => {
              if (it.id !== item.id) return it;
              const sets = [...(it.sets ?? [])];
              if (cmd.t === "addSet")
                sets.push({ weightKg: cmd.kg, reps: cmd.reps });
              else if (sets.length > 0) sets.splice(cmd.s % sets.length, 1);
              return { ...it, sets };
            });
      return replace({ ...target, items });
    }
    case "finish":
      return target && target.endedAt === null
        ? replace({
            ...target,
            endedAt: new Date(
              Date.parse(target.startedAt) + 1_800_000,
            ).toISOString(),
          })
        : workouts;
    case "deleteWorkout":
      return target ? workouts.filter((w) => w.id !== target.id) : workouts;
    case "flush":
      return workouts;
  }
}

function project(workouts: readonly FizrukWorkoutSnapshot[]) {
  return [...workouts]
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .map((w) => ({
      id: w.id,
      endedAt: w.endedAt,
      items: w.items.map((it) => ({
        id: it.id,
        sets: (it.sets ?? []).map((s) => [s.weightKg, s.reps]),
      })),
    }));
}

function liveIds(workouts: readonly FizrukWorkoutSnapshot[]) {
  const items = workouts.flatMap((w) => w.items);
  return {
    fizruk_workouts: workouts.map((w) => w.id).sort(),
    fizruk_workout_items: items.map((it) => it.id).sort(),
    fizruk_workout_sets: items
      .flatMap((it) => (it.sets ?? []).map((_, k) => `${it.id}:s${k}`))
      .sort(),
  };
}

async function outboxLiveIds(handle: WorkerTestSqlite) {
  const rows = await handle.client.all<{
    table_name: string;
    op: string;
    row: string;
  }>(`SELECT table_name, op, row FROM sync_op_outbox ORDER BY id`);
  const last = new Map<string, Map<string, string>>();
  for (const r of rows) {
    const byId = last.get(r.table_name) ?? new Map<string, string>();
    byId.set((JSON.parse(r.row) as { id: string }).id, r.op);
    last.set(r.table_name, byId);
  }
  const live = (table: string) =>
    [...(last.get(table) ?? new Map<string, string>()).entries()]
      .filter(([, op]) => op !== "delete")
      .map(([id]) => id)
      .sort();
  return {
    fizruk_workouts: live("fizruk_workouts"),
    fizruk_workout_items: live("fizruk_workout_items"),
    fizruk_workout_sets: live("fizruk_workout_sets"),
  };
}

let handle: WorkerTestSqlite | null = null;
afterEach(async () => {
  await handle?.close();
  handle = null;
  clearFizrukSqliteCache();
});

describe("запис тренувань у SQLite проти моделі", () => {
  it("після кожного запису читач і outbox збігаються з моделлю", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(cmdArb, { minLength: 1, maxLength: 40, size: "max" }),
        async (cmds) => {
          await handle?.close();
          // Воркерний клієнт з атомарним `batch`: адаптер іде прод-шляхом.
          handle = await createWorkerTestSqlite();
          const db = handle;
          await ensureOutboxSchema(db.legacyClient);
          const seq = { n: 0 };
          let tick = 0;
          let written: FizrukWorkoutSnapshot[] = [];
          let model: FizrukWorkoutSnapshot[] = [];

          const flush = async (repeat: boolean) => {
            const ops = diffFizrukDualWriteOps(
              { ...EMPTY_FIZRUK_DUAL_WRITE_STATE, workouts: written },
              { ...EMPTY_FIZRUK_DUAL_WRITE_STATE, workouts: model },
            );
            for (let k = 0; k < (repeat ? 2 : 1); k++) {
              tick += 1;
              const result = await applyFizrukDualWriteOps(db.client, ops, {
                userId: UID,
                clientTs: new Date(Date.UTC(2026, 5, 1) + tick).toISOString(),
                logger: silent,
              });
              expect(result.errored).toBe(0);
            }
            written = model;
            const read = await refreshFizrukSqliteState(db.client, UID);
            expect(project(read.workouts as FizrukWorkoutSnapshot[])).toEqual(
              project(model),
            );
            expect(await outboxLiveIds(db)).toEqual(liveIds(model));
          };

          for (const cmd of cmds) {
            if (cmd.t === "flush") await flush(cmd.repeat);
            else model = step(model, cmd, seq);
          }
          await flush(false);
        },
      ),
      { numRuns: 50 },
    );
    // ponytail: свіжий sqlite-wasm з міграціями на кожен прогін коштує
    // сотні мс, тож 50 прогонів і щедра стеля замість дефолтних 5 с.
  }, 180_000);
});
