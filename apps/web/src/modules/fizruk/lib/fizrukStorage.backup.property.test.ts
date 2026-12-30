// @vitest-environment jsdom
/**
 * Повний бекап Фізрука на довільних даних: експорт → файл (JSON) → імпорт
 * дає той самий стан, а `merge` не стирає зрізів і рядків, яких файл не везе.
 */
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const writeSpy = vi.hoisted(() => vi.fn());

vi.mock("./sqliteWriter/index", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./sqliteWriter/index")>();
  return {
    ...actual,
    isFizrukDualWriteRegistered: () => true,
    dualWriteFizrukState: writeSpy,
  };
});

import { EXERCISE_MEASURES } from "@sergeant/fizruk-domain/domain";
import {
  applyFizrukFullBackupPayload,
  buildFizrukFullBackupPayload,
} from "./fizrukStorage";
import type { FizrukDualWriteState } from "./sqliteWriter/diff/index";
import { diffFizrukDualWriteOps } from "./sqliteWriter/diff/index";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "./sqliteReader";

const RUNS = { numRuns: 60 };
const T0 = Date.UTC(2026, 0, 1);

const idArb = fc.stringMatching(/^[a-z0-9_-]{1,12}$/);
const isoArb = fc
  .integer({ min: T0, max: T0 + 300 * 86_400_000 })
  .map((ms) => new Date(ms).toISOString());

const setArb = fc.record({
  weightKg: fc.integer({ min: 0, max: 300 }),
  reps: fc.integer({ min: 0, max: 30 }),
});

const workoutArb = fc.record({
  id: idArb,
  startedAt: isoArb,
  endedAt: fc.option(isoArb, { nil: null }),
  note: fc.string({ maxLength: 20 }),
  items: fc.array(
    fc.record({
      id: idArb,
      exerciseId: fc.constantFrom("bench_press_barbell", "squat_barbell"),
      nameUk: fc.string({ maxLength: 12 }),
      primaryGroup: fc.constantFrom("chest", "quadriceps"),
      musclesPrimary: fc.constant(["chest"]),
      musclesSecondary: fc.constant([]),
      type: fc.constant("strength"),
      sets: fc.array(setArb, { maxLength: 4 }),
    }),
    { maxLength: 3 },
  ),
  groups: fc.constant([]),
  warmup: fc.constant(null),
  cooldown: fc.constant(null),
});

const cacheArb = fc.record({
  workouts: fc.uniqueArray(workoutArb, { selector: (w) => w.id, maxLength: 5 }),
  customExercises: fc.uniqueArray(
    fc.record({
      id: idArb.map((s) => `custom_${s}`),
      name: fc.record({ uk: fc.string({ maxLength: 12 }) }),
      primaryGroup: fc.constantFrom("chest", "back"),
    }),
    { selector: (e) => e.id, maxLength: 4 },
  ),
  measurements: fc.uniqueArray(
    fc.record({
      id: idArb,
      at: isoArb,
      weightKg: fc.option(fc.integer({ min: 40, max: 150 }), { nil: null }),
    }),
    { selector: (m) => m.id, maxLength: 4 },
  ),
  injuries: fc.uniqueArray(
    fc.record({
      id: idArb,
      site: fc.constantFrom("knee", "shoulder", "lower_back"),
      startedAt: isoArb,
      clearedAt: fc.option(isoArb, { nil: null }),
      note: fc.string({ maxLength: 10 }),
    }),
    { selector: (i) => i.id, maxLength: 3 },
  ),
  exercisePrefs: fc.dictionary(idArb, fc.constantFrom(...EXERCISE_MEASURES), {
    maxKeys: 4,
  }),
  exerciseNotes: fc.dictionary(
    idArb,
    fc.constantFrom("Сидіння на 4", "Вузький хват"),
    { maxKeys: 4 },
  ),
  programs: fc.option(
    fc.record({ activeProgramId: fc.constantFrom("ppl", "full_body") }),
    { nil: null },
  ),
});

type Cache = typeof cacheArb extends fc.Arbitrary<infer T> ? T : never;

/**
 * Стан як мапи `id -> рядок` по зрізах. Порівнюємо стан, а не порожній diff:
 * власні вправи diff навмисно переписує upsert-ом на кожну нову посилку
 * (JSON-блоб, `diffCustomExercisesOps`), тож однаковий вміст дає ідемпотентні
 * upsert-и, а не порожній список.
 */
function rowsById(state: FizrukDualWriteState) {
  return Object.fromEntries(
    Object.entries(state).map(([slice, rows]) => [
      slice,
      Array.isArray(rows)
        ? Object.fromEntries((rows as { id: string }[]).map((r) => [r.id, r]))
        : rows,
    ]),
  );
}

function deletes(prev: FizrukDualWriteState, next: FizrukDualWriteState) {
  return diffFizrukDualWriteOps(prev, next).filter((op) =>
    op.kind.endsWith("-delete"),
  );
}

async function importFile(file: unknown, mode: "merge" | "replace") {
  writeSpy.mockClear();
  await applyFizrukFullBackupPayload(file, mode);
  const [prev, next] = writeSpy.mock.calls[0]! as [
    FizrukDualWriteState,
    FizrukDualWriteState,
  ];
  return { prev, next };
}

describe("повний бекап Фізрука на довільних даних", () => {
  beforeEach(() => {
    writeSpy.mockReset();
    writeSpy.mockResolvedValue({ status: "ok" });
  });
  afterEach(() => clearFizrukSqliteCache());

  it("експорт → імпорт replace на тому самому стані лишає стан тим самим", async () => {
    await fc.assert(
      fc.asyncProperty(cacheArb, async (cache: Cache) => {
        __setFizrukSqliteCacheForTests(cache as never);
        const file = JSON.parse(JSON.stringify(buildFizrukFullBackupPayload()));
        const { prev, next } = await importFile(file, "replace");
        expect(rowsById(next)).toEqual(rowsById(prev));
        expect(deletes(prev, next)).toEqual([]);
      }),
      RUNS,
    );
  });

  it("експорт з одного стану відновлює його на іншому (replace)", async () => {
    await fc.assert(
      fc.asyncProperty(cacheArb, cacheArb, async (source, target) => {
        __setFizrukSqliteCacheForTests(source as never);
        const sourceFile = JSON.parse(
          JSON.stringify(buildFizrukFullBackupPayload()),
        );
        const { prev: sourceState } = await importFile(sourceFile, "replace");
        __setFizrukSqliteCacheForTests(target as never);
        const { prev: targetState, next } = await importFile(
          sourceFile,
          "replace",
        );
        // Програму `null` файл не везе (`backupOntoFizrukState`): лишається
        // поточна, а не знімається.
        const expected = {
          ...sourceState,
          programs: sourceState.programs ?? targetState.programs ?? null,
        };
        expect(rowsById(next)).toEqual(rowsById(expected));
      }),
      RUNS,
    );
  });

  it("merge не видаляє рядків і не чіпає зрізів, яких файл не везе", async () => {
    await fc.assert(
      fc.asyncProperty(
        cacheArb,
        cacheArb,
        fc.subarray([
          "fizruk_workouts_v1",
          "fizruk_custom_exercises_v1",
          "fizruk_measurements_v1",
          "fizruk_injuries_v1",
          "fizruk_exercise_prefs_v1",
          "fizruk_exercise_notes_v1",
          "fizruk_programs_v1",
        ]),
        async (current, incoming, carried) => {
          __setFizrukSqliteCacheForTests(incoming as never);
          const full = buildFizrukFullBackupPayload();
          const data = Object.fromEntries(
            Object.entries(full.data).filter(([k]) => carried.includes(k)),
          );
          __setFizrukSqliteCacheForTests(current as never);
          const { prev, next } = await importFile({ data }, "merge");
          expect(deletes(prev, next)).toEqual([]);
          for (const slice of Object.keys(prev) as (keyof typeof prev)[]) {
            const before = prev[slice];
            const after = next[slice];
            if (!Array.isArray(before)) continue;
            const ids = new Set((after as { id: string }[]).map((r) => r.id));
            for (const row of before as { id: string }[]) {
              expect(ids.has(row.id)).toBe(true);
            }
          }
          if (prev.programs) expect(next.programs).toEqual(prev.programs);
        },
      ),
      RUNS,
    );
  });
});
