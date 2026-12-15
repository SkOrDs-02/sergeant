import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";

import { PROGRAM_CATALOGUE } from "./catalogue.js";
import {
  normalizeWorkoutProgramRef,
  resolveProgramCursor,
  resolveProgramDay,
  type ProgramCursorWorkout,
} from "./cursor.js";
import { normalizeActiveProgramState } from "./state.js";

const RUNS = { numRuns: 60 };
const DAY_MS = 86_400_000;
const T0 = Date.UTC(2026, 0, 5);

const programArb = fc.constantFrom(...PROGRAM_CATALOGUE);

const programIdArb = fc.oneof(
  fc.constantFrom(...PROGRAM_CATALOGUE.map((p) => p.id)),
  fc.constantFrom("", " ", "other", "constructor", "__proto__"),
  fc.string(),
);

const slotArb = fc.oneof(
  fc.integer({ min: -3, max: 12 }),
  fc.double(),
  fc.constantFrom(Number.NaN, Infinity, -Infinity, 0.5, -0),
);

const isoArb = fc.oneof(
  fc
    .integer({ min: T0 - 400 * DAY_MS, max: T0 + 400 * DAY_MS })
    .map((ms) => new Date(ms).toISOString()),
  fc.constantFrom("", "not-a-date", "2026-13-45T99:00:00Z"),
  fc.string(),
);

const setArb = fc.record(
  {
    weightKg: fc.oneof(fc.double(), fc.integer({ min: 0, max: 200 })),
    reps: fc.oneof(fc.double(), fc.integer({ min: 0, max: 20 })),
    done: fc.constantFrom(true, false, null, undefined),
  },
  { requiredKeys: [] },
);

const itemArb = fc.record(
  {
    type: fc.constantFrom("strength", "time", "distance", undefined),
    sets: fc.array(setArb, { maxLength: 6 }),
    durationSec: fc.oneof(fc.double(), fc.integer({ min: 0, max: 7200 })),
  },
  { requiredKeys: [] },
);

const workoutArb: fc.Arbitrary<ProgramCursorWorkout> = fc.record(
  {
    startedAt: fc.oneof(isoArb, fc.constant(null)),
    endedAt: fc.oneof(isoArb, fc.constant(null)),
    items: fc.array(itemArb, { maxLength: 4 }),
    programRef: fc.oneof(
      fc.constant(null),
      fc.record({ programId: programIdArb, slot: slotArb }),
    ),
  },
  { requiredKeys: [] },
) as fc.Arbitrary<ProgramCursorWorkout>;

const nowArb = fc
  .integer({ min: T0 - 30 * DAY_MS, max: T0 + 400 * DAY_MS })
  .map((ms) => new Date(ms));

describe("курсор програми на довільній історії", () => {
  it("не кидає, слот у межах розкладу, вхід не мутується", () => {
    fc.assert(
      fc.property(
        programArb,
        fc.array(workoutArb, { maxLength: 30 }),
        nowArb,
        (program, workouts, now) => {
          const before = structuredClone(workouts);
          const cursor = resolveProgramCursor(program, workouts, now);
          expect(cursor).not.toBeNull();
          expect(cursor!.slot).toBeGreaterThanOrEqual(0);
          expect(cursor!.slot).toBeLessThan(program.schedule.length);
          expect(Number.isInteger(cursor!.slot)).toBe(true);
          expect(cursor!.schedule).toBe(program.schedule[cursor!.slot]);

          const day = resolveProgramDay(program, workouts, now);
          expect((day.today === null) !== (day.rest === null)).toBe(true);
          const slot = (day.today ?? day.rest)!.slot;
          expect(slot).toBe(cursor!.slot);
          if (day.rest) {
            expect(day.rest.daysFromNow).toBeGreaterThanOrEqual(1);
            expect(day.rest.daysFromNow).toBeLessThanOrEqual(7);
          }
          expect(workouts).toEqual(before);
        },
      ),
      RUNS,
    );
  });

  it("порядок тренувань у масиві не змінює курсор (різні startedAt)", () => {
    fc.assert(
      fc.property(
        programArb,
        fc.uniqueArray(fc.integer({ min: 0, max: 300 }), { maxLength: 12 }),
        fc.array(fc.integer({ min: 0, max: 9 }), { minLength: 12 }),
        (program, dayOffsets, slots) => {
          const workouts = dayOffsets.map((d, i) =>
            fullWorkout(program.id, slots[i]! % program.schedule.length, d),
          );
          const now = localAt(301, 12);
          const a = resolveProgramCursor(program, workouts, now);
          const b = resolveProgramCursor(program, [...workouts].reverse(), now);
          expect(b?.slot).toBe(a?.slot);
        },
      ),
      RUNS,
    );
  });
});

/**
 * Локальний час пристрою: день-ключ курсора береться з годинника пристрою
 * (ADR-0078), тож UTC-момент «08:00Z» у Дубаї чи Гонолулу лягав би на інший
 * локальний день, ніж «20:00Z».
 */
function localAt(day: number, hour: number, minute = 0): Date {
  return new Date(2026, 0, 5 + day, hour, minute);
}

function fullWorkout(
  programId: string,
  slot: number,
  dayOffset: number,
  hour = 18,
): ProgramCursorWorkout {
  return {
    startedAt: localAt(dayOffset, hour).toISOString(),
    endedAt: localAt(dayOffset, hour, 45).toISOString(),
    items: [
      {
        type: "strength",
        sets: [
          { weightKg: 60, reps: 5 },
          { weightKg: 60, reps: 5 },
          { weightKg: 60, reps: 5 },
        ],
      },
    ],
    programRef: { programId, slot },
  };
}

function lightWorkout(
  programId: string,
  slot: number,
  dayOffset: number,
): ProgramCursorWorkout {
  return {
    startedAt: localAt(dayOffset, 10).toISOString(),
    endedAt: localAt(dayOffset, 10, 5).toISOString(),
    items: [{ type: "strength", sets: [{ weightKg: 60, reps: 0 }] }],
    programRef: { programId, slot },
  };
}

const ORIGINAL_TZ = process.env["TZ"];

// Пояс виставляється в самому тесті: Node перечитує `process.env.TZ` на льоту,
// а змінна оточення з Git Bash на Windows до воркера не доходить.
describe.each(["Asia/Dubai", "Pacific/Honolulu", "Pacific/Kiritimati"])(
  "симуляція 12 тижнів (%s)",
  (zone) => {
    afterEach(() => {
      if (ORIGINAL_TZ === undefined) delete process.env["TZ"];
      else process.env["TZ"] = ORIGINAL_TZ;
    });

    it("кожне повноцінне тренування зсуває слот рівно на 1 по колу, легке не рухає", () => {
      process.env["TZ"] = zone;
      fc.assert(
        fc.property(
          programArb,
          fc.array(
            fc.record({
              gap: fc.integer({ min: 1, max: 3 }),
              full: fc.boolean(),
            }),
            {
              minLength: 12,
              maxLength: 84,
            },
          ),
          (program, steps) => {
            const history: ProgramCursorWorkout[] = [];
            const len = program.schedule.length;
            let day = 0;
            let fullCount = 0;
            let firstSlot: number | null = null;
            for (const { gap, full } of steps) {
              day += gap;
              if (day > 84) break;
              const now = localAt(day, 8);
              const cursor = resolveProgramCursor(program, history, now)!;
              if (full) firstSlot ??= cursor.slot;
              history.push(
                full
                  ? fullWorkout(program.id, cursor.slot, day)
                  : lightWorkout(program.id, cursor.slot, day),
              );
              const after = resolveProgramCursor(
                program,
                history,
                localAt(day, 20),
              )!;
              if (full) {
                fullCount += 1;
                expect(after.slot).toBe((cursor.slot + 1) % len);
                expect(after.doneToday).toBe(true);
              } else {
                expect(after.slot).toBe(cursor.slot);
              }
            }
            if (firstSlot !== null && fullCount > 0) {
              const last = resolveProgramCursor(
                program,
                history,
                localAt(day + 1, 0),
              )!;
              expect(last.slot).toBe((firstSlot + fullCount) % len);
            }
          },
        ),
        { numRuns: 40 },
      );
    });
  },
);

describe("нормалізація збережених значень", () => {
  it("normalizeWorkoutProgramRef: null, invalid або ціле ≥0 з непорожнім id", () => {
    fc.assert(
      fc.property(fc.anything(), fc.anything(), (programId, slot) => {
        const ref = normalizeWorkoutProgramRef(programId, slot);
        if (programId == null && slot == null) {
          expect(ref).toBeNull();
          return;
        }
        if (ref === "invalid") return;
        expect(ref).not.toBeNull();
        expect(typeof ref!.programId).toBe("string");
        expect(ref!.programId.trim()).not.toBe("");
        expect(Number.isInteger(ref!.slot) && ref!.slot >= 0).toBe(true);
      }),
      RUNS,
    );
  });

  it("normalizeActiveProgramState: id або null, без пробілів по краях, обидві форми однаково", () => {
    fc.assert(
      fc.property(fc.anything(), (raw) => {
        const { activeProgramId } = normalizeActiveProgramState(raw);
        if (activeProgramId === null) return;
        expect(typeof activeProgramId).toBe("string");
        expect(activeProgramId.length).toBeGreaterThan(0);
        expect(activeProgramId).toBe(activeProgramId.trim());
      }),
      RUNS,
    );
    fc.assert(
      fc.property(fc.string(), (id) => {
        expect(normalizeActiveProgramState({ activeProgramId: id })).toEqual(
          normalizeActiveProgramState(id),
        );
      }),
      RUNS,
    );
  });
});
