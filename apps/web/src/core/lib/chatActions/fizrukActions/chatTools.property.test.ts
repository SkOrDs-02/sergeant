/**
 * Property- і стрес-тести чат-виконавців Фізрука: аргументи приходять від
 * моделі, тобто це межа довіри. Для довільних аргументів кожен інструмент
 * не кидає, не пише в дані NaN, Infinity, відʼємні чи дробові величини й
 * порожні id, а коли відмовляє, нічого не пише і каже чому.
 */
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUILTIN_PROGRAMS, type Workout } from "@sergeant/fizruk-domain";
import {
  deviceDayKey,
  WORKOUT_SET_DISTANCE_M_BOUNDS,
  WORKOUT_SET_DURATION_SEC_BOUNDS,
} from "@sergeant/shared";
import { MAX_REPS, MAX_WEIGHT_KG } from "@fizruk/lib/numericBounds";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../../../../modules/fizruk/lib/sqliteReader";

const ls = new Map<string, string>();
vi.mock("@shared/lib/storage/storage", () => ({
  safeReadStringLS: vi.fn((k: string, d: string | null = null) =>
    ls.has(k) ? ls.get(k)! : d,
  ),
  safeRemoveLS: vi.fn((k: string) => ls.delete(k)),
  safeWriteLS: vi.fn((k: string, v: string) => ls.set(k, v)),
}));
vi.mock("../../hubChatUtils", () => ({
  lsSet: vi.fn((k: string, v: string) => ls.set(k, v)),
}));
vi.mock("./shared", () => ({
  readFizrukWorkouts: vi.fn(() => []),
  readFizrukTemplates: vi.fn(() => []),
  readFizrukInjuries: vi.fn(() => []),
  persistFizrukWorkouts: vi.fn(),
  persistFizrukTemplates: vi.fn(),
  persistFizrukCustomExercises: vi.fn(),
  deleteFizrukWorkout: vi.fn(),
}));
vi.mock("../../../../modules/fizruk/lib/sqliteWriter/index", () => ({
  isFizrukDualWriteRegistered: vi.fn(() => true),
  triggerFizrukDualWrite: vi.fn(),
}));

import { triggerFizrukDualWrite } from "../../../../modules/fizruk/lib/sqliteWriter/index";
import {
  persistFizrukTemplates,
  persistFizrukWorkouts,
  readFizrukWorkouts,
} from "./shared";
import { __resetPendingChatExercisesForTests } from "./exerciseResolve";
import { finishWorkout, logSet, planWorkout, startWorkout } from "./workouts";
import { logWorkout } from "./logWorkout";
import { editSet } from "./editSet";
import { saveWorkoutTemplate } from "./workoutTemplates";
import { setActiveProgram } from "./chatPrograms";
import type { ChatActionResult } from "../types";

const RUNS = { numRuns: 150 };
const ACTIVE_KEY = "fizruk_active_workout_id_v1";

const persist = vi.mocked(persistFizrukWorkouts);
const read = vi.mocked(readFizrukWorkouts);

beforeEach(() => {
  vi.clearAllMocks();
  ls.clear();
  read.mockReturnValue([]);
  __resetPendingChatExercisesForTests();
  clearFizrukSqliteCache();
  __setFizrukSqliteCacheForTests({});
});
afterEach(() => clearFizrukSqliteCache());

const text = (r: ChatActionResult): string =>
  typeof r === "string" ? r : r.result;

/** Число в будь-якій формі, яку модель реально може надіслати в JSON. */
const numish = fc.oneof(
  fc.constant(undefined),
  fc.constant(null),
  fc.constant(""),
  fc.double(),
  fc.integer({ min: -100, max: 2_000 }),
  fc.double({ min: 0, max: 1_100, noNaN: true }),
  fc.constantFrom(
    "80",
    "80,5",
    "80кг",
    " 12 ",
    "-5",
    "1e9",
    "Infinity",
    "NaN",
    "0",
  ),
  fc.string({ maxLength: 6 }),
  fc.boolean(),
  fc.jsonValue({ maxDepth: 1 }),
);

/** Значення, які виконавець мусить відхилити, хоч би в якому полі вони прийшли. */
const BAD_AMOUNTS: readonly unknown[] = [
  -5,
  -0.5,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  "80кг",
  "-5",
  "abc",
  "NaN",
  "Infinity",
  true,
  { kg: 80 },
];

/** Валідний підхід, у якому одне поле можна «отруїти». */
const GOOD_SET = {
  exercise_name: "Станова тяга",
  weight_kg: 100,
  reps: 5,
} as const;

const isInt = (n: unknown): boolean =>
  typeof n === "number" && Number.isInteger(n) && n >= 0;

/** Інваріанти даних, які записує будь-який виконавець тренувань. */
function expectSaneWorkouts(list: readonly Workout[]): void {
  for (const w of list) {
    expect(typeof w.id === "string" && w.id.length > 0).toBe(true);
    expect(Number.isFinite(Date.parse(w.startedAt))).toBe(true);
    if (w.endedAt != null) {
      expect(Number.isFinite(Date.parse(w.endedAt))).toBe(true);
    }
    for (const it of w.items) {
      expect(it.id.length > 0 && it.exerciseId.length > 0).toBe(true);
      for (const s of it.sets ?? []) {
        expect(Number.isFinite(s.weightKg)).toBe(true);
        expect(s.weightKg >= 0 && s.weightKg <= MAX_WEIGHT_KG).toBe(true);
        expect(isInt(s.reps) && s.reps <= MAX_REPS).toBe(true);
        if (s.durationSec !== undefined) {
          expect(isInt(s.durationSec)).toBe(true);
          expect(s.durationSec).toBeLessThanOrEqual(
            WORKOUT_SET_DURATION_SEC_BOUNDS.max,
          );
        }
        if (s.distanceM !== undefined) {
          expect(isInt(s.distanceM)).toBe(true);
          expect(s.distanceM).toBeLessThanOrEqual(
            WORKOUT_SET_DISTANCE_M_BOUNDS.max,
          );
        }
      }
    }
  }
}

function persistedWorkouts(): Workout[] | null {
  const call = persist.mock.calls.at(-1);
  return call ? call[0] : null;
}

const exerciseName = fc.oneof(
  fc.constantFrom("Станова тяга", "Присідання", "Планка", "Біг", "жим", ""),
  fc.string({ maxLength: 12 }),
);

describe("log_set: довільні аргументи", () => {
  it("не кидає; успіх пише лише коректні числа, некоректне число дає відмову", () => {
    fc.assert(
      fc.property(
        exerciseName,
        numish,
        numish,
        numish,
        numish,
        numish,
        (name, weight, reps, dur, dist, sets) => {
          vi.clearAllMocks();
          ls.clear();
          read.mockReturnValue([]);
          const out = text(
            logSet({
              name: "log_set",
              input: {
                exercise_name: name,
                weight_kg: weight,
                reps,
                duration_sec: dur,
                distance_m: dist,
                sets,
              } as never,
            }),
          );
          expect(out.length).toBeGreaterThan(0);
          const saved = persistedWorkouts();
          if (!name.trim()) expect(saved).toBeNull();
          if (!saved) return;
          expect(out).toContain("Додано");
          expectSaneWorkouts(saved);
          const added = saved[0]!.items[0]!.sets!.length;
          expect(added).toBeGreaterThanOrEqual(1);
          expect(added).toBeLessThanOrEqual(20);
          expect(out).toContain(`Додано ${added} підх`);
        },
      ),
      RUNS,
    );
  });

  it.each([
    { weight: 80, stored: 80 },
    { weight: "80", stored: 80 },
    { weight: "80,5", stored: 80.5 },
    { weight: " 12 ", stored: 12 },
    { weight: 0, stored: 0 },
    { weight: null, stored: 0 },
    { weight: "", stored: 0 },
    { weight: "1e3", stored: 1000 },
  ])("вага $weight записується як $stored кг", ({ weight, stored }) => {
    const out = logSet({
      name: "log_set",
      input: { ...GOOD_SET, weight_kg: weight } as never,
    });
    expect(text(out)).toContain("Додано");
    expect(persistedWorkouts()![0]!.items[0]!.sets![0]!.weightKg).toBe(stored);
  });

  it.each([
    { reps: 5, stored: 5 },
    { reps: "8", stored: 8 },
    { reps: 7.6, stored: 8 },
    { reps: "7,4", stored: 7 },
  ])("повтори $reps записуються як $stored", ({ reps, stored }) => {
    logSet({ name: "log_set", input: { ...GOOD_SET, reps } as never });
    expect(persistedWorkouts()![0]!.items[0]!.sets![0]!.reps).toBe(stored);
  });

  it("некоректне значення в будь-якому полі дає відмову без запису", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("weight_kg", "reps", "duration_sec", "distance_m"),
        fc.constantFrom(...BAD_AMOUNTS),
        (field, bad) => {
          vi.clearAllMocks();
          ls.clear();
          const out = text(
            logSet({
              name: "log_set",
              input: { ...GOOD_SET, [field]: bad } as never,
            }),
          );
          expect(persist).not.toHaveBeenCalled();
          expect(out).toMatch(/Некоректн/);
        },
      ),
      RUNS,
    );
  });

  it("вага числом і та сама вага рядком з крапкою чи комою записуються однаково", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100_000 }).map((n) => n / 100),
        (w) => {
          const stored = ["number", "dot", "comma"].map((form) => {
            vi.clearAllMocks();
            ls.clear();
            const weight =
              form === "number"
                ? w
                : form === "dot"
                  ? String(w)
                  : String(w).replace(".", ",");
            logSet({
              name: "log_set",
              input: { ...GOOD_SET, weight_kg: weight } as never,
            });
            return persistedWorkouts()![0]!.items[0]!.sets![0]!.weightKg;
          });
          expect(stored).toEqual([w, w, w]);
        },
      ),
      RUNS,
    );
  });

  it("80,5 кг приймається як 80.5, а «80кг» відмовляє без запису", () => {
    const ok = logSet({
      name: "log_set",
      input: { exercise_name: "Станова тяга", weight_kg: "80,5", reps: 5 },
    });
    expect(text(ok)).toContain("80,5 кг");
    vi.clearAllMocks();
    const bad = logSet({
      name: "log_set",
      input: { exercise_name: "Станова тяга", weight_kg: "80кг", reps: 5 },
    });
    expect(text(bad)).toContain("Некоректна вага");
    expect(persist).not.toHaveBeenCalled();
  });
});

const dayKey = fc
  .date({ min: new Date(2000, 0, 1), max: new Date(2099, 11, 31) })
  .filter((d) => Number.isFinite(d.getTime()))
  .map((d) => deviceDayKey(d));
const dateArg = fc.oneof(
  fc.constant(undefined),
  fc.constant(""),
  dayKey,
  fc.constantFrom(
    "2026-02-30",
    "2026-13-01",
    "2026-8-7",
    "завтра",
    "07.08.2026",
  ),
  fc.string({ maxLength: 10 }),
);
const timeArg = fc.oneof(
  fc.constant(undefined),
  fc.constant(""),
  fc
    .tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 }))
    .map(([h, m]) => `${h}:${String(m).padStart(2, "0")}`),
  fc.constantFrom("24:00", "09:60", "7pm", "9", "9.30"),
  fc.string({ maxLength: 5 }),
);

describe("start_workout: довільні дата й час", () => {
  it("не кидає; передана дата або лягає саме на цей день, або дає відмову", () => {
    fc.assert(
      fc.property(dateArg, timeArg, (date, time) => {
        vi.clearAllMocks();
        ls.clear();
        read.mockReturnValue([]);
        const out = text(
          startWorkout({
            name: "start_workout",
            input: { date, time } as never,
          }),
        );
        const saved = persistedWorkouts();
        if (!saved) {
          expect(out).toContain("Некоректна дата або час");
          return;
        }
        expectSaneWorkouts(saved);
        const started = new Date(saved[0]!.startedAt);
        const day = String(date ?? "").trim();
        expect(deviceDayKey(started)).toBe(day || deviceDayKey());
        const hhmm = String(time ?? "").trim();
        if (hhmm) {
          const [h = NaN, m = NaN] = hhmm.split(":").map(Number);
          // Година, якої на пристрої не існує (перехід на літній час),
          // переїжджає вперед; її пропускаємо, а не вимагаємо неможливого.
          const [y = NaN, mo = NaN, d = NaN] = deviceDayKey(started)
            .split("-")
            .map(Number);
          const probe = new Date(y, mo - 1, d, h, m);
          if (probe.getHours() === h && probe.getMinutes() === m) {
            expect([started.getHours(), started.getMinutes()]).toEqual([h, m]);
          }
        }
        expect(ls.get(ACTIVE_KEY)).toBe(saved[0]!.id);
      }),
      RUNS,
    );
  });
});

const workoutArb: fc.Arbitrary<Workout> = fc.record({
  id: fc.constantFrom("w1", "w2", "w3"),
  startedAt: fc.constant("2026-12-01T10:00:00.000Z"),
  endedAt: fc.option(fc.constant("2026-12-01T11:00:00.000Z"), { nil: null }),
  items: fc.constant([]),
  groups: fc.constant([]),
  warmup: fc.constant(null),
  cooldown: fc.constant(null),
  note: fc.constant(""),
}) as fc.Arbitrary<Workout>;

describe("finish_workout: довільний стан і workout_id", () => {
  it("не кидає; завершує рівно одне незавершене тренування або нічого не пише", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(workoutArb, { selector: (w) => w.id, maxLength: 3 }),
        fc.option(fc.constantFrom("w1", "w2", "w9", "", "  "), {
          nil: undefined,
        }),
        fc.option(fc.constantFrom("w1", "w2", "w9"), { nil: undefined }),
        (list, workoutId, activeId) => {
          vi.clearAllMocks();
          ls.clear();
          if (activeId) ls.set(ACTIVE_KEY, activeId);
          read.mockReturnValue(list);
          const out = text(
            finishWorkout({
              name: "finish_workout",
              input: { workout_id: workoutId } as never,
            }),
          );
          expect(out.length).toBeGreaterThan(0);
          const saved = persistedWorkouts();
          if (!saved) return;
          expectSaneWorkouts(saved);
          const changed = saved.filter((w, i) => w !== list[i]);
          expect(changed).toHaveLength(1);
          const before = list.find((w) => w.id === changed[0]!.id)!;
          expect(before.endedAt).toBeNull();
          expect(changed[0]!.endedAt).not.toBeNull();
          expect(out).toContain(`id:${changed[0]!.id}`);
        },
      ),
      RUNS,
    );
  });
});

const logWorkoutExercise = fc.record(
  {
    name: exerciseName,
    sets: numish,
    reps: numish,
    weight_kg: numish,
    duration_sec: numish,
    distance_m: numish,
  },
  { requiredKeys: ["name"] },
);

describe("log_workout: довільні вправи, дата й тривалість", () => {
  it("не кидає; успіх пише завершене минуле тренування з коректними числами", () => {
    fc.assert(
      fc.property(
        dateArg,
        timeArg,
        numish,
        fc.array(logWorkoutExercise, { maxLength: 35 }),
        (date, time, durationMin, exercises) => {
          vi.clearAllMocks();
          read.mockReturnValue([]);
          const out = text(
            logWorkout({
              name: "log_workout",
              input: {
                date,
                time,
                duration_min: durationMin,
                exercises,
              } as never,
            }),
          );
          expect(out.length).toBeGreaterThan(0);
          const saved = persistedWorkouts();
          const blank = exercises.some((ex) => !String(ex.name ?? "").trim());
          if (blank || exercises.length === 0 || exercises.length > 30) {
            expect(saved).toBeNull();
          }
          if (!saved) return;
          expectSaneWorkouts(saved);
          const w = saved[0]!;
          expect(Date.parse(w.endedAt!)).toBeGreaterThan(
            Date.parse(w.startedAt),
          );
          expect(deviceDayKey(new Date(w.startedAt)) <= deviceDayKey()).toBe(
            true,
          );
          const day = String(date ?? "").trim();
          if (day) expect(deviceDayKey(new Date(w.startedAt))).toBe(day);
          const total = w.items.reduce(
            (a, it) => a + (it.sets?.length ?? 0),
            0,
          );
          expect(out).toContain(`підходів ${total}`);
        },
      ),
      RUNS,
    );
  });
});

function editTarget(): Workout {
  return {
    id: "w1",
    startedAt: "2026-12-03T10:00:00.000Z",
    endedAt: "2026-12-03T11:00:00.000Z",
    groups: [],
    warmup: null,
    cooldown: null,
    note: "",
    items: [
      {
        id: "it1",
        exerciseId: "bench_press_barbell",
        nameUk: "Жим лежачи",
        primaryGroup: "chest",
        musclesPrimary: [],
        musclesSecondary: [],
        type: "strength",
        sets: [
          { weightKg: 80, reps: 8 },
          { weightKg: 80, reps: 8 },
        ],
      },
    ],
  } as unknown as Workout;
}

describe("edit_set: довільні аргументи", () => {
  it("не кидає; правка пише лише коректні числа або відмовляє без запису", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("w1", "w9", "", 7),
        fc.constantFrom("Жим лежачи", "item:it1", "жим", "Присідання", ""),
        numish,
        numish,
        numish,
        numish,
        numish,
        fc.option(fc.boolean(), { nil: undefined }),
        (workoutId, exercise, setNumber, weight, reps, dur, dist, remove) => {
          vi.clearAllMocks();
          read.mockReturnValue([editTarget()]);
          const out = text(
            editSet({
              name: "edit_set",
              input: {
                workout_id: workoutId,
                exercise,
                set_number: setNumber,
                weight_kg: weight,
                reps,
                duration_sec: dur,
                distance_m: dist,
                remove,
              } as never,
            }),
          );
          expect(out.length).toBeGreaterThan(0);
          const saved = persistedWorkouts();
          if (!saved) return;
          expectSaneWorkouts(saved);
        },
      ),
      RUNS,
    );
  });
});

describe("save_workout_template: довільні аргументи", () => {
  it("не кидає; шаблон має непорожні id, назву до 60 знаків і вправи", () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.constantFrom("w1", "w9", ""), fc.string({ maxLength: 4 })),
        fc.oneof(fc.string({ maxLength: 80 }), fc.jsonValue({ maxDepth: 0 })),
        (workoutId, name) => {
          vi.clearAllMocks();
          read.mockReturnValue([editTarget()]);
          const out = text(
            saveWorkoutTemplate({
              name: "save_workout_template",
              input: { workout_id: workoutId, name } as never,
            }),
          );
          expect(out.length).toBeGreaterThan(0);
          const call = vi.mocked(persistFizrukTemplates).mock.calls.at(-1);
          if (!call) return;
          const tpl = call[0][0]!;
          expect(tpl.id.length).toBeGreaterThan(0);
          expect(tpl.name.trim().length).toBeGreaterThan(0);
          expect(tpl.name.length).toBeLessThanOrEqual(60);
          expect(tpl.exerciseIds.length).toBeGreaterThan(0);
          expect(tpl.exerciseIds.every((id) => id.length > 0)).toBe(true);
        },
      ),
      RUNS,
    );
  });
});

describe("set_active_program: довільний program_id", () => {
  const ids = BUILTIN_PROGRAMS.map((p) => p.id);
  it("не кидає; пише лише id з каталогу або зняття", () => {
    fc.assert(
      fc.property(
        fc.option(fc.constantFrom(...ids), { nil: null }),
        fc.oneof(
          fc.constantFrom(...ids),
          fc.constant(undefined),
          fc.constant(null),
          fc.string({ maxLength: 12 }),
          fc.jsonValue({ maxDepth: 0 }),
        ),
        (current, programId) => {
          vi.clearAllMocks();
          clearFizrukSqliteCache();
          __setFizrukSqliteCacheForTests({
            programs: { activeProgramId: current },
          } as never);
          const out = text(
            setActiveProgram({
              name: "set_active_program",
              input: { program_id: programId } as never,
            }),
          );
          expect(out.length).toBeGreaterThan(0);
          const call = vi.mocked(triggerFizrukDualWrite).mock.calls.at(-1);
          if (!call) return;
          const next = call[1].programs as { activeProgramId?: unknown } | null;
          const written = next?.activeProgramId ?? null;
          expect(written === null || ids.includes(String(written))).toBe(true);
          expect(written).not.toBe(current);
        },
      ),
      RUNS,
    );
  });
});

const goodExercises = fc.array(
  fc.record({
    name: fc.constantFrom("Станова тяга", "Присідання", "Мій рух"),
    reps: fc.integer({ min: 1, max: 30 }),
    weight_kg: fc.integer({ min: 0, max: 300 }),
  }),
  { minLength: 1, maxLength: 5 },
);

describe("log_workout: одне погане значення", () => {
  it("будь-яке некоректне поле будь-якої вправи дає відмову без запису", () => {
    fc.assert(
      fc.property(
        goodExercises,
        fc.nat(),
        fc.constantFrom("weight_kg", "reps", "duration_sec", "distance_m"),
        fc.constantFrom(...BAD_AMOUNTS),
        (exercises, at, field, bad) => {
          vi.clearAllMocks();
          const poisoned = exercises.map((ex, i) =>
            i === at % exercises.length ? { ...ex, [field]: bad } : ex,
          );
          const out = text(
            logWorkout({
              name: "log_workout",
              input: { exercises: poisoned } as never,
            }),
          );
          expect(persist).not.toHaveBeenCalled();
          expect(out).toMatch(/Некоректн/);
        },
      ),
      RUNS,
    );
  });
});

describe("plan_workout: довільні аргументи", () => {
  it("не кидає; план пише лише коректні числа й не зараховані підходи", () => {
    fc.assert(
      fc.property(
        dateArg,
        timeArg,
        fc.array(
          fc.record(
            {
              name: exerciseName,
              sets: numish,
              reps: numish,
              weight: numish,
              seconds: numish,
            },
            { requiredKeys: ["name"] },
          ),
          { maxLength: 8 },
        ),
        (date, time, exercises) => {
          vi.clearAllMocks();
          read.mockReturnValue([]);
          const out = text(
            planWorkout({
              name: "plan_workout",
              input: { date, time, exercises } as never,
            }),
          );
          expect(out.length).toBeGreaterThan(0);
          const saved = persistedWorkouts();
          if (!saved) return;
          expectSaneWorkouts(saved);
          const w = saved[0]!;
          expect(w["planned"]).toBe(true);
          expect(
            w.items.every((it) => (it.sets ?? []).every((st) => !st.done)),
          ).toBe(true);
        },
      ),
      RUNS,
    );
  });

  it("будь-яке некоректне поле будь-якої вправи дає відмову без запису", () => {
    fc.assert(
      fc.property(
        goodExercises.map((list) =>
          list.map(({ weight_kg, ...ex }) => ({ ...ex, weight: weight_kg })),
        ),
        fc.nat(),
        fc.constantFrom("weight", "reps", "seconds"),
        fc.constantFrom(...BAD_AMOUNTS),
        (exercises, at, field, bad) => {
          vi.clearAllMocks();
          const poisoned = exercises.map((ex, i) =>
            i === at % exercises.length ? { ...ex, [field]: bad } : ex,
          );
          const out = text(
            planWorkout({
              name: "plan_workout",
              input: { exercises: poisoned } as never,
            }),
          );
          expect(persist).not.toHaveBeenCalled();
          expect(out).toMatch(/Некоректн/);
        },
      ),
      RUNS,
    );
  });

  it("вага понад максимум відмовляє, у межах записується як є", () => {
    const run = (weight: number) =>
      planWorkout({
        name: "plan_workout",
        input: { exercises: [{ name: "Станова тяга", reps: 5, weight }] },
      });
    expect(run(MAX_WEIGHT_KG + 1)).toContain("занадто велика");
    expect(persist).not.toHaveBeenCalled();
    run(120);
    expect(persistedWorkouts()![0]!.items[0]!.sets![0]!.weightKg).toBe(120);
  });
});
