import { act, renderHook } from "@testing-library/react-native";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import type { Workout } from "@sergeant/fizruk-domain/domain/types";
import type { Meal } from "@sergeant/nutrition-domain";
import {
  clearFinykMonoMirrorCache,
  refreshFinykMonoMirrorState,
} from "@/modules/finyk/lib/monoMirrorReader";
import { notifyFinykMonoMirrorRefresh } from "@/modules/finyk/lib/monoMirrorGate";
import { notifyFinykSqliteCacheRefresh } from "@/modules/finyk/lib/sqliteReadGate";
import {
  clearFinykSqliteCache,
  refreshFinykSqliteState,
} from "@/modules/finyk/lib/sqliteReader";
import { notifyFizrukSqliteCacheRefresh } from "@/modules/fizruk/lib/sqliteReadGate";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "@/modules/fizruk/lib/sqliteReader";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
} from "@/modules/nutrition/lib/sqliteReader";
import { notifyNutritionSqliteCacheRefresh } from "@/modules/nutrition/lib/sqliteReadGate";
import {
  __setRoutineSqliteCompletionsCacheForTests,
  __setRoutineSqliteStateCacheForTests,
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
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

  it("без аргументів визначає день, тиждень і місяць за поточним часом", () => {
    jest.useFakeTimers({ now: new Date("2026-09-30T22:30:00Z") });
    try {
      expect(getTodayKey()).toBe("2026-10-01");
      expect(getWeekStart()).toBe("2026-09-28");
      expect(getBudgetMonthKey()).toBe("2026-10");
    } finally {
      jest.useRealTimers();
    }
  });
});

const today = "2026-09-16";
const yesterday = "2026-09-15";

function meal(id: string, mealType: Meal["mealType"]): Meal {
  return {
    id,
    mealType,
    name: id,
    label: "",
    time: "12:00",
    macros: { kcal: 100, protein_g: 1, fat_g: 2, carbs_g: 3 },
    source: "manual",
    macroSource: "manual",
    amount_g: 100,
    foodId: null,
  };
}

function finykDb(rowsByTable: Record<string, readonly object[]>) {
  return {
    all: jest.fn(async (sql: string) => {
      const table = /\bFROM (\w+)/.exec(sql)?.[1];
      return table ? (rowsByTable[table] ?? []) : [];
    }),
  } as unknown as SqliteMigrationClient;
}

function bankTx(id: string, amount: number, at = "2026-09-30T21:05:00Z") {
  const monoTime = Date.parse(at) / 1000;
  return {
    mono_time: monoTime,
    data_json: JSON.stringify({ id, amount, time: monoTime, mcc: 5411 }),
  };
}

function workout(
  id: string,
  startedAt: string,
  endedAt: string | null,
): Workout {
  return {
    id,
    startedAt,
    endedAt,
    groups: [],
    items: [],
    warmup: null,
    cooldown: null,
    note: "",
  };
}

describe("бейджі вкладок із кешу SQLite", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 8, 16, 12, 0, 0));
    clearSqliteRoutineStateCache();
    clearSqliteCompletionsCache();
    clearNutritionSqliteCache();
    clearFinykSqliteCache();
    clearFinykMonoMirrorCache();
    clearFizrukSqliteCache();
  });

  afterEach(() => {
    clearSqliteRoutineStateCache();
    clearSqliteCompletionsCache();
    clearNutritionSqliteCache();
    clearFinykSqliteCache();
    clearFinykMonoMirrorCache();
    clearFizrukSqliteCache();
    jest.useRealTimers();
  });

  it("позначає минулі дні поточного тижня з шаблоном і без завершеного тренування", () => {
    const { result } = renderHook(useTabBadges);
    expect(result.current.fizruk).toBeUndefined();
    const finished = workout(
      "finished",
      "2026-09-14T07:00:00Z",
      "2026-09-14T08:00:00Z",
    );
    const active = workout("active", "2026-09-15T09:00:00Z", null);
    const monthlyPlan = {
      reminderEnabled: false,
      reminderHour: 12,
      reminderMinute: 0,
      days: {
        "2026-09-13": { templateId: "tpl" },
        "2026-09-14": { templateId: "tpl" },
        "2026-09-14-invalid": { templateId: "tpl" },
        "2026-09-15": { templateId: "tpl" },
        "2026-09-16": { templateId: "tpl" },
        "2026-09-17": { templateId: "tpl" },
      },
    };
    act(() => {
      __setFizrukSqliteCacheForTests({
        monthlyPlan,
        workouts: [
          finished,
          active,
          workout("corrupt", "bad-date", "2026-09-15T10:00:00Z"),
        ],
      });
      notifyFizrukSqliteCacheRefresh();
    });
    expect(result.current.fizruk).toBe("1");

    act(() => {
      __setFizrukSqliteCacheForTests({
        monthlyPlan,
        workouts: [finished, { ...active, endedAt: "2026-09-15T10:00:00Z" }],
      });
      notifyFizrukSqliteCacheRefresh();
    });
    expect(result.current.fizruk).toBeUndefined();
    act(() => jest.advanceTimersByTime(30_000));
    expect(result.current.fizruk).toBeUndefined();
  });

  it("оновлює бейдж лімітів із банківських і ручних витрат за київською межею", async () => {
    jest.setSystemTime(new Date("2026-09-30T21:30:00Z"));
    const { result } = renderHook(useTabBadges);

    await act(async () => {
      await refreshFinykSqliteState(
        finykDb({
          finyk_budgets: [
            {
              id: "monthly-food",
              data_json: JSON.stringify({
                type: "limit",
                categoryId: "food",
                limit: 125,
              }),
            },
          ],
          finyk_manual_expenses: [
            {
              id: "manual-food",
              data_json: JSON.stringify({
                date: "2026-09-30T21:10:00Z",
                amount: 50,
                category: "food",
                description: "Готівкова покупка",
              }),
            },
          ],
          finyk_hidden_transactions: [{ transaction_id: "hidden" }],
          finyk_tx_categories: [
            { transaction_id: "refund", category_id: "refund:food" },
          ],
          finyk_prefs: [{ excluded_stat_tx_ids_json: '["refund"]' }],
        }),
        "test-user",
      );
      notifyFinykSqliteCacheRefresh();
    });
    expect(result.current.finyk).toBeUndefined();

    const sharedRows = [
      bankTx("before-kyiv-midnight", -10_000, "2026-09-30T20:59:59Z"),
      bankTx("hidden", -10_000),
      bankTx("refund", 1_000),
    ];
    for (const { amount, badge } of [
      { amount: -9_000, badge: "1" },
      { amount: -8_000, badge: undefined },
    ]) {
      await act(async () => {
        await refreshFinykMonoMirrorState(
          finykDb({
            finyk_mono_transactions: [bankTx("new", amount), ...sharedRows],
          }),
          "test-user",
        );
        notifyFinykMonoMirrorRefresh();
      });
      expect(result.current.finyk).toBe(badge);
    }
  });

  it("чекає обох кешів Рутини й одразу оновлює бейдж після відмітки", () => {
    const { result } = renderHook(useTabBadges);
    expect(result.current.routine).toBeUndefined();
    act(() => {
      __setRoutineSqliteStateCacheForTests({
        habits: [
          { id: "due", name: "Щоденна" },
          { id: "done", name: "Завершена" },
          { id: "paused", name: "На паузі", paused: true },
          { id: "archive", name: "В архіві", archived: true },
          {
            id: "sunday",
            name: "На неділю",
            recurrence: "weekly",
            weekdays: [6],
          },
        ],
      });
      notifyRoutineSqliteCacheRefresh();
    });
    expect(result.current.routine).toBeUndefined();

    act(() => {
      __setRoutineSqliteCompletionsCacheForTests({
        completions: { done: [today], due: [yesterday] },
      });
      notifyRoutineSqliteCacheRefresh();
    });
    expect(result.current.routine).toBe("1");

    act(() => {
      __setRoutineSqliteCompletionsCacheForTests({
        completions: { done: [today], due: [yesterday, today] },
      });
      notifyRoutineSqliteCacheRefresh();
    });
    expect(result.current.routine).toBeUndefined();
  });

  it("рахує відсутні основні прийоми їжі, перекуси та повтори не змінюють результат", () => {
    const { result } = renderHook(useTabBadges);
    expect(result.current.nutrition).toBeUndefined();
    const breakfast = [meal("каша", "breakfast"), meal("чай", "breakfast")];
    act(() => {
      __setNutritionSqliteCacheForTests({
        log: {
          [yesterday]: { meals: [meal("учора", "dinner")] },
          [today]: { meals: [...breakfast, meal("яблуко", "snack")] },
        },
      });
      notifyNutritionSqliteCacheRefresh();
    });
    expect(result.current.nutrition).toBe("2");

    act(() => {
      __setNutritionSqliteCacheForTests({
        log: {
          [today]: {
            meals: [...breakfast, meal("суп", "lunch"), meal("риба", "dinner")],
          },
        },
      });
      notifyNutritionSqliteCacheRefresh();
    });
    expect(result.current.nutrition).toBeUndefined();
  });

  it("після півночі рахує запис нового дня й обмежує бейдж до 99+", () => {
    jest.setSystemTime(new Date(2026, 8, 16, 23, 59, 55));
    __setRoutineSqliteStateCacheForTests({
      habits: Array.from({ length: 100 }, (_, index) => ({
        id: String(index),
        name: "Звичка на завтра",
        startDate: "2026-09-17",
      })),
    });
    __setRoutineSqliteCompletionsCacheForTests({});
    __setNutritionSqliteCacheForTests({
      log: { [today]: { meals: [meal("вечеря", "dinner")] } },
    });
    const { result } = renderHook(useTabBadges);
    expect(result.current.routine).toBeUndefined();
    expect(result.current.nutrition).toBe("2");

    act(() => jest.advanceTimersByTime(30_000));
    expect(result.current.routine).toBe("99+");
    expect(result.current.nutrition).toBe("3");
  });
});
