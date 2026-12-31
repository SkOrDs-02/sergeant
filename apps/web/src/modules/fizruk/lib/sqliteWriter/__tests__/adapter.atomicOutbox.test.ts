import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ensureOutboxSchema } from "../../../../../core/syncEngine/outboxSchema.js";
import { applyFizrukDualWriteOps } from "../adapter.js";
import type { FizrukDualWriteOp } from "../diff/index.js";
import {
  createWorkerTestSqlite,
  type WorkerTestSqlite,
} from "./workerTestSqlite.js";

/**
 * FULL-20261129-FIZRUK-14: рядок Фізрука і його оп у `sync_op_outbox`
 * комітяться однією транзакцією у воркері (повідомлення `batch`). Тести на
 * справжньому виконавці воркера і sqlite-wasm.
 */

let db: WorkerTestSqlite;
const UID = "user-1";
const TS1 = "2026-05-01T10:00:00.000Z";
const TS2 = "2026-05-01T11:00:00.000Z";
const TS3 = "2026-05-01T12:00:00.000Z";
const silent = () => {};

type Set = { weightKg: number; reps: number; done: boolean };

function workout(sets: Set[]): FizrukDualWriteOp {
  return {
    kind: "workout-upsert",
    workout: {
      id: "w1",
      startedAt: "2026-05-01T10:00:00Z",
      endedAt: "2026-05-01T11:00:00Z",
      items: [
        {
          id: "bench",
          exerciseId: "bench",
          nameUk: "Жим",
          primaryGroup: "chest",
          musclesPrimary: ["chest"],
          musclesSecondary: [],
          type: "strength",
          sets,
        },
      ],
      groups: [],
      warmup: null,
      cooldown: null,
      note: "",
    },
  };
}

const sets = (n: number, reps = 10): Set[] =>
  Array.from({ length: n }, (_, i) => ({
    weightKg: 60 + i,
    reps,
    done: true,
  }));

const apply = (
  ops: FizrukDualWriteOp[],
  clientTs: string,
  extra: { replay?: boolean; legacy?: boolean } = {},
) =>
  applyFizrukDualWriteOps(extra.legacy ? db.legacyClient : db.client, ops, {
    userId: UID,
    clientTs,
    logger: silent,
    replay: extra.replay,
  });

async function outbox(): Promise<
  { table_name: string; op: string; id: string; client_ts: string }[]
> {
  const rows = await db.client.all<{
    table_name: string;
    op: string;
    row: string;
    client_ts: string;
  }>(`SELECT table_name, op, row, client_ts FROM sync_op_outbox ORDER BY id`);
  return rows.map((r) => ({
    table_name: r.table_name,
    op: r.op,
    id: (JSON.parse(r.row) as { id: string }).id,
    client_ts: r.client_ts,
  }));
}

async function setRows(): Promise<
  { id: string; reps: number; deleted_at: string | null }[]
> {
  return db.client.all(
    `SELECT id, reps, deleted_at FROM fizruk_workout_sets ORDER BY id`,
  );
}

beforeEach(async () => {
  db = await createWorkerTestSqlite();
});
afterEach(() => db.close());

describe("атомарний запис рядка й опа черги (FIZRUK-14)", () => {
  it("збій посеред транзакції (після рядка, до outbox) не лишає ні рядка, ні опа", async () => {
    // Оп черги підходу ламаємо всередині пакета: рядки до нього вже
    // виконані в транзакції, тож це рівно вікно «рядок є, опа нема».
    db.rewriteBatch = (statements) =>
      statements.map((s) =>
        /INTO sync_op_outbox/i.test(s.sql) &&
        String(s.bind[1]) === "fizruk_workout_sets"
          ? { ...s, sql: "INSERT INTO no_such_table VALUES (1)" }
          : s,
      );
    const failed = await apply([workout(sets(2))], TS1);
    expect(failed).toEqual({ applied: 0, errored: 1, skipped: 0 });
    expect(await setRows()).toEqual([]);
    expect(await outbox()).toEqual([]);
    const workouts = await db.client.all(`SELECT id FROM fizruk_workouts`);
    expect(workouts).toEqual([]);

    // Реплей (запис журналу цієї версії: без обходу «не змінився») пише все
    // один раз, повторний реплей нічого не додає.
    db.rewriteBatch = null;
    await apply([workout(sets(2))], TS1, { replay: false });
    const first = await outbox();
    expect(first.map((r) => r.table_name).sort()).toEqual([
      "fizruk_workout_items",
      "fizruk_workout_sets",
      "fizruk_workout_sets",
      "fizruk_workouts",
    ]);
    await apply([workout(sets(2))], TS1, { replay: false });
    expect(await outbox()).toEqual(first);
  });

  it("збій постановки в чергу (читання для дедупу) псує пакет цілим", async () => {
    const broken = {
      ...db.client,
      all: async <R extends Record<string, unknown>>(
        sql: string,
        params?: readonly unknown[],
      ): Promise<R[]> => {
        if (/FROM sync_op_outbox/i.test(sql)) throw new Error("SQLITE_BUSY");
        return db.client.all<R>(sql, params);
      },
    };
    const result = await applyFizrukDualWriteOps(broken, [workout(sets(1))], {
      userId: UID,
      clientTs: TS1,
      logger: silent,
    });
    expect(result.errored).toBe(1);
    expect(await setRows()).toEqual([]);
    expect(await outbox()).toEqual([]);
  });

  it("відхилений SQLite-обмеженням рядок outbox відкочує тренування", async () => {
    await ensureOutboxSchema(db.client);
    await db.client.exec(`
      ALTER TABLE sync_op_outbox ADD COLUMN qa_guard INTEGER
        CHECK (table_name <> 'fizruk_workout_sets')
    `);
    const op = workout(sets(1));

    expect(await apply([op], TS1)).toEqual({
      applied: 0,
      errored: 1,
      skipped: 0,
    });
    expect(await db.client.all("SELECT id FROM fizruk_workouts")).toEqual([]);
    expect(await setRows()).toEqual([]);
    expect(await outbox()).toEqual([]);

    await db.client.exec("ALTER TABLE sync_op_outbox DROP COLUMN qa_guard");
    expect(await apply([op], TS1, { replay: false })).toEqual({
      applied: 1,
      errored: 0,
      skipped: 0,
    });
    expect(await outbox()).toContainEqual({
      table_name: "fizruk_workout_sets",
      op: "insert",
      id: "bench:s0",
      client_ts: TS1,
    });
  });

  it("повтор того самого ключа ідемпотентності лишає одну операцію в пакеті", async () => {
    db.rewriteBatch = (statements) =>
      statements.flatMap((statement) =>
        /INTO sync_op_outbox/i.test(statement.sql)
          ? [statement, statement]
          : [statement],
      );

    expect(await apply([workout(sets(1))], TS1)).toEqual({
      applied: 1,
      errored: 0,
      skipped: 0,
    });
    expect(
      (await outbox()).filter(
        (row) => row.table_name === "fizruk_workout_sets",
      ),
    ).toEqual([
      {
        table_name: "fizruk_workout_sets",
        op: "insert",
        id: "bench:s0",
        client_ts: TS1,
      },
    ]);
    expect(await setRows()).toHaveLength(1);
  });

  it.each(["{", "null"])(
    "новий запис доходить до черги за непридатного попереднього payload %s",
    async (invalidPayload) => {
      await apply([workout(sets(1))], TS1);
      await db.client.run(
        "UPDATE sync_op_outbox SET row = ? WHERE table_name = 'fizruk_workout_sets'",
        [invalidPayload],
      );

      expect(await apply([workout(sets(1, 12))], TS2)).toEqual({
        applied: 1,
        errored: 0,
        skipped: 0,
      });
      expect(await setRows()).toEqual([
        { id: "bench:s0", reps: 12, deleted_at: null },
      ]);
      const queued = await db.client.all<{ row: string; client_ts: string }>(
        `SELECT row, client_ts FROM sync_op_outbox
          WHERE table_name = 'fizruk_workout_sets' ORDER BY id DESC`,
      );
      expect(queued).toHaveLength(2);
      expect(queued[0]?.client_ts).toBe(TS2);
      expect(JSON.parse(queued[0]!.row)).toMatchObject({
        id: "bench:s0",
        reps: 12,
      });
      expect(queued[1]?.row).toBe(invalidPayload);
    },
  );

  it("пакет анонімного тренування зберігається локально без записів у черзі", async () => {
    await ensureOutboxSchema(db.client);
    const result = await applyFizrukDualWriteOps(
      db.client,
      [workout(sets(1))],
      {
        userId: "local-anon",
        clientTs: TS1,
        logger: silent,
      },
    );

    expect(result).toEqual({ applied: 1, errored: 0, skipped: 0 });
    expect(await setRows()).toEqual([
      { id: "bench:s0", reps: 10, deleted_at: null },
    ]);
    expect(await outbox()).toEqual([]);
  });

  it("два пристрої: зміна одного підходу шле лише його, чужий підхід не затирається (FIZRUK-2)", async () => {
    await apply([workout(sets(2))], TS1);
    const baseline = (await outbox()).length;

    // Пристрій B змінив s1 (pull застосував новіший рядок локально).
    await db.client.run(
      `UPDATE fizruk_workout_sets SET reps = 3, updated_at = ? WHERE id = ?`,
      [TS2, "bench:s1"],
    );
    // Пристрій A у застарілому знімку змінює лише s0.
    const stale = sets(2);
    stale[0] = { ...stale[0]!, reps: 12 };
    stale[1] = { ...stale[1]!, reps: 3 };
    await apply([workout(stale)], TS3);

    const fresh = (await outbox()).slice(baseline);
    expect(fresh).toEqual([
      {
        table_name: "fizruk_workout_sets",
        op: "insert",
        id: "bench:s0",
        client_ts: TS3,
      },
    ]);
  });

  it("видалений підхід їде tombstone-ом тією ж транзакцією (FIZRUK-1)", async () => {
    await apply([workout(sets(3))], TS1);
    const baseline = (await outbox()).length;
    db.resetCalls();

    await apply([workout(sets(2))], TS2);

    const fresh = (await outbox()).slice(baseline);
    expect(fresh).toEqual([
      {
        table_name: "fizruk_workout_sets",
        op: "delete",
        id: "bench:s2",
        client_ts: TS2,
      },
    ]);
    expect((await setRows()).find((r) => r.id === "bench:s2")?.deleted_at).toBe(
      TS2,
    );
    // Рядок і tombstone — одне повідомлення `batch`, окремих `run` немає.
    expect(db.calls["batch"]).toBe(1);
    expect(db.calls["run"]).toBeUndefined();
  });

  it("реплей після успішного атомарного запису нічого не шле повторно", async () => {
    await apply([workout(sets(2))], TS1);
    const before = await outbox();
    await apply([workout(sets(2))], TS1, { replay: false });
    expect(await outbox()).toEqual(before);
  });

  it("звичайний запис без змін не шле незмінених рядків і не робить пакета", async () => {
    await apply([workout(sets(3))], TS1);
    const before = await outbox();
    db.resetCalls();
    await apply([workout(sets(3))], TS2);
    expect(await outbox()).toEqual(before);
    // Порожній пакет воркеру не відправляється. Апдейт `reconcile` (без
    // жодного рядка під умовою) у пакеті є, тож пакет один.
    expect(db.calls["run"]).toBeUndefined();
  });

  it("читає підходи п’яти вправ одним запитом і шле лише змінений", async () => {
    const op = workout(sets(3));
    if (op.kind !== "workout-upsert") throw new Error("wrong fixture");
    const items = Array.from({ length: 5 }, (_, i) => ({
      ...op.workout.items[0]!,
      id: `item-${i}`,
      sets: sets(3),
    }));
    op.workout.items.splice(0, 1, ...items);
    await apply([op], TS1);
    const before = (await outbox()).length;
    items[3]!.sets[2]!.reps = 17;
    db.resetCalls();
    await apply([op], TS2);
    expect(db.calls).toEqual({ all: 10, batch: 1 });
    expect((await outbox()).slice(before)).toEqual([
      {
        table_name: "fizruk_workout_sets",
        op: "insert",
        id: "item-3:s2",
        client_ts: TS2,
      },
    ]);
    expect((await setRows()).find((row) => row.id === "item-3:s2")?.reps).toBe(
      17,
    );
  });

  it.each([false, true])(
    "надсилає лише перейменовану вправу (збій пакетного читання %s)",
    async (fail) => {
      const op = workout(sets(2));
      if (op.kind !== "workout-upsert") throw new Error("wrong fixture");
      const other = { ...op.workout.items[0]!, id: "second", sets: sets(2) };
      op.workout.items.push(other);
      await apply([op], TS1);
      const before = (await outbox()).length;
      other.nameUk = "Жим із паузою";
      let attempts = 0;
      const client = {
        ...db.client,
        all: async <R extends Record<string, unknown>>(
          sql: string,
          params?: readonly unknown[],
        ): Promise<R[]> => {
          if (
            /SELECT id, workout_id,[\s\S]+FROM fizruk_workout_items/i.test(sql)
          ) {
            attempts++;
            if (fail) throw new Error("SQLITE_BUSY");
          }
          return db.client.all<R>(sql, params);
        },
      };
      const result = await applyFizrukDualWriteOps(client, [op], {
        userId: UID,
        clientTs: TS2,
        logger: silent,
      });
      expect(attempts).toBe(1);
      expect(result.errored).toBe(0);
      expect((await outbox()).slice(before)).toEqual([
        {
          table_name: "fizruk_workout_items",
          op: "insert",
          id: "second",
          client_ts: TS2,
        },
      ]);
    },
  );
  it("за помилки читання всіх підходів звіряє їх по одному", async () => {
    await apply([workout(sets(3))], TS1);
    const before = await outbox();
    let failed = false;
    const broken = {
      ...db.client,
      all: async <R extends Record<string, unknown>>(
        sql: string,
        params?: readonly unknown[],
      ): Promise<R[]> => {
        if (/FROM fizruk_workout_sets[\s\S]+workout_item_id IN \(/i.test(sql)) {
          failed = true;
          throw new Error("SQLITE_BUSY");
        }
        return db.client.all<R>(sql, params);
      },
    };
    const result = await applyFizrukDualWriteOps(broken, [workout(sets(3))], {
      userId: UID,
      clientTs: TS2,
      logger: silent,
    });
    expect(failed).toBe(true);
    expect(result.errored).toBe(0);
    expect(await outbox()).toEqual(before);
  });

  it("вартість: один підхід у тренуванні з 30 підходами — звернень до воркера не більше, ніж покроково", async () => {
    const base = sets(30);
    await apply([workout(base)], TS1);
    const changed = sets(30);
    changed[7] = { ...changed[7]!, reps: 11 };

    // Схема черги на клієнті доводиться раз на партицію: не рахуємо її.
    await ensureOutboxSchema(db.legacyClient);
    db.resetCalls();
    await apply([workout(changed)], TS2, { legacy: true });
    const legacyCalls = { ...db.calls };
    const legacyTotal = Object.values(legacyCalls).reduce((a, b) => a + b, 0);

    const again = sets(30);
    again[7] = { ...again[7]!, reps: 12 };
    db.resetCalls();
    await apply([workout(again)], TS3);
    const atomicCalls = { ...db.calls };
    const atomicTotal = Object.values(atomicCalls).reduce((a, b) => a + b, 0);

    // Пакет читає тренування, вправу і всі підходи, робить два reconcile та один дедуп.
    expect(legacyCalls).toEqual({ all: 37, run: 4 });
    expect(atomicCalls).toEqual({ all: 6, batch: 1 });
    expect(atomicTotal).toBeLessThan(legacyTotal);
  });
});

describe("каскад у пакеті не чіпає рядків, записаних раніше в тому ж пакеті", () => {
  const withItems = (
    id: string,
    items: Extract<
      FizrukDualWriteOp,
      { kind: "workout-upsert" }
    >["workout"]["items"],
  ): FizrukDualWriteOp => {
    const base = workout([]) as Extract<
      FizrukDualWriteOp,
      { kind: "workout-upsert" }
    >;
    return { kind: "workout-upsert", workout: { ...base.workout, id, items } };
  };
  const itemX = (
    workout([{ weightKg: 60, reps: 10, done: true }]) as Extract<
      FizrukDualWriteOp,
      { kind: "workout-upsert" }
    >
  ).workout.items[0]!;
  const x = { ...itemX, id: "x" };

  for (const mode of ["atomic", "legacy"] as const) {
    it(`вправа x переходить з A в B, B оброблено раніше за A (${mode})`, async () => {
      const legacy = mode === "legacy";
      await apply([withItems("A", [x]), withItems("B", [])], TS1, { legacy });
      const baseline = (await outbox()).length;

      await apply([withItems("B", [x]), withItems("A", [])], TS2, { legacy });

      const sets = await db.client.all<{
        id: string;
        deleted_at: string | null;
      }>(`SELECT id, deleted_at FROM fizruk_workout_sets WHERE id = 'x:s0'`);
      expect(sets).toEqual([{ id: "x:s0", deleted_at: null }]);
      const item = await db.client.all<{
        workout_id: string;
        deleted_at: string | null;
      }>(
        `SELECT workout_id, deleted_at FROM fizruk_workout_items WHERE id = 'x'`,
      );
      expect(item).toEqual([{ workout_id: "B", deleted_at: null }]);

      const fresh = (await outbox()).slice(baseline);
      expect(fresh.filter((r) => r.op === "delete")).toEqual([]);
      expect(fresh).toContainEqual({
        table_name: "fizruk_workout_items",
        op: "insert",
        id: "x",
        client_ts: TS2,
      });
    });
  }

  it("видалення A, з якого x щойно перенесено в B, не тягне x і x:s0", async () => {
    await apply([withItems("A", [x]), withItems("B", [])], TS1);
    const baseline = (await outbox()).length;

    await apply(
      [withItems("B", [x]), { kind: "workout-delete", workoutId: "A" }],
      TS2,
    );

    const live = await db.client.all<{ id: string }>(
      `SELECT id FROM fizruk_workout_sets WHERE id = 'x:s0' AND deleted_at IS NULL`,
    );
    expect(live).toEqual([{ id: "x:s0" }]);
    const deletes = (await outbox())
      .slice(baseline)
      .filter((r) => r.op === "delete")
      .map((r) => r.id);
    expect(deletes).toEqual(["A"]);
  });
});
