// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { Workout as FizrukWorkout } from "@sergeant/fizruk-domain";

// `fizruk_workouts_v1` is tombstoned — `readFizrukWorkouts` reads the SQLite
// cache. Fake it in-memory so these read-only query specs can seed workouts.
const mem = vi.hoisted(() => ({ workouts: [] as unknown[] }));
vi.mock("./fizrukActions/shared", async (orig) => {
  const actual = await orig<typeof import("./fizrukActions/shared")>();
  return {
    ...actual,
    readFizrukWorkouts: vi.fn(() => mem.workouts as FizrukWorkout[]),
  };
});

import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../../../modules/fizruk/lib/sqliteReader";
import { handleQueryFizrukAction } from "./queryFizrukActions";
import type { ChatAction } from "./types";

beforeEach(() => {
  localStorage.clear();
  mem.workouts = [];
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-04-22T12:00:00"));
});
afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

function call(action: ChatAction): string {
  const out = handleQueryFizrukAction(action);
  if (out == null) {
    throw new Error(`handler returned ${typeof out}, expected string|object`);
  }
  return typeof out === "string" ? out : out.result;
}

function item(
  nameUk: string,
  primary: string[],
  sets: Array<{ weightKg: number; reps: number; done?: boolean }>,
) {
  return {
    id: `it_${nameUk}`,
    nameUk,
    type: "strength" as const,
    musclesPrimary: primary,
    musclesSecondary: [],
    sets,
    durationSec: 0,
    distanceM: 0,
  };
}

/** Seed completed (+ one planned/incomplete) workouts relative to 2026-04-22. */
function seed(): void {
  mem.workouts = [
    {
      id: "w1",
      startedAt: "2026-04-20T10:00:00",
      endedAt: "2026-04-20T11:00:00",
      items: [
        item(
          "Жим лежачи",
          ["Груди"],
          [
            { weightKg: 80, reps: 8 },
            { weightKg: 82.5, reps: 6 },
          ],
        ),
      ],
    },
    {
      id: "w2",
      startedAt: "2026-04-15T10:00:00",
      endedAt: "2026-04-15T11:00:00",
      items: [item("Присідання", ["Ноги"], [{ weightKg: 100, reps: 5 }])],
    },
    {
      id: "w3",
      startedAt: "2026-04-10T10:00:00",
      endedAt: "2026-04-10T11:00:00",
      items: [item("Жим лежачи", ["Груди"], [{ weightKg: 75, reps: 8 }])],
    },
    {
      id: "w_old",
      startedAt: "2026-01-01T10:00:00",
      endedAt: "2026-01-01T11:00:00",
      items: [item("Жим лежачи", ["Груди"], [{ weightKg: 70, reps: 8 }])],
    },
    {
      id: "w_planned",
      startedAt: "2026-04-21T10:00:00",
      endedAt: null,
      items: [item("Жим лежачи", ["Груди"], [{ weightKg: 90, reps: 5 }])],
    },
  ];
}

// ---------------------------------------------------------------------------
// query_workouts
// ---------------------------------------------------------------------------
describe("query_workouts", () => {
  it("happy: lists completed workouts in default window with volume", () => {
    seed();
    const out = call({ name: "query_workouts", input: {} });
    expect(out).toContain("Тренувань за 30 днів: 3"); // w1,w2,w3 (not old, not planned)
    expect(out).toMatch(/обʼєм/i);
    // id потрібні для copy_workout / finish_workout / delete_workout.
    expect(out).toContain("(id:w1)");
    expect(out).toContain("(id:w3)");
  });

  it("happy: filters by exercise", () => {
    seed();
    const out = call({
      name: "query_workouts",
      input: { exercise: "жим" },
    });
    expect(out).toContain("2"); // w1 + w3 bench
    expect(out).toContain("Жим лежачи");
    expect(out).not.toContain("Присідання");
  });

  it("happy: filters by muscle", () => {
    seed();
    const out = call({
      name: "query_workouts",
      input: { muscle: "ноги" },
    });
    expect(out).toContain("Присідання");
    expect(out).not.toContain("Жим лежачи");
  });

  it("error: no matches returns message", () => {
    seed();
    const out = call({
      name: "query_workouts",
      input: { exercise: "плавання" },
    });
    expect(out).toContain("Немає");
  });

  it("shape: result is a non-empty string", () => {
    seed();
    const out = call({ name: "query_workouts", input: { period_days: 365 } });
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// exercise_progress
// ---------------------------------------------------------------------------
describe("exercise_progress", () => {
  it("happy: trends max weight first → last session", () => {
    seed();
    const out = call({
      name: "exercise_progress",
      input: { exercise_name: "жим" },
    });
    expect(out).toContain("Прогрес");
    expect(out).toMatch(/75 → 82,5/); // w3 first (75) → w1 last (82.5)
  });

  it("error: missing exercise_name returns guidance", () => {
    seed();
    const out = call({ name: "exercise_progress", input: {} });
    expect(out).toContain("Вкажи назву вправи");
  });

  it("error: unknown exercise returns no-data message", () => {
    seed();
    const out = call({
      name: "exercise_progress",
      input: { exercise_name: "плавання" },
    });
    expect(out).toContain("Немає записів");
  });

  it("shape: result is a non-empty string", () => {
    seed();
    const out = call({
      name: "exercise_progress",
      input: { exercise_name: "присід", period_days: 365 },
    });
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
  });
});

// Фз-3 (в), спека `fizruk-set-done-flag-and-set-type.md`: рядок плану несе
// значення плану й `done: false` і до ✓ людини не зарахований — ні в макс.
// вагу, ні в кількість підходів, навіть у завершеному тренуванні.
describe("незроблені рядки плану (done: false)", () => {
  function seedWithPlanRow(): void {
    seed();
    const w1 = mem.workouts[0] as FizrukWorkout;
    w1.items[0]!.sets = [
      ...(w1.items[0]!.sets ?? []),
      { weightKg: 120, reps: 10, done: false },
    ];
  }

  it("exercise_progress не бере вагу незробленого рядка", () => {
    seedWithPlanRow();
    const out = call({
      name: "exercise_progress",
      input: { exercise_name: "жим" },
    });
    expect(out).toMatch(/75 → 82,5/);
    expect(out).not.toContain("120");
  });

  it("training_stats і query_workouts не рахують його підходом", () => {
    seedWithPlanRow();
    expect(
      call({ name: "training_stats", input: { period_days: 30 } }),
    ).toContain("підходів: 4");
    expect(call({ name: "query_workouts", input: {} })).toContain("2 підх.");
  });
});

// ---------------------------------------------------------------------------
// training_stats
// ---------------------------------------------------------------------------
describe("training_stats", () => {
  it("happy: aggregates frequency and top exercises/muscles", () => {
    seed();
    const out = call({ name: "training_stats", input: {} });
    expect(out).toContain("Статистика тренувань");
    expect(out).toContain("Тренувань: 3");
    expect(out).toContain("Жим лежачи (2)"); // bench in w1 + w3
  });

  it("does not count a stretch towards top muscles", () => {
    mem.workouts = [
      {
        id: "wm",
        startedAt: "2026-04-21T10:00:00",
        endedAt: "2026-04-21T11:00:00",
        items: [
          item("Тяга", ["Спина"], [{ weightKg: 50, reps: 10 }]),
          {
            ...item("Розтяжка", ["Задня поверхня"], []),
            primaryGroup: "mobility",
          },
        ],
      },
    ];
    const out = call({ name: "training_stats", input: {} });
    expect(out).toContain("Топ мʼязи: Спина (1)");
    expect(out).not.toContain("Задня поверхня");
  });

  it("error: empty window returns no-data message", () => {
    seed();
    const out = call({ name: "training_stats", input: { period_days: 1 } });
    expect(out).toContain("Немає");
  });

  it("shape: result is a non-empty string", () => {
    seed();
    const out = call({ name: "training_stats", input: { period_days: 365 } });
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// router
// ---------------------------------------------------------------------------
describe("handleQueryFizrukAction router", () => {
  it("returns undefined for non-fizruk-query actions", () => {
    const out = handleQueryFizrukAction({
      name: "query_transactions",
      input: { query: "АТБ" },
    } as ChatAction);
    expect(out).toBeUndefined();
  });
});

describe("історія тренувань до поточного моменту", () => {
  beforeEach(() => {
    const done = (id: string, day: string, weightKg: number) => ({
      id,
      startedAt: `${day}T10:00:00`,
      endedAt: `${day}T11:00:00`,
      items: [item("Жим лежачи", ["Груди"], [{ weightKg, reps: 5 }])],
    });
    mem.workouts = [
      done("last-real", "2026-04-22", 80),
      done("future", "2026-04-23", 120),
      done("earlier", "2026-04-21", 75),
    ];
  });

  it("перелік завершених тренувань не показує майбутній запис", () => {
    const out = call({ name: "query_workouts", input: { period_days: 3 } });
    expect(out).toContain("Тренувань за 3 днів: 2");
    expect(out).toContain("id:last-real");
    expect(out).not.toContain("id:future");
  });

  it("майбутній жим не змінює найкращий результат чи число підходів", () => {
    const progress = call({
      name: "exercise_progress",
      input: { exercise_name: "жим", period_days: 3 },
    });
    expect(progress).toContain("Найкраще: 80 кг");
    const stats = call({ name: "training_stats", input: { period_days: 3 } });
    expect(stats).toContain("Тренувань: 2");
    expect(stats).toContain("підходів: 2");
  });

  it("прямий запит за id може прочитати конкретний запис поза часовим вікном", () => {
    const out = call({
      name: "query_workouts",
      input: { workout_id: "future" },
    });
    expect(out).toContain("(id:future, завершене)");
    expect(out).toContain("120 кг × 5 повт");
  });
});

it("маршрутизує читання шаблонів тренувань", () => {
  __setFizrukSqliteCacheForTests({ workoutTemplates: [] });
  expect(
    call({ name: "list_fizruk_items", input: { kind: "templates" } }),
  ).toBe("Шаблонів тренувань немає.");
});

// ─────────────────────────────────────────────────────────────────────────────
// query_body_log
// ─────────────────────────────────────────────────────────────────────────────
describe("query_body_log", () => {
  beforeEach(() => clearFizrukSqliteCache());
  const iso = (daysAgo: number) =>
    new Date(Date.now() - daysAgo * 86_400_000).toISOString();

  const dailyFields = {
    sleepHours: null,
    energyLevel: null,
    moodScore: null,
    note: "",
  };

  it("одне зважування, віддзеркалене в журналі й замірах, не подвоює історію", () => {
    __setFizrukSqliteCacheForTests({
      measurements: [{ id: "m", at: iso(1), weightKg: 82 }],
      dailyLog: [{ ...dailyFields, id: "d", at: iso(1), weightKg: 82 }],
    });
    const out = call({ name: "query_body_log", input: { metric: "weight" } });
    expect(out).toContain("(1 запис)");
    expect(out).not.toContain("Останні:");
  });

  it("бере останню вагу доби пристрою, за однакового часу перевага заміру", () => {
    __setFizrukSqliteCacheForTests({
      measurements: [
        { id: "a", at: "2026-04-21T23:55:00", weightKg: 82 },
        { id: "b", at: "2026-04-22T10:00:00", weightKg: 81 },
        { id: "future", at: "2026-04-22T12:01:00", weightKg: 95 },
      ],
      dailyLog: [
        {
          ...dailyFields,
          id: "early",
          at: "2026-04-22T00:05:00",
          weightKg: 90,
        },
        { ...dailyFields, id: "same", at: "2026-04-22T10:00:00", weightKg: 83 },
      ],
    });
    const out = call({ name: "query_body_log", input: { metric: "weight" } });
    expect(out).toContain("(2 записи)");
    expect(out).toContain("82 кг → останній: 81 кг");
    expect(out).toContain("Мін: 81 | макс: 82 кг");
  });

  it("не змішує неповні заміри шиї й талії та зберігає обидва обхвати за добу", () => {
    __setFizrukSqliteCacheForTests({
      measurements: [
        { id: "a", at: "2026-04-22T08:00:00", neckCm: 38.5 },
        { id: "b", at: "2026-04-22T09:00:00", waistCm: 88 },
        { id: "c", at: "2026-04-22T10:00:00", neckCm: 39.5 },
      ],
    });
    expect(
      call({ name: "query_body_log", input: { metric: "neck" } }),
    ).toContain("38,5 см → останній: 39,5 см (+1)");
    expect(
      call({ name: "query_body_log", input: { metric: "waist" } }),
    ).toContain("88 см → останній: 88 см");
  });

  it("вага з пізнішого запису журналу замінює ранковий замір у межах однієї доби", () => {
    __setFizrukSqliteCacheForTests({
      measurements: [{ id: "m", at: "2026-04-22T08:00:00", weightKg: 84 }],
      dailyLog: [
        {
          ...dailyFields,
          id: "later",
          at: "2026-04-22T11:00:00",
          weightKg: 81.5,
        },
      ],
    });
    const out = call({
      name: "query_body_log",
      input: { metric: "weight", period_days: 1 },
    });
    expect(out).toContain("Вага за 1 день (1 запис)");
    expect(out).toContain("Мін: 81,5 | макс: 81,5 кг");
  });
  it("вага з майбутніх замірів і журналу не рахується останньою чи максимальною", () => {
    __setFizrukSqliteCacheForTests({
      measurements: [
        { id: "m1", at: iso(1), weightKg: 82 },
        { id: "future-measurement", at: iso(-1), weightKg: 94 },
      ] as never,
      dailyLog: [
        { id: "d1", at: iso(0), weightKg: 81 },
        { id: "future-daily", at: iso(-2), weightKg: 95 },
      ] as never,
    });
    const out = call({ name: "query_body_log", input: { metric: "weight" } });
    expect(out).toContain("(2 записи)");
    expect(out).toContain("82 кг → останній: 81 кг");
    expect(out).toContain("Мін: 81 | макс: 82 кг");
  });

  it("happy: вага зі замірів і журналу, перша/остання/мін/макс", () => {
    __setFizrukSqliteCacheForTests({
      measurements: [{ id: "m1", at: iso(10), weightKg: 82 }] as never,
      dailyLog: [{ id: "d1", at: iso(2), weightKg: 80.5 }] as never,
    });
    const out = call({ name: "query_body_log", input: { metric: "weight" } });
    expect(out).toContain("Вага за 30 днів (2 записи)");
    expect(out).toContain("82 кг → останній: 80,5 кг");
    expect(out).toContain("Мін: 80,5");
  });

  it("happy: сон береться з журналу", () => {
    __setFizrukSqliteCacheForTests({
      dailyLog: [{ id: "d1", at: iso(1), sleepHours: 7 }] as never,
    });
    expect(
      call({ name: "query_body_log", input: { metric: "sleep" } }),
    ).toContain("Сон за 30 днів");
  });

  it.each([
    [1, "1 день"],
    [2, "2 дні"],
    [11, "11 днів"],
  ] as const)("порожній журнал за %i діб", (period_days, period) => {
    __setFizrukSqliteCacheForTests({ measurements: [], dailyLog: [] });
    expect(
      call({
        name: "query_body_log",
        input: { metric: "weight", period_days },
      }),
    ).toContain("Період охоплює " + period + ".");
  });
  it("error: невідомий показник і порожній період", () => {
    expect(
      call({ name: "query_body_log", input: { metric: "foo" } }),
    ).toContain("Невідомий показник");
    __setFizrukSqliteCacheForTests({ measurements: [], dailyLog: [] });
    expect(
      call({ name: "query_body_log", input: { metric: "waist" } }),
    ).toContain("Немає записів");
  });
});
