// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import {
  ACTIVE_WORKOUT_KEY,
  computeWorkoutSetCount,
  type InjuryMark,
} from "@sergeant/fizruk-domain";
import type { InjurySiteId } from "@sergeant/fizruk-domain/data";
import type { WorkoutItem } from "@sergeant/fizruk-domain/domain";
import { useFizrukProgramStart } from "./useFizrukProgramStart";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../lib/sqliteReader";

type AddedItem = Partial<WorkoutItem>;

type SetupWorkout = {
  id?: string;
  startedAt?: string;
  endedAt?: string | null;
  items?: Array<{
    exerciseId?: string;
    type?: string;
    sets?: Array<{
      weightKg?: number;
      reps?: number;
      done?: boolean;
      setType?: string;
    }>;
  }>;
};

interface SetupOptions {
  recoveryBy?: Record<string, { status: "red" | "yellow" | "green" }>;
  injurySites?: ReadonlySet<InjurySiteId>;
  injuryMarks?: InjuryMark[];
}

function setup(workouts: SetupWorkout[] = [], options: SetupOptions = {}) {
  const added: AddedItem[] = [];
  const navigate = vi.fn();
  const createWorkout = vi.fn(() => ({ id: "w-new" }));
  const addItem = vi.fn((_w: string, item: AddedItem) => {
    added.push(item);
    return "item-id";
  });
  const exercises = [
    {
      id: "bench",
      name: { uk: "Жим" },
      primaryGroup: "chest",
      muscles: { primary: ["pec"], secondary: ["tri"] },
    },
    {
      id: "run",
      name: { uk: "Біг" },
      primaryGroup: "cardio",
    },
    { id: "plank", name: { uk: "Планка" }, primaryGroup: "core" },
    // Справжній id каталогу: зонна половина травма-перевірки читає реєстр
    // `EXERCISE_INJURY_ZONES` за id (жим — плечовий суглоб).
    {
      id: "bench_press_barbell",
      name: { uk: "Жим лежачи" },
      primaryGroup: "chest",
      muscles: { primary: ["pectoralis_major"], secondary: [] },
    },
  ];
  const onConflict = vi.fn<(start: () => void) => void>();
  const onRecoveryConflict = vi.fn<(start: () => void) => void>();
  let sites = options.injurySites;
  const { result, rerender } = renderHook(() =>
    useFizrukProgramStart({
      workouts: workouts as never,
      createWorkout,
      addItem,
      exercises,
      navigate,
      onConflict,
      recoveryBy: options.recoveryBy ?? {},
      injurySites: sites ?? new Set<InjurySiteId>(),
      injuryMarks: options.injuryMarks ?? [],
      onRecoveryConflict,
    }),
  );
  return {
    updateSites: (next: InjurySiteId[]) => {
      sites = new Set(next);
      rerender();
    },
    start: result.current,
    added,
    navigate,
    createWorkout,
    addItem,
    onConflict,
    onRecoveryConflict,
  };
}

describe("useFizrukProgramStart", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("no-ops for a null session", () => {
    const { start, createWorkout, navigate } = setup();
    start(null);
    expect(createWorkout).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("no-ops when no session exercises resolve", () => {
    const { start, createWorkout } = setup();
    start({ exerciseIds: ["unknown"] });
    expect(createWorkout).not.toHaveBeenCalled();
  });

  it("creates a workout, adds items, persists active id, and navigates", () => {
    const { start, added, navigate } = setup();
    start({ exerciseIds: ["bench", "run"] });
    expect(added).toHaveLength(2);
    expect(navigate).toHaveBeenCalledWith("workout/w-new");
    expect(localStorage.getItem(ACTIVE_WORKOUT_KEY)).toBe("w-new");
    expect(sessionStorage.getItem("fizruk_workouts_mode")).toBeNull();
  });

  it("кардіо — дистанція × час з одним порожнім рядком підходу", () => {
    const { start, added } = setup();
    start({ exerciseIds: ["run"] });
    const cardio = added.find((i) => i.exerciseId === "run");
    expect(cardio?.type).toBe("distance");
    expect(cardio?.measure).toBe("distance_time");
    expect(cardio?.sets).toEqual([{ weightKg: 0, reps: 0 }]);
  });

  it("легший тиждень: половина підходів, вага з минулого разу без кроку", () => {
    const history = [
      {
        endedAt: "2026-07-01T10:00:00.000Z",
        items: [
          {
            exerciseId: "bench",
            sets: [{ weightKg: 60, reps: 5, done: true }],
          },
        ],
      },
    ];
    const session = {
      exerciseIds: ["bench"],
      progressionKg: 2.5,
      plan: { sets: 5, reps: 5 },
    };
    const weights = (added: { sets?: unknown }[]) =>
      (added[0]?.sets as { weightKg: number }[]).map((s) => s.weightKg);
    const normal = setup(history);
    normal.start(session);
    expect(weights(normal.added)).toEqual(Array(5).fill(62.5));
    const lighter = setup(history);
    lighter.start(session, null, true);
    expect(weights(lighter.added)).toEqual(Array(3).fill(60));
  });

  it("не підвищує вагу за невиконаними підходами і розминкою", () => {
    const { start, added } = setup([
      {
        endedAt: "2026-07-01T10:00:00.000Z",
        items: [
          {
            exerciseId: "bench",
            sets: [
              { weightKg: 60, reps: 5, done: true },
              { weightKg: 100, reps: 5, done: false },
              { weightKg: 80, reps: 5, setType: "warmup" },
            ],
          },
        ],
      },
    ]);
    start({ exerciseIds: ["bench"], progressionKg: 2.5 });
    expect(added[0]?.sets?.[0]?.weightKg).toBe(62.5);
  });

  it("пропускає останню сесію без виконаних підходів вправи", () => {
    const { start, added } = setup(
      [100, 60].map((weightKg, i) => ({
        endedAt: "2026-07-01T10:00:00.000Z",
        items: [
          { exerciseId: "bench", sets: [{ weightKg, reps: 5, done: i === 1 }] },
        ],
      })),
    );
    start({ exerciseIds: ["bench"], progressionKg: 2.5 });
    expect(added[0]?.sets?.[0]?.weightKg).toBe(62.5);
  });
  it("applies progression to the last-used weight for strength exercises", () => {
    const { start, added } = setup([
      {
        endedAt: "2026-07-01T10:00:00.000Z",
        items: [{ exerciseId: "bench", sets: [{ weightKg: 50 }] }],
      },
    ]);
    start({ exerciseIds: ["bench"], progressionKg: 2.5 });
    const bench = added.find((i) => i.exerciseId === "bench");
    expect(bench?.sets?.[0]?.weightKg).toBe(52.5);
  });

  it("defaults strength weight to 0 when no prior history exists", () => {
    const { start, added } = setup();
    start({ exerciseIds: ["bench"], progressionKg: 5 });
    const bench = added.find((i) => i.exerciseId === "bench");
    expect(bench?.sets?.[0]?.weightKg).toBe(0);
  });

  it("сіє рядки плану (вага + нижній край повторів) з done: false — жоден не зарахований (П-Фз3-5)", () => {
    const { start, added } = setup([
      {
        endedAt: "2026-07-01T10:00:00.000Z",
        items: [{ exerciseId: "bench", sets: [{ weightKg: 50, reps: 8 }] }],
      },
    ]);
    start({ exerciseIds: ["bench"], progressionKg: 2.5 });
    const sets = added.find((i) => i.exerciseId === "bench")?.sets;
    expect(sets).toEqual([
      { weightKg: 52.5, reps: 8, done: false },
      { weightKg: 52.5, reps: 8, done: false },
      { weightKg: 52.5, reps: 8, done: false },
    ]);
    expect(
      computeWorkoutSetCount({ items: [{ type: "strength", sets }] }),
    ).toBe(0);
  });

  it("старт із програми пише привʼязку до слоту (П-10)", () => {
    const { start, createWorkout } = setup();
    start(
      { exerciseIds: ["bench"] },
      { programId: "starting_strength", slot: 2 },
    );
    expect(createWorkout).toHaveBeenCalledWith({
      programRef: { programId: "starting_strength", slot: 2 },
    });
  });

  it("невалідний слот не пишеться, тренування стартує поза програмою", () => {
    const { start, createWorkout } = setup();
    start({ exerciseIds: ["bench"] }, { programId: "ppl", slot: -1 });
    expect(createWorkout).toHaveBeenCalledWith();
  });

  it("утримання стартує трьома рядками секунд плану з done: false (лічильник «0 з 3»)", () => {
    const { start, added } = setup();
    start({ exerciseIds: ["plank"] });
    const plank = added.find((i) => i.exerciseId === "plank");
    expect(plank?.type).toBe("time");
    expect(plank?.measure).toBe("time");
    expect(plank?.sets).toEqual([
      { weightKg: 0, reps: 0, durationSec: 20, done: false },
      { weightKg: 0, reps: 0, durationSec: 20, done: false },
      { weightKg: 0, reps: 0, durationSec: 20, done: false },
    ]);
  });

  it("памʼять людини сильніша за план: планка, перемкнута на повтори, стартує з повторами", () => {
    __setFizrukSqliteCacheForTests({ exercisePrefs: { plank: "reps" } });
    try {
      const { start, added } = setup();
      start({ exerciseIds: ["plank"] });
      const plank = added.find((i) => i.exerciseId === "plank");
      expect(plank?.measure).toBe("reps");
      expect(plank?.type).toBe("strength");
      expect(plank?.sets).toHaveLength(3);
    } finally {
      clearFizrukSqliteCache();
    }
  });

  it("власний план сесії (5×5) сіє пʼять рядків", () => {
    const { start, added } = setup();
    start({ exerciseIds: ["bench"], plan: { sets: 5, reps: 5 } });
    const sets = added.find((i) => i.exerciseId === "bench")?.sets;
    expect(sets).toHaveLength(5);
    expect(sets?.every((s) => s.reps === 5 && s.done === false)).toBe(true);
  });

  it("defers creation to the conflict resolver when a workout is unfinished", () => {
    const { start, createWorkout, onConflict } = setup([{ endedAt: null }]);

    start({ exerciseIds: ["bench"] });

    expect(createWorkout).not.toHaveBeenCalled();
    expect(onConflict).toHaveBeenCalledTimes(1);
    onConflict.mock.calls[0]?.[0]();
    expect(createWorkout).toHaveBeenCalledTimes(1);
  });
});

/**
 * Старт програми мусить іти тими самими захистами, що й старт шаблону
 * (аудит 2026-11-17, §3.4): жорстке застереження відновлення/травми
 * (ADR-0083) і режим повернення, у якому вага не підвищується (канон §6,
 * журнал 2026-08-31).
 */
describe("useFizrukProgramStart — захисти старту", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-17T09:00:00.000Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("перевіряє нову травму, яка надійшла під час діалогу активного тренування", () => {
    const h = setup([{ endedAt: null }]);
    h.start({ exerciseIds: ["bench_press_barbell"] });
    expect(h.onConflict).toHaveBeenCalledOnce();
    h.updateSites(["shoulder"]);
    h.onConflict.mock.calls[0]![0]();
    expect(h.createWorkout).not.toHaveBeenCalled();
    expect(h.onRecoveryConflict).toHaveBeenCalledOnce();
    h.onRecoveryConflict.mock.calls[0]![0]();
    expect(h.createWorkout).toHaveBeenCalledOnce();
    expect(h.onConflict).toHaveBeenCalledOnce();
  });
  it("не перепитує про ту саму травму після діалогу активного тренування", () => {
    const h = setup([{ endedAt: null }], {
      injurySites: new Set<InjurySiteId>(["shoulder"]),
    });
    h.start({ exerciseIds: ["bench_press_barbell"] });
    h.onRecoveryConflict.mock.calls[0]![0]();
    h.updateSites(["shoulder"]);
    h.onConflict.mock.calls[0]![0]();
    expect(h.createWorkout).toHaveBeenCalledOnce();
    expect(h.onRecoveryConflict).toHaveBeenCalledOnce();
  });
  it("перевіряє іншу активну сесію, що з’явилась під час повторного попередження", () => {
    const sessions = [{ id: "A", endedAt: null }];
    const h = setup(sessions);
    h.start({ exerciseIds: ["bench_press_barbell"] });
    h.updateSites(["shoulder"]);
    h.onConflict.mock.calls[0]![0]();
    sessions[0] = { id: "B", endedAt: null };
    h.updateSites(["shoulder"]);
    h.onRecoveryConflict.mock.calls[0]![0]();
    expect(h.createWorkout).not.toHaveBeenCalled();
    expect(h.onConflict).toHaveBeenCalledTimes(2);
    h.onConflict.mock.calls[1]![0]();
    expect(h.createWorkout).toHaveBeenCalledOnce();
  });
  it("травмована зона вправи зупиняє старт до підтвердження", () => {
    const { start, createWorkout, onRecoveryConflict } = setup([], {
      injurySites: new Set<InjurySiteId>(["shoulder"]),
    });

    start({ exerciseIds: ["bench_press_barbell"] });

    expect(createWorkout).not.toHaveBeenCalled();
    expect(onRecoveryConflict).toHaveBeenCalledTimes(1);
    onRecoveryConflict.mock.calls[0]?.[0]();
    expect(createWorkout).toHaveBeenCalledTimes(1);
  });

  it("червоний статус мʼяза старту не зупиняє: його видно на картці", () => {
    const { start, createWorkout, onRecoveryConflict } = setup([], {
      recoveryBy: { pectoralis_major: { status: "red" } },
    });
    start({ exerciseIds: ["bench_press_barbell"] });
    expect(onRecoveryConflict).not.toHaveBeenCalled();
    expect(createWorkout).toHaveBeenCalledTimes(1);
  });

  it("жовтий статус не зупиняє: це порада", () => {
    const { start, createWorkout, onRecoveryConflict } = setup([], {
      recoveryBy: { pectoralis_major: { status: "yellow" } },
    });
    start({ exerciseIds: ["bench_press_barbell"] });
    expect(onRecoveryConflict).not.toHaveBeenCalled();
    expect(createWorkout).toHaveBeenCalledTimes(1);
  });

  it("після паузи не додає крок програми і знижує вагу", () => {
    // Остання сесія 100×5 понад 4 місяці тому: режим повернення, а не
    // «100 + 2.5».
    const { start, added } = setup([
      {
        startedAt: "2026-07-01T10:00:00.000Z",
        endedAt: "2026-07-01T11:00:00.000Z",
        items: [
          {
            exerciseId: "bench",
            type: "strength",
            sets: [{ weightKg: 100, reps: 5 }],
          },
        ],
      },
    ]);
    start({ exerciseIds: ["bench"], progressionKg: 2.5 });
    const w = added.find((i) => i.exerciseId === "bench")?.sets?.[0]?.weightKg;
    expect(w).toBeLessThan(100);
  });

  it("свіжо знята позначка травми теж вимикає прогресію", () => {
    // Сесія три дні тому — паузи немає, але позначку на груди знято вчора:
    // 21 день мʼякого режиму (ADR-0083 § Наслідки, E-5).
    const { start, added } = setup(
      [
        {
          startedAt: "2026-11-14T10:00:00.000Z",
          endedAt: "2026-11-14T11:00:00.000Z",
          items: [
            {
              exerciseId: "bench_press_barbell",
              type: "strength",
              sets: [{ weightKg: 100, reps: 5 }],
            },
          ],
        },
      ],
      {
        injuryMarks: [
          {
            id: "inj_1",
            site: "chest",
            startedAt: "2026-11-01T10:00:00.000Z",
            clearedAt: "2026-11-16T10:00:00.000Z",
          },
        ],
      },
    );
    start({ exerciseIds: ["bench_press_barbell"], progressionKg: 2.5 });
    const w = added.find((i) => i.exerciseId === "bench_press_barbell")
      ?.sets?.[0]?.weightKg;
    expect(w).toBeLessThan(100);
  });

  it("без режиму повернення прогресія програми діє як раніше", () => {
    const { start, added } = setup([
      {
        startedAt: "2026-11-14T10:00:00.000Z",
        endedAt: "2026-11-14T11:00:00.000Z",
        items: [
          {
            exerciseId: "bench",
            type: "strength",
            sets: [{ weightKg: 100, reps: 5 }],
          },
        ],
      },
    ]);
    start({ exerciseIds: ["bench"], progressionKg: 2.5 });
    expect(
      added.find((i) => i.exerciseId === "bench")?.sets?.[0]?.weightKg,
    ).toBe(102.5);
  });
});
