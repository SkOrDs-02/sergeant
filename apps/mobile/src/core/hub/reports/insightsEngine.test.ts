import { STORAGE_KEYS } from "@sergeant/shared";

import { safeReadStringLS } from "@/lib/storage";
import {
  __setRoutineSqliteCompletionsCacheForTests,
  __setRoutineSqliteStateCacheForTests,
} from "@/modules/routine/lib/sqliteReader";
import { generateInsights } from "./insightsEngine";

jest.mock("@/lib/storage", () => ({ safeReadStringLS: jest.fn() }));

const readString = jest.mocked(safeReadStringLS);
const workoutInsight = {
  id: "best_workout_day",
  title: "Найпродуктивніший день для тренувань",
  stat: "Понеділок",
  detail: "14 з 20 тренувань",
};
const workouts = Array.from({ length: 20 }, (_, index) => {
  const day = 5 + (index % 5) * 7 + (index < 14 ? 0 : 2);
  const startedAt = new Date(Date.UTC(2026, 0, day, 12));
  return {
    startedAt: index % 2 === 0 ? startedAt.toISOString() : startedAt.getTime(),
    endedAt: new Date(Date.UTC(2026, 0, day, 13)).toISOString(),
  };
});

function days(month: string, count: number, first = 1): string[] {
  return Array.from(
    { length: count },
    (_, index) => `${month}-${String(first + index).padStart(2, "0")}`,
  );
}

function seedCompletions(archived = false): void {
  __setRoutineSqliteStateCacheForTests({
    habits: [
      { id: "active", name: "Читати", archived },
      { id: "archived", name: "Архів", archived: true },
    ],
  });
  __setRoutineSqliteCompletionsCacheForTests({
    completions: {
      active: [...days("2026-01", 14), ...days("2026-02", 14)],
      archived: days("2026-01", 31),
    },
  });
}

beforeEach(() => {
  readString.mockReset().mockReturnValue(null);
  __setRoutineSqliteStateCacheForTests({ refreshedAt: null });
  __setRoutineSqliteCompletionsCacheForTests({ refreshedAt: null });
});

describe("мобільні висновки у Звітах Hub", () => {
  it.each([
    { shape: "масив", data: workouts },
    { shape: "обʼєкт", data: { workouts } },
  ])("читає збережені тренування: $shape", ({ data }) => {
    readString.mockReturnValue(JSON.stringify(data));

    expect(generateInsights()).toEqual([workoutInsight]);
    expect(readString).toHaveBeenCalledWith(STORAGE_KEYS.FIZRUK_WORKOUTS);
  });

  it("зберігає висновок, якщо поруч із коректними є пошкоджені й незавершені записи", () => {
    readString.mockReturnValue(
      JSON.stringify([
        ...workouts,
        null,
        { startedAt: "not-a-date", endedAt: "2026-01-05T13:00:00Z" },
        { endedAt: "2026-01-05T13:00:00Z" },
        { ...workouts[0], endedAt: null },
      ]),
    );

    expect(generateInsights()).toEqual([workoutInsight]);
  });

  it("вимагає 20 завершених тренувань із коректною датою", () => {
    readString.mockReturnValue(
      JSON.stringify([
        ...workouts.slice(0, 19),
        { startedAt: "not-a-date", endedAt: "2026-01-05T13:00:00Z" },
      ]),
    );

    expect(generateInsights()).toEqual([]);
  });

  it("рахує звички за довжиною місяця й відокремлює архів від активної історії", () => {
    readString.mockReturnValue("{broken");
    seedCompletions();

    expect(generateInsights()).toEqual([
      {
        id: "best_habit_month",
        title: "Найпослідовніший місяць за звичками",
        stat: "50%",
        detail: "Лютий 2026",
      },
    ]);
  });

  it("очікує завантаження SQLite та активну звичку", () => {
    expect(generateInsights()).toEqual([]);

    seedCompletions(true);
    expect(generateInsights()).toEqual([]);
  });

  it.each([
    {
      history: "27 відміток",
      completions: [...days("2026-01", 13), ...days("2026-02", 14)],
    },
    { history: "один місяць", completions: days("2026-01", 28) },
  ])("очікує 28 відміток і два місяці: $history", ({ completions }) => {
    __setRoutineSqliteStateCacheForTests({
      habits: [{ id: "active", name: "Читати" }],
    });
    __setRoutineSqliteCompletionsCacheForTests({
      completions: { active: completions },
    });

    expect(generateInsights()).toEqual([]);
  });

  it("вимагає щонайменше чотири різні тижні навіть за 28 відміток", () => {
    const habits = ["read", "walk", "water", "sleep"].map((id) => ({
      id,
      name: id,
    }));
    const week = [...days("2026-01", 6, 26), "2026-02-01"];
    __setRoutineSqliteStateCacheForTests({ habits });
    __setRoutineSqliteCompletionsCacheForTests({
      completions: Object.fromEntries(habits.map(({ id }) => [id, week])),
    });

    expect(generateInsights()).toEqual([]);
  });

  it("рахує понеділки за днем відмітки, коли 28 відміток охоплюють лише три тижні", () => {
    const habits = ["read", "walk", "water", "sleep"].map((id) => ({
      id,
      name: id,
    }));
    const threeWeeks = [
      ...days("2026-01", 2, 19),
      ...days("2026-01", 2, 26),
      ...days("2026-02", 3, 2),
    ];
    __setRoutineSqliteStateCacheForTests({ habits });
    __setRoutineSqliteCompletionsCacheForTests({
      completions: Object.fromEntries(habits.map(({ id }) => [id, threeWeeks])),
    });

    expect(generateInsights()).toEqual([]);

    __setRoutineSqliteCompletionsCacheForTests({
      completions: Object.fromEntries(
        habits.map(({ id }) => [id, [...threeWeeks, "2026-02-09"]]),
      ),
    });

    expect(generateInsights()).toEqual([
      expect.objectContaining({
        id: "best_habit_month",
        stat: "14%",
        detail: "Лютий 2026",
      }),
    ]);
  });

  it("ховає висновок, коли найкращий місяць має менш як 10% виконання", () => {
    const habits = Array.from({ length: 6 }, (_, index) => ({
      id: `habit-${index}`,
      name: `Звичка ${index + 1}`,
    }));
    __setRoutineSqliteStateCacheForTests({ habits });
    __setRoutineSqliteCompletionsCacheForTests({
      completions: {
        "habit-0": [...days("2026-01", 14), ...days("2026-02", 14)],
      },
    });

    expect(generateInsights()).toEqual([]);
  });
});
