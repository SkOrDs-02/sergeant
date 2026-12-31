import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FizrukData, type Workout } from "@sergeant/fizruk-domain";
import type { AttachmentWorkout } from "@sergeant/shared";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../../../../modules/fizruk/lib/sqliteReader";

vi.mock("./shared", () => ({
  readFizrukWorkouts: vi.fn(() => []),
  persistFizrukWorkouts: vi.fn(),
  persistFizrukCustomExercises: vi.fn(),
  deleteFizrukWorkout: vi.fn(),
}));

import {
  persistFizrukCustomExercises,
  persistFizrukWorkouts,
  readFizrukWorkouts,
} from "./shared";
import { __resetPendingChatExercisesForTests } from "./exerciseResolve";
import {
  AttachmentWorkoutError,
  attachmentWorkoutSpan,
  findAttachmentWorkoutDuplicate,
  needsExerciseReview,
  recordAttachmentWorkout,
} from "./attachmentWorkout";

const persist = vi.mocked(persistFizrukWorkouts);
const read = vi.mocked(readFizrukWorkouts);

const set = (
  weight: number,
  reps: number,
  effort: "warmup" | number | null = null,
) => ({
  weight,
  reps,
  durationSec: null,
  distanceM: null,
  setType: effort === "warmup" ? ("warmup" as const) : null,
  rpe: typeof effort === "number" ? effort : null,
  file: 0,
});

function gymup(): AttachmentWorkout {
  return {
    date: "2026-11-30",
    startTime: null,
    durationSec: 3497,
    shownTotals: null,
    exercises: [
      {
        nameSource: "Жим штанги лежа средним хватом",
        catalogId: "bench_press_barbell",
        matchConfidence: 0.95,
        shownTotals: null,
        sets: [set(20, 12, "warmup"), set(30, 10, 7), set(30, 10, 9)],
      },
      {
        nameSource: "Жим ногами",
        catalogId: "leg_press",
        matchConfidence: 0.9,
        shownTotals: null,
        sets: [set(40, 13), set(40, 14, 6)],
      },
    ],
  };
}

const NOW = new Date(2026, 11, 13, 10, 0).getTime();

beforeEach(() => {
  vi.clearAllMocks();
  read.mockReturnValue([]);
  __resetPendingChatExercisesForTests();
  clearFizrukSqliteCache();
  __setFizrukSqliteCacheForTests({});
});
afterEach(() => clearFizrukSqliteCache());

describe("recordAttachmentWorkout", () => {
  it("відхиляє вкладення без підходів до будь-якого запису", () => {
    const workout = gymup();
    workout.exercises = workout.exercises.map((exercise) => ({
      ...exercise,
      sets: [],
    }));
    expect(() => recordAttachmentWorkout(workout, "new", NOW)).toThrow(
      "У тренуванні немає жодного підходу.",
    );
    expect(persist).not.toHaveBeenCalled();
    expect(persistFizrukCustomExercises).not.toHaveBeenCalled();
  });

  it("зберігає тривалість і відстань підходу без ваги й повторів", () => {
    const workout = {
      ...gymup(),
      exercises: [
        {
          nameSource: "Біг",
          catalogId: "running",
          matchConfidence: 1,
          shownTotals: null,
          sets: [
            {
              ...set(0, 0),
              weight: null,
              reps: null,
              durationSec: 960,
              distanceM: 2600,
            },
          ],
        },
      ],
    };
    expect(recordAttachmentWorkout(workout, "new", NOW)).toMatchObject({
      exercises: 1,
      sets: 1,
    });
    const saved = persist.mock.calls[0]?.[0][0];
    expect(saved?.items[0]).toMatchObject({
      exerciseId: "running",
      sets: [
        { weightKg: 0, reps: 0, durationSec: 960, distanceM: 2600, done: true },
      ],
    });
    read.mockReturnValue([saved!]);
    expect(findAttachmentWorkoutDuplicate(workout, NOW)).toMatchObject({
      logged: true,
    });
    const [exercise] = workout.exercises;
    expect(
      findAttachmentWorkoutDuplicate(
        {
          ...workout,
          exercises: [
            {
              ...exercise!,
              sets: [{ ...exercise!.sets[0]!, distanceM: 2700 }],
            },
          ],
        },
        NOW,
      ),
    ).toMatchObject({ logged: false });
  });

  it("пише завершене тренування з типом і RPE кожного підходу", () => {
    const out = recordAttachmentWorkout(gymup(), "new", NOW);
    const w = (persist.mock.calls[0]![0] as Workout[])[0]!;
    expect(out).toMatchObject({ exercises: 2, sets: 5 });
    expect(w["planned"]).toBe(false);
    expect(new Date(w.startedAt).getHours()).toBe(12);
    expect(
      new Date(w.endedAt!).getTime() - new Date(w.startedAt).getTime(),
    ).toBe(3497_000);
    expect(w.items.map((i) => i.exerciseId)).toEqual([
      "bench_press_barbell",
      "leg_press",
    ]);
    const bench = w.items[0]!.sets!;
    expect(bench[0]).toMatchObject({
      weightKg: 20,
      reps: 12,
      done: true,
      setType: "warmup",
    });
    expect(bench[1]).toMatchObject({ weightKg: 30, reps: 10, rpe: 7 });
    expect(bench[1]!["setType"]).toBeUndefined();
    expect(w.items[1]!.sets![0]!["rpe"]).toBeUndefined();
  });

  it("сьогоднішня дата без часу: початок = зараз мінус тривалість", () => {
    const span = attachmentWorkoutSpan(
      { date: "2026-12-13", startTime: null, durationSec: 1800 },
      NOW,
    );
    expect(span.startTs).toBe(NOW - 1800_000);
    expect(span.endTs).toBe(NOW);
  });

  it("сьогоднішня дата без часу одразу по опівночі не лягає на вчора", () => {
    const justAfterMidnight = new Date(2026, 11, 13, 0, 20).getTime();
    const span = attachmentWorkoutSpan(
      { date: "2026-12-13", startTime: null, durationSec: 3600 },
      justAfterMidnight,
    );
    expect(new Date(span.startTs).getDate()).toBe(13);
    expect(new Date(span.startTs).getHours()).toBe(0);
    expect(span.endTs - span.startTs).toBe(3600_000);
  });

  it("час з екрана має перевагу; майбутня дата відхиляється", () => {
    const span = attachmentWorkoutSpan(
      { date: "2026-11-30", startTime: "18:40", durationSec: null },
      NOW,
    );
    expect(new Date(span.startTs).getHours()).toBe(18);
    expect(() =>
      recordAttachmentWorkout({ ...gymup(), date: "2027-01-01" }, "new", NOW),
    ).toThrow(AttachmentWorkoutError);
    expect(persist).not.toHaveBeenCalled();
  });

  it("вправа без збігу в каталозі стає власною", () => {
    const w0 = gymup();
    w0.exercises[1] = {
      ...w0.exercises[1]!,
      nameSource: "Махи гирей с подвыподвертом",
      catalogId: null,
      matchConfidence: 0,
    };
    expect(needsExerciseReview(w0.exercises[1]!)).toBe(true);
    recordAttachmentWorkout(w0, "new", NOW);
    const created = vi.mocked(persistFizrukCustomExercises).mock.calls[0]![0];
    expect(created).toHaveLength(1);
    const w = (persist.mock.calls[0]![0] as Workout[])[0]!;
    expect(w.items[1]!.exerciseId).toBe(created[0]!.id);
  });
});

describe("дублі", () => {
  const existing = (exerciseId: string): Workout =>
    ({
      id: "w_old",
      startedAt: new Date(2026, 10, 30, 19, 0).toISOString(),
      endedAt: new Date(2026, 10, 30, 20, 0).toISOString(),
      items: [{ id: "i1", exerciseId, nameUk: "x", sets: [] }],
      groups: [],
      warmup: null,
      cooldown: null,
      note: "",
      planned: false,
    }) as unknown as Workout;

  it("та сама дата і спільна вправа: дубль; інша дата: ні", () => {
    read.mockReturnValue([existing("leg_press")]);
    expect(findAttachmentWorkoutDuplicate(gymup(), NOW)).toMatchObject({
      workoutId: "w_old",
      overlap: 1,
    });
    expect(
      findAttachmentWorkoutDuplicate({ ...gymup(), date: "2026-11-29" }, NOW),
    ).toBeNull();
  });

  /** Те саме тренування, записане раніше тим самим шляхом. */
  const logged = (w = gymup()): Workout => {
    recordAttachmentWorkout(w, "new", NOW);
    const saved = (persist.mock.calls.at(-1)![0] as Workout[])[0]!;
    read.mockReturnValue([saved]);
    return saved;
  };

  it("ті самі скріни вдруге: тренування вже внесене", () => {
    const saved = logged();
    expect(findAttachmentWorkoutDuplicate(gymup(), NOW)).toMatchObject({
      workoutId: saved.id,
      logged: true,
      missing: 0,
      otherDay: false,
    });
  });

  it("ігнорує заплановану копію і вправу з порожнім списком підходів", () => {
    const exact = logged();
    const onlyPlanned = { ...exact, id: "planned", planned: true };
    const [bench, legPress] = gymup().exercises;
    const withEmpty = {
      ...gymup(),
      exercises: [bench!, { ...legPress!, sets: [] }],
    };
    read.mockReturnValue([onlyPlanned, existing("leg_press")]);
    expect(findAttachmentWorkoutDuplicate(withEmpty, NOW)).toBeNull();
  });

  it.each([false, true])(
    "точний дубль виграє у часткового збігу незалежно від порядку (%j)",
    (reversed) => {
      const exact = logged();
      const partial = existing("leg_press");
      read.mockReturnValue(reversed ? [exact, partial] : [partial, exact]);
      expect(findAttachmentWorkoutDuplicate(gymup(), NOW)).toMatchObject({
        workoutId: exact.id,
        overlap: 2,
        logged: true,
      });
    },
  );

  it("за відсутності дати бере найсвіжішу точну копію перед частковим збігом сьогодні", () => {
    const exact = logged();
    const newer = {
      ...exact,
      id: "newer",
      startedAt: new Date(2026, 11, 10, 10).toISOString(),
    };
    const today = {
      ...existing("leg_press"),
      startedAt: new Date(NOW).toISOString(),
    };
    read.mockReturnValue([exact, today, newer]);
    expect(
      findAttachmentWorkoutDuplicate({ ...gymup(), date: null }, NOW),
    ).toMatchObject({
      workoutId: "newer",
      logged: true,
      otherDay: true,
    });
  });

  it("некоректний час відхиляє запис і пошук дубліката до читання журналу", () => {
    const invalid = { ...gymup(), startTime: "пізніше" };
    expect(findAttachmentWorkoutDuplicate(invalid, NOW)).toBeNull();
    expect(() => recordAttachmentWorkout(invalid, "new", NOW)).toThrow(
      "Некоректна дата або час тренування.",
    );
    expect(read).not.toHaveBeenCalled();
    expect(persist).not.toHaveBeenCalled();
  });

  it("ті самі вправи, інша вага: не копія, але доповнювати нічим", () => {
    logged();
    const w = gymup();
    w.exercises[1]!.sets[1] = set(45, 14, 6);
    expect(findAttachmentWorkoutDuplicate(w, NOW)).toMatchObject({
      logged: false,
      missing: 0,
    });
  });

  it("власна вправа збігається за назвою, коли каталог її не знає", () => {
    const own = {
      ...gymup(),
      exercises: [
        {
          ...gymup().exercises[0]!,
          nameSource: "Мій рух на балконі",
          catalogId: null,
        },
      ],
    };
    logged(own);
    expect(findAttachmentWorkoutDuplicate(own, NOW)?.logged).toBe(true);
  });

  it("виправлена вправа не збігається з тією, що мала стару назву", () => {
    const saved = logged();
    const w = gymup();
    // Людина вибрала іншу вправу, а назва з файлу лишилась від збереженої.
    w.exercises = [
      {
        ...w.exercises[0]!,
        catalogId: "deadlift",
        nameSource: saved.items[0]!.nameUk ?? "",
      },
    ];
    expect(findAttachmentWorkoutDuplicate(w, NOW)).toBeNull();
  });

  it("невиконаний підхід у журналі не робить тренування внесеним", () => {
    const saved = logged();
    saved.items[0]!.sets![0]!.done = false;
    expect(findAttachmentWorkoutDuplicate(gymup(), NOW)?.logged).toBe(false);
  });

  it("підхід, збережений без повторів, не дорівнює підходу з повторами", () => {
    const saved = logged();
    saved.items[0]!.sets![0]!.reps = 0;
    expect(findAttachmentWorkoutDuplicate(gymup(), NOW)?.logged).toBe(false);
  });

  it("одна вправа двома рядками, з id і лише з назвою: та сама копія", () => {
    const w = gymup();
    const ex = w.exercises[1]!;
    const def = FizrukData.EXERCISES.find((d) => d.id === ex.catalogId)!;
    w.exercises = [
      ex,
      {
        ...ex,
        catalogId: null,
        nameSource: def.name.uk,
        sets: [set(50, 5, 8)],
      },
    ];
    expect(logged(w).items).toHaveLength(1);
    expect(findAttachmentWorkoutDuplicate(w, NOW)?.logged).toBe(true);
    expect(
      findAttachmentWorkoutDuplicate({ ...w, date: null }, NOW)?.otherDay,
    ).toBe(true);
  });

  it("без дати точна копія знаходиться за інший день", () => {
    const saved = logged();
    const undated = { ...gymup(), date: null };
    expect(findAttachmentWorkoutDuplicate(undated, NOW)).toMatchObject({
      workoutId: saved.id,
      logged: true,
      otherDay: true,
    });
    // Доповнювати тренування іншого дня не можна.
    expect(() => recordAttachmentWorkout(undated, "merge", NOW)).toThrow(
      AttachmentWorkoutError,
    );
  });

  it("без дати частковий збіг за інший день не вважається копією", () => {
    logged();
    const part = { ...gymup(), date: null };
    part.exercises = part.exercises.slice(0, 1);
    expect(findAttachmentWorkoutDuplicate(part, NOW)).toBeNull();
  });

  it("та сама програма іншого дня з датою: не дубль", () => {
    logged();
    expect(
      findAttachmentWorkoutDuplicate({ ...gymup(), date: "2026-12-07" }, NOW),
    ).toBeNull();
  });

  it("із двох часткових збігів того самого дня бере більше спільних вправ", () => {
    const partial = existing("leg_press");
    const withAnotherExercise = {
      ...partial,
      id: "w_wider",
      items: [...partial.items, ...existing("bench_press_barbell").items],
    };
    read.mockReturnValue([partial, withAnotherExercise]);
    expect(findAttachmentWorkoutDuplicate(gymup(), NOW)).toMatchObject({
      workoutId: "w_wider",
      overlap: 2,
      logged: false,
    });
  });

  it("доповнити наявне додає лише вправи, яких у ньому немає", () => {
    const unrelated = { ...existing("running"), id: "w_unchanged" };
    read.mockReturnValue([existing("leg_press"), unrelated]);
    const out = recordAttachmentWorkout(gymup(), "merge", NOW);
    expect(out).toMatchObject({ workoutId: "w_old", exercises: 1, sets: 3 });
    const all = persist.mock.calls[0]![0] as Workout[];
    expect(all).toHaveLength(2);
    expect(all[1]).toBe(unrelated);
    expect(all[0]!.items.map((i) => i.exerciseId)).toEqual([
      "leg_press",
      "bench_press_barbell",
    ]);
  });
});
