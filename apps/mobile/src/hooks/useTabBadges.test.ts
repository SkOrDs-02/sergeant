import { act, renderHook } from "@testing-library/react-native";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import {
  clearNutritionSqliteCache,
  refreshNutritionSqliteState,
} from "@/modules/nutrition/lib/sqliteReader";
import { notifyNutritionSqliteCacheRefresh } from "@/modules/nutrition/lib/sqliteReadGate";
import {
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
  refreshSqliteCompletions,
  refreshSqliteRoutineState,
  setCachedSqliteCompletions,
} from "@/modules/routine/lib/sqliteReader";
import { notifyRoutineSqliteCacheRefresh } from "@/modules/routine/lib/sqliteReadGate";

import {
  getBudgetMonthKey,
  getTodayKey,
  getWeekStart,
  useTabBadges,
} from "./useTabBadges";

// Jest у mobile запускається з `TZ=Europe/Kyiv` (package.json → "test"), тож
// «пристрій» тут = Київ, а UTC-зріз дає інший день у вікні 00:00–03:00.

describe("useTabBadges — день-ключі за ADR-0078", () => {
  it("getTodayKey: 01:30 за пристроєм — це сьогодні, а не вчора по UTC", () => {
    const at = new Date("2026-09-15T22:30:00Z"); // 16.09 01:30 Europe/Kyiv
    expect(getTodayKey(at)).toBe("2026-09-16");
    // Старий вираз — саме та помилка, від якої стоїть цей тест.
    expect(at.toISOString().slice(0, 10)).toBe("2026-09-15");
  });

  it("getWeekStart: понеділок за пристроєм, неділя ще належить до поточного тижня", () => {
    expect(getWeekStart(new Date("2026-09-15T22:30:00Z"))).toBe("2026-09-14");
    // Нд 20.09 01:30 Києва — по UTC ще сб 19.09, і старий код зсував тиждень.
    expect(getWeekStart(new Date("2026-09-19T22:30:00Z"))).toBe("2026-09-14");
  });

  it("getBudgetMonthKey: фінансовий період — за Києвом", () => {
    expect(getBudgetMonthKey(new Date("2026-09-30T22:30:00Z"))).toBe("2026-10");
  });
});

describe("бейдж Рутини зі сховища SQLite", () => {
  function habitRow(id: string, patch: Record<string, unknown> = {}) {
    return {
      id,
      name: id,
      emoji: "",
      tag_ids_json: "[]",
      reminder_times_json: "[]",
      weekdays_json: "[]",
      archived: 0,
      paused: 0,
      recurrence: "daily",
      start_date: "2026-09-01",
      created_at: "2026-09-01T00:00:00Z",
      ...patch,
    };
  }

  function makeClient(
    habits: unknown[],
    completed: string[],
  ): SqliteMigrationClient {
    return {
      all: jest.fn((sql: string) => {
        if (sql.includes("FROM routine_habits")) return habits;
        if (sql.includes("FROM routine_entries")) {
          return completed.map((id) => ({ id }));
        }
        return [];
      }) as SqliteMigrationClient["all"],
      exec: jest.fn(),
      run: jest.fn(),
    };
  }

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-09-15T22:30:00Z"));
    clearSqliteCompletionsCache();
    clearSqliteRoutineStateCache();
  });

  afterEach(() => {
    clearSqliteCompletionsCache();
    clearSqliteRoutineStateCache();
    jest.useRealTimers();
  });

  it("рахує сьогоднішні звички свого акаунта і прибирає бейдж після відмітки", async () => {
    const client = makeClient(
      [
        habitRow("open"),
        habitRow("done"),
        habitRow("paused", { paused: 1 }),
        habitRow("archived", { archived: 1 }),
        habitRow("tomorrow", { recurrence: "once", start_date: "2026-09-17" }),
      ],
      ["done:2026-09-16"],
    );
    const { result, rerender } = renderHook(
      ({ userId }: { userId: string | null }) => useTabBadges(userId),
      { initialProps: { userId: "u1" } },
    );
    expect(result.current.routine).toBeUndefined();

    await act(async () => {
      await refreshSqliteRoutineState(client, "u1");
      await refreshSqliteCompletions(client, "u2");
      notifyRoutineSqliteCacheRefresh();
    });
    expect(result.current.routine).toBeUndefined();

    await act(async () => {
      await refreshSqliteCompletions(client, "u1");
      notifyRoutineSqliteCacheRefresh();
    });
    expect(result.current.routine).toBe("1");

    rerender({ userId: null });
    expect(result.current.routine).toBeUndefined();
    rerender({ userId: "u2" });
    expect(result.current.routine).toBeUndefined();
    rerender({ userId: "u1" });
    act(() => {
      setCachedSqliteCompletions({
        done: ["2026-09-16"],
        open: ["2026-09-16"],
      });
      notifyRoutineSqliteCacheRefresh();
    });
    expect(result.current.routine).toBeUndefined();
  });

  it("обмежує індикатор, коли сьогодні заплановано понад 99 звичок", async () => {
    const client = makeClient(
      Array.from({ length: 100 }, (_, index) => habitRow(`habit-${index}`)),
      [],
    );
    await refreshSqliteRoutineState(client, "u1");
    await refreshSqliteCompletions(client, "u1");
    const { result } = renderHook(() => useTabBadges("u1"));

    expect(result.current.routine).toBe("99+");
  });

  it("оновлює бейдж при переході на наступну добу пристрою", async () => {
    const client = makeClient(
      [habitRow("tomorrow", { recurrence: "once", start_date: "2026-09-17" })],
      [],
    );
    await refreshSqliteRoutineState(client, "u1");
    await refreshSqliteCompletions(client, "u1");
    const { result } = renderHook(() => useTabBadges("u1"));
    expect(result.current.routine).toBeUndefined();

    act(() => {
      jest.setSystemTime(new Date("2026-09-16T21:00:00Z"));
      jest.advanceTimersByTime(30_000);
    });
    expect(result.current.routine).toBe("1");
  });
});

describe("бейдж Харчування зі сховища SQLite", () => {
  function mealRow(
    id: string,
    mealType: string,
    date = "2026-09-16",
    kcal = 180,
  ) {
    return {
      id,
      meal_type: mealType,
      eaten_at: `${date}T12:00:00`,
      kcal,
    };
  }

  async function refreshMeals(userId: string, rows: unknown[]) {
    const client: SqliteMigrationClient = {
      all: jest.fn((sql: string) =>
        sql.includes("FROM nutrition_meals") ? rows : [],
      ) as SqliteMigrationClient["all"],
      exec: jest.fn(),
      run: jest.fn(),
    };
    await act(async () => {
      await refreshNutritionSqliteState(client, userId);
      notifyNutritionSqliteCacheRefresh();
    });
  }

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-09-15T22:30:00Z"));
    clearNutritionSqliteCache();
  });

  afterEach(() => {
    clearNutritionSqliteCache();
    jest.useRealTimers();
  });

  it("показує пропущені типи прийомів лише для прогрітого акаунта", async () => {
    const { result, rerender } = renderHook(
      ({ userId }: { userId: string | null }) => useTabBadges(userId),
      { initialProps: { userId: "u1" } },
    );
    expect(result.current.nutrition).toBeUndefined();
    await refreshMeals("u1", [
      mealRow("breakfast-oats", "breakfast"),
      mealRow("breakfast-milk", "breakfast"),
      mealRow("yesterday-lunch", "lunch", "2026-09-15"),
      mealRow("empty-dinner", "dinner", "2026-09-16", 0),
    ]);
    expect(result.current.nutrition).toBe("2");

    rerender({ userId: null });
    expect(result.current.nutrition).toBeUndefined();
    rerender({ userId: "u2" });
    expect(result.current.nutrition).toBeUndefined();
    await refreshMeals("u2", []);
    expect(result.current.nutrition).toBe("3");
  });

  it("прибирає бейдж після трьох типів прийомів і оновлює його опівночі", async () => {
    const { result } = renderHook(() => useTabBadges("u1"));
    await refreshMeals("u1", [
      mealRow("breakfast", "breakfast"),
      mealRow("lunch", "lunch"),
    ]);
    expect(result.current.nutrition).toBe("1");
    await refreshMeals("u1", [
      mealRow("breakfast", "breakfast"),
      mealRow("lunch", "lunch"),
      mealRow("dinner", "dinner"),
    ]);
    expect(result.current.nutrition).toBeUndefined();
    act(() => {
      jest.setSystemTime(new Date("2026-09-16T21:00:00Z"));
      jest.advanceTimersByTime(30_000);
    });
    expect(result.current.nutrition).toBe("3");
  });
});
