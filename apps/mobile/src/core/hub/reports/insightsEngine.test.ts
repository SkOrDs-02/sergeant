// Status: Active. SQLite report insight and refresh regressions.
import { act, renderHook } from "@testing-library/react-native";

import { notifyFizrukSqliteCacheRefresh } from "@/modules/fizruk/lib/sqliteReadGate";
import { getCachedFizrukSqliteState } from "@/modules/fizruk/lib/sqliteReader";
import { notifyRoutineSqliteCacheRefresh } from "@/modules/routine/lib/sqliteReadGate";
import {
  getCachedSqliteCompletions,
  getCachedSqliteRoutineState,
} from "@/modules/routine/lib/sqliteReader";
import { useReportInsights } from "./insightsEngine";
import {
  localDateKey,
  type ReportWorkout,
  type RoutineState,
} from "./hubReports.aggregation";

jest.mock("@/modules/fizruk/lib/sqliteReader", () => ({
  getCachedFizrukSqliteState: jest.fn(),
}));
jest.mock("@/modules/routine/lib/sqliteReader", () => ({
  getCachedSqliteRoutineState: jest.fn(),
  getCachedSqliteCompletions: jest.fn(),
}));

function seedWorkouts(workouts: ReportWorkout[]) {
  jest
    .mocked(getCachedFizrukSqliteState)
    .mockReturnValue({ workouts } as ReturnType<
      typeof getCachedFizrukSqliteState
    >);
}

type FixtureHabit = Pick<RoutineState["habits"][number], "id" | "archived">;

function seedHabits(
  state: Omit<RoutineState, "habits"> & { habits: FixtureHabit[] },
) {
  jest.mocked(getCachedSqliteRoutineState).mockReturnValue({
    habits: state.habits.map((habit) => ({ name: habit.id, ...habit })),
    skips: state.skips ?? {},
  } as ReturnType<typeof getCachedSqliteRoutineState>);
  jest
    .mocked(getCachedSqliteCompletions)
    .mockReturnValue({ completions: state.completions } as ReturnType<
      typeof getCachedSqliteCompletions
    >);
}

const mondays = Array.from({ length: 20 }, (_, index) => ({
  startedAt: new Date(2026, 6, 6 + index * 7, 9).toISOString(),
  endedAt: new Date(2026, 6, 6 + index * 7, 10).toISOString(),
}));
const june = Array.from({ length: 30 }, (_, index) =>
  localDateKey(new Date(2026, 5, index + 1)),
);

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 6, 20, 12) });
  seedWorkouts([]);
  seedHabits({ habits: [], completions: {} });
});

afterEach(() => jest.useRealTimers());

it("recalculates on Fizruk and Routine cache refreshes, then clears after logout", () => {
  const { result } = renderHook(useReportInsights);
  expect(result.current).toEqual([]);

  act(() => {
    seedWorkouts([
      ...mondays,
      { startedAt: "bad-date", endedAt: "2026-07-20T09:00:00Z" },
      { startedAt: "2026-07-21T09:00:00Z", endedAt: null },
    ]);
    notifyFizrukSqliteCacheRefresh();
  });
  expect(result.current).toEqual([
    expect.objectContaining({
      id: "best_workout_day",
      stat: "Понеділок",
      detail: "20 з 20 тренувань",
    }),
  ]);

  act(() => {
    seedHabits({
      habits: [{ id: "walk" }, { id: "rest", archived: true }],
      completions: {
        walk: ["2026-05-31", "2026-06-31", ...june],
        rest: [...june, "2026-07-01"],
      },
    });
    notifyRoutineSqliteCacheRefresh();
  });
  expect(result.current).toHaveLength(2);
  expect(result.current[1]).toMatchObject({
    id: "best_habit_month",
    stat: "100%",
    detail: "Червень 2026",
  });

  act(() => {
    seedWorkouts([]);
    seedHabits({ habits: [], completions: {} });
    notifyFizrukSqliteCacheRefresh();
    notifyRoutineSqliteCacheRefresh();
  });
  expect(result.current).toEqual([]);
});

it("requires 20 valid finished workouts", () => {
  seedWorkouts([
    ...mondays.slice(1),
    { startedAt: "", endedAt: mondays[0]!.endedAt },
  ]);
  expect(renderHook(useReportInsights).result.current).toEqual([]);
});

it("keeps a Monday completion in its device-local ISO week", () => {
  const habits = Array.from({ length: 8 }, (_, index) => ({
    id: `habit-${index}`,
  }));
  const days = ["2026-05-31", "2026-06-02", "2026-06-09", "2026-06-15"];
  seedHabits({
    habits,
    completions: Object.fromEntries(habits.map(({ id }) => [id, days])),
  });

  expect(renderHook(useReportInsights).result.current).toEqual([
    expect.objectContaining({
      id: "best_habit_month",
      stat: "10%",
      detail: "Червень 2026",
    }),
  ]);
});

it("uses elapsed scheduled days and neutral skips for the current month", () => {
  jest.setSystemTime(new Date(2026, 6, 10, 12));
  const july = Array.from({ length: 11 }, (_, index) =>
    localDateKey(new Date(2026, 6, index + 1)),
  );
  seedHabits({
    habits: [{ id: "walk" }],
    completions: {
      walk: [
        ...june.slice(0, 27),
        ...july.filter((day) => day !== "2026-07-02"),
      ],
    },
    skips: {
      walk: { "2026-07-02": { reason: "travel", at: "2026-07-02T09:00:00Z" } },
    },
  });
  expect(renderHook(useReportInsights).result.current).toEqual([
    expect.objectContaining({
      id: "best_habit_month",
      stat: "100%",
      detail: "Липень 2026",
    }),
  ]);
});

it.each([
  [
    "too few completions",
    [{ id: "walk" }],
    ["2026-05-31", ...june.slice(0, 26)],
  ],
  ["only one month", [{ id: "walk" }], june],
  [
    "only three ISO weeks",
    [{ id: "walk" }, { id: "read" }],
    ["2026-05-31", ...june.slice(0, 13)],
  ],
  [
    "below the completion percentage",
    Array.from({ length: 11 }, (_, i) => ({
      id: i === 0 ? "walk" : `empty-${i}`,
    })),
    ["2026-05-31", ...june],
  ],
] satisfies Array<[string, FixtureHabit[], string[]]>)(
  "omits the habit insight for %s",
  (_reason, habits, days) => {
    seedHabits({ habits, completions: { walk: days, read: days } });
    expect(renderHook(useReportInsights).result.current).toEqual([]);
  },
);
