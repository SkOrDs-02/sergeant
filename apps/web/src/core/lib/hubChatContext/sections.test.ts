// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  appendWorkoutLines,
  appendRoutineLines,
  appendNutritionLines,
  appendAiSignalLines,
} from "./sections";
import {
  __setRoutineSqliteStateCacheForTests,
  __setRoutineSqliteCompletionsCacheForTests,
  clearSqliteRoutineStateCache,
  clearSqliteCompletionsCache,
} from "../../../modules/routine/lib/sqliteReader";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
} from "../../../modules/nutrition/lib/sqliteReader";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../../../modules/fizruk/lib/sqliteReader";
import { CATEGORY_META, writeMemoryEntries } from "../../profile/memoryBank";
import {
  GOAL_MEMORY_CATEGORY,
  HEALTH_MEMORY_CATEGORIES,
  HEALTH_MEMORY_CATEGORY_LABELS,
  isHealthProfileLabel,
} from "@sergeant/shared";
import { dateKeyFromDate } from "@sergeant/routine-domain";
import { normalizeNutritionPrefs } from "@sergeant/nutrition-domain";

const NOW = new Date("2026-06-15T12:00:00Z");

beforeEach(() => {
  localStorage.clear();
  clearSqliteRoutineStateCache();
  clearSqliteCompletionsCache();
  clearNutritionSqliteCache();
  clearFizrukSqliteCache();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("appendWorkoutLines", () => {
  it("emits nothing when the warm cache has no workouts", () => {
    __setFizrukSqliteCacheForTests({ workouts: [] });
    const lines: string[] = [];
    appendWorkoutLines(lines);
    expect(lines).toEqual([]);
  });

  it("холодний кеш: маркер недоступності замість тиші", () => {
    const lines: string[] = [];
    appendWorkoutLines(lines);
    expect(lines).toEqual(["[Тренування] дані тимчасово недоступні"]);
  });

  // Тренування живуть лише в SQLite warm cache; tombstoned LS-ключ
  // `fizruk_workouts_v1` порожній, і секція з нього завжди мовчала.
  it("emits workout summary lines from the SQLite cache", () => {
    const now = Date.now();
    __setFizrukSqliteCacheForTests({
      workouts: [
        {
          id: "w1",
          startedAt: new Date(now - 2 * 86400000).toISOString(),
          endedAt: new Date(now - 2 * 86400000 + 3600000).toISOString(),
          items: [{ nameUk: "Присід" }, { nameUk: "Жим" }],
        },
      ] as never,
    });
    const lines: string[] = [];
    appendWorkoutLines(lines);
    const out = lines.join("\n");
    expect(out).toContain("[Тренування] завершених всього: 1");
    expect(out).toContain("[Фізрук тиждень]");
    expect(out).toContain("[Фізрук загалом]");
    expect(out).toContain("[Фізрук активне тренування]");
    expect(out).toContain("[Останнє тренування вправи] Присід, Жим");
  });

  it("reports an active workout when ACTIVE_WORKOUT_KEY is set", () => {
    const now = Date.now();
    __setFizrukSqliteCacheForTests({
      workouts: [
        {
          id: "active1",
          startedAt: new Date(now - 3600000).toISOString(),
          endedAt: null,
          items: [{ nameUk: "Тяга" }],
        },
      ] as never,
    });
    localStorage.setItem("fizruk_active_workout_id_v1", "active1");
    const lines: string[] = [];
    appendWorkoutLines(lines);
    const activeLine = lines.find((l) => l.startsWith("[Фізрук активне"));
    expect(activeLine).toContain("поточній сесії");
  });

  it("вибирає останнє датоване тренування, коли перед ним у кеші є пошкоджена дата", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    __setFizrukSqliteCacheForTests({
      workouts: [
        {
          id: "invalid",
          startedAt: "невідома дата",
          endedAt: null,
          items: [{ nameUk: "Старий запис" }],
        },
        {
          id: "dated",
          startedAt: "2026-06-14T12:00:00Z",
          endedAt: "2026-06-14T13:00:00Z",
          items: [{ nameUk: "Присід" }],
        },
      ] as never,
    });
    const lines: string[] = [];
    appendWorkoutLines(lines);
    expect(lines).toContain("[Останнє тренування вправи] Присід");
    expect(lines[0]).toContain("за останні 7 днів сесій: 1");
  });

  it("позначає відсутню дату та зберігає відомий підсумок завершених сесій", () => {
    __setFizrukSqliteCacheForTests({
      workouts: [
        {
          id: "invalid",
          startedAt: "невідома дата",
          endedAt: null,
          items: [{ nameUk: "Недатований запис" }],
        },
        {
          id: "completed",
          endedAt: "2026-06-14T13:00:00Z",
          items: [],
        },
      ] as never,
    });
    const lines: string[] = [];
    appendWorkoutLines(lines);
    expect(lines[0]).toContain("завершених всього: 1");
    expect(lines[0]).toMatch(/остання дата: —$/);
    expect(lines.join("\n")).not.toContain("Недатований запис");
  });

  it("не видає завершене тренування за активне після відновлення кешу", () => {
    __setFizrukSqliteCacheForTests({
      workouts: [
        {
          id: "closed",
          startedAt: "2026-06-14T12:00:00Z",
          endedAt: "2026-06-14T13:00:00Z",
          items: [{ name: "Жим" }, { exercise: "Тяга" }, {}],
        },
      ] as never,
    });
    localStorage.setItem("fizruk_active_workout_id_v1", "closed");
    const lines: string[] = [];
    appendWorkoutLines(lines);
    expect(lines).toContain("[Фізрук активне тренування] немає");
    expect(lines).toContain("[Останнє тренування вправи] Жим, Тяга, —");
  });
});

describe("appendRoutineLines", () => {
  it("emits nothing when no habits", () => {
    const lines: string[] = [];
    appendRoutineLines(lines, NOW);
    expect(lines).toEqual([]);
  });

  it("emits routine summary when habits + completions exist", () => {
    const todayKey = dateKeyFromDate(NOW);
    __setRoutineSqliteStateCacheForTests({
      habits: [
        { id: "h1", name: "Біг", emoji: "🏃", archived: false },
        { id: "h2", name: "Вода", emoji: "💧", archived: false },
      ] as never,
    });
    __setRoutineSqliteCompletionsCacheForTests({
      completions: { h1: [todayKey], h2: [] },
    });
    const lines: string[] = [];
    appendRoutineLines(lines, NOW);
    const out = lines.join("\n");
    expect(out).toContain("[Рутина]");
    expect(out).toContain("[Рутина сьогодні]");
    expect(out).toContain("[Рутина тиждень]");
  });

  /**
   * ADR-0078: межа особистої доби — за пристроєм, не за Києвом.
   *
   * Момент навмисно взятий такий, де київська й UTC-дати РОЗХОДЯТЬСЯ:
   * 21:30 UTC — це вже 00:30 наступного дня в Києві. Відмітка лежить під
   * локальним ключем пристрою (так її пише Рутина), тож київський розрахунок
   * шукав би її під завтрашньою датою й показав «виконано 0».
   *
   * Межа тесту, чесно: на машині з київською таймзоною локальна й київська
   * дати збігаються, і регресію він не зловить. Ловить її CI (UTC).
   */
  it("бере день-ключ пристрою, а не київський, на межі доби", () => {
    const lateUtc = new Date("2026-06-15T21:30:00Z");
    const deviceKey = dateKeyFromDate(lateUtc);
    __setRoutineSqliteStateCacheForTests({
      habits: [
        { id: "h1", name: "Біг", emoji: "🏃", archived: false },
      ] as never,
    });
    __setRoutineSqliteCompletionsCacheForTests({
      completions: { h1: [deviceKey] },
    });
    const lines: string[] = [];
    appendRoutineLines(lines, lateUtc);
    const out = lines.join("\n");
    expect(out).toContain("виконано сьогодні: 1 з 1");
    expect(out).toContain("Біг (id:h1): виконано");
  });
});

describe("appendRoutineLines — гнучка звичка (рішення 2026-11-29)", () => {
  it("лічильник «N з M» лише по негнучких; з самими гнучкими — лише відсоток", () => {
    const saturday = new Date(2026, 5, 20, 12);
    __setRoutineSqliteStateCacheForTests({
      habits: [
        {
          id: "f1",
          name: "Біг",
          recurrence: "flexible",
          startDate: "2026-06-01",
          weeklyTargetHistory: [{ from: "2026-06-01", target: 3 }],
        },
      ] as never,
    });
    __setRoutineSqliteCompletionsCacheForTests({ completions: { f1: [] } });
    const only: string[] = [];
    appendRoutineLines(only, saturday);
    const line = only.find((l) => l.startsWith("[Рутина тиждень]")) ?? "";
    expect(line).toMatch(/\d+% виконання$/);
    expect(line).not.toMatch(/\d+ з \d+/);

    __setRoutineSqliteStateCacheForTests({
      habits: [
        {
          id: "f1",
          name: "Біг",
          recurrence: "flexible",
          startDate: "2026-06-01",
          weeklyTargetHistory: [{ from: "2026-06-01", target: 3 }],
        },
        {
          id: "d1",
          name: "Вода",
          recurrence: "daily",
          startDate: "2026-06-01",
        },
      ] as never,
    });
    __setRoutineSqliteCompletionsCacheForTests({ completions: { d1: [] } });
    const mixed: string[] = [];
    appendRoutineLines(mixed, saturday);
    const mline = mixed.find((l) => l.startsWith("[Рутина тиждень]")) ?? "";
    expect(mline).toContain("0 з 6, без звичок «N разів на тиждень»");
  });
});

// Числа AI-контексту мусять збігатися з модулем: розклад, разові події й
// паузи виходять зі знаменника, а не рахуються «невиконаними».
describe("appendRoutineLines — розклад звичок", () => {
  it("субота: будні, разова минулого місяця й пауза не входять у «N з M»", () => {
    const saturday = new Date(2026, 5, 20, 12);
    const today = dateKeyFromDate(saturday);
    __setRoutineSqliteStateCacheForTests({
      habits: [
        { id: "h1", name: "Біг", recurrence: "daily", startDate: "2026-06-01" },
        {
          id: "h2",
          name: "Звіт",
          recurrence: "weekdays",
          startDate: "2026-06-01",
        },
        {
          id: "h3",
          name: "Лікар",
          recurrence: "once",
          startDate: "2026-05-10",
        },
        {
          id: "h4",
          name: "Вода",
          recurrence: "daily",
          startDate: "2026-06-01",
          paused: true,
        },
      ] as never,
    });
    __setRoutineSqliteCompletionsCacheForTests({
      completions: { h1: [today] },
    });
    const lines: string[] = [];
    appendRoutineLines(lines, saturday);
    const out = lines.join("\n");
    expect(out).toContain("виконано сьогодні: 1 з 1");
    expect(out).toContain("[Рутина сьогодні] Біг (id:h1): виконано");
    expect(out).not.toContain("Звіт (id:h2)");
    // Пн–Сб: щоденна 6 + будні 5 + пауза від сьогодні лишає Пн–Пт 5.
    expect(out).toContain("[Рутина тиждень] 6% виконання (1 з 16)");
    expect(out).toContain(
      "[Рутина серія] найкраща поточна серія звички: 1 дн.",
    );
  });
});

describe("appendNutritionLines", () => {
  it("emits nothing when no nutrition data", () => {
    const lines: string[] = [];
    appendNutritionLines(lines, NOW);
    expect(lines).toEqual([]);
  });

  it("emits nutrition summary for today's meals + targets + weekly avg", () => {
    const todayKey = dateKeyFromDate(NOW);
    __setNutritionSqliteCacheForTests({
      log: {
        [todayKey]: {
          meals: [
            {
              name: "Омлет",
              macros: { kcal: 400, protein_g: 30, fat_g: 20, carbs_g: 10 },
            },
          ],
        },
      } as never,
      prefs: normalizeNutritionPrefs({
        dailyTargetKcal: 2000,
        dailyTargetProtein_g: 150,
      }),
      goalPeriods: [
        {
          id: "goal",
          effectiveFrom: "2026-06-01",
          kcal: 2000,
          proteinG: 150,
          fatG: null,
          carbsG: null,
          waterMl: null,
          origin: "manual",
          createdAt: "2026-06-01T00:00:00.000Z",
          deletedAt: null,
        },
      ],
    });
    const lines: string[] = [];
    appendNutritionLines(lines, NOW);
    const out = lines.join("\n");
    expect(out).toContain("[Харчування сьогодні]");
    expect(out).toContain("[Харчування прийоми]");
    expect(lines).toContain(
      "[Харчування ціль] 2000 ккал/день, білок: 150г/день",
    );
    expect(out).toContain("[Харчування поденні цілі]");
    expect(out).toContain(`${todayKey}: 2000`);
  });

  it("розділяє тижневу середню, поточну ціль і дні без історичної цілі", () => {
    const now = new Date(2026, 5, 15, 12);
    __setNutritionSqliteCacheForTests({
      log: {
        "2026-06-08": { meals: [{ macros: { kcal: 1200 } }] },
        "2026-06-09": { meals: [] },
        "2026-06-12": { meals: [{ macros: { kcal: 300 } }] },
        "2026-06-15": { meals: [{ id: "partial", macros: { kcal: 400 } }] },
      } as never,
      prefs: normalizeNutritionPrefs({ dailyTargetKcal: 1900 }),
      goalPeriods: [
        {
          id: "protein-only",
          effectiveFrom: "2026-06-10",
          kcal: null,
          proteinG: 100,
          fatG: null,
          carbsG: null,
          waterMl: null,
          origin: "manual",
          createdAt: "2026-06-10T00:00:00.000Z",
          deletedAt: null,
        },
        {
          id: "new-goal",
          effectiveFrom: "2026-06-13",
          kcal: 1900,
          proteinG: null,
          fatG: null,
          carbsG: null,
          waterMl: null,
          origin: "manual",
          createdAt: "2026-06-13T00:00:00.000Z",
          deletedAt: null,
        },
      ],
    });
    const lines: string[] = [];
    appendNutritionLines(lines, now);
    expect(lines).toContain("[Харчування прийоми] ? (400 ккал, id:partial)");
    expect(lines).toContain(
      "[Харчування тиждень] середньо 350 ккал/день (за 2 днів)",
    );
    expect(lines).toContain("[Харчування ціль] 1900 ккал/день");
    const history = lines.find((line) =>
      line.startsWith("[Харчування поденні цілі]"),
    );
    expect(history).toContain("2026-06-12: ціль невідома");
    expect(history).toContain("2026-06-13: 1900");
    expect(history).not.toContain("2026-06-08");
  });

  it("порожній день показує нуль прийомів без переліку й тижневого середнього", () => {
    __setNutritionSqliteCacheForTests({
      log: { [dateKeyFromDate(NOW)]: { meals: [] } },
    });
    const lines: string[] = [];
    appendNutritionLines(lines, NOW);
    expect(lines).toEqual([
      "[Харчування сьогодні] 0 ккал | білок: 0г | жири: 0г | вуглеводи: 0г | прийомів: 0",
    ]);
  });

  it("рахує всі прийоми дня, а до переліку передає перші шість", () => {
    const meals = Array.from({ length: 7 }, (_, i) => ({
      id: `m${i + 1}`,
      name: `Запис ${i + 1}`,
      macros: { kcal: 25 },
    }));
    __setNutritionSqliteCacheForTests({
      log: { [dateKeyFromDate(NOW)]: { meals } } as never,
    });
    const lines: string[] = [];
    appendNutritionLines(lines, NOW);
    expect(lines).toContain(
      "[Харчування сьогодні] 175 ккал | білок: 0г | жири: 0г | вуглеводи: 0г | прийомів: 7",
    );
    const mealList = lines.find((line) =>
      line.startsWith("[Харчування прийоми]"),
    );
    expect(mealList).toContain("Запис 6 (25 ккал, id:m6)");
    expect(mealList).not.toContain("Запис 7");
  });

  it("показує надбавку білка до заданої цілі після тренувальної сесії", () => {
    const now = new Date(2026, 5, 15, 12);
    __setFizrukSqliteCacheForTests({
      workouts: [
        {
          id: "w1",
          startedAt: new Date(2026, 5, 15, 9).toISOString(),
          endedAt: new Date(2026, 5, 15, 10).toISOString(),
          items: [],
        },
      ] as never,
    });
    __setNutritionSqliteCacheForTests({
      prefs: normalizeNutritionPrefs({
        dailyTargetProtein_g: 100,
        trainingDayProteinEnabled: true,
      }),
    });
    const lines: string[] = [];
    appendNutritionLines(lines, now);
    expect(lines).toEqual([
      "[Харчування ціль] білок: 120г/день (сьогодні, з них 20г за тренувальний день)",
    ]);
  });
});

describe("appendAiSignalLines", () => {
  it("emits profile section when memory entries exist", () => {
    writeMemoryEntries([
      { id: "m1", fact: "Любить каву", category: "preferences", createdAt: 1 },
    ] as never);
    const lines: string[] = [];
    appendAiSignalLines(lines);
    const out = lines.join("\n");
    expect(out).toContain("[Профіль користувача]");
    expect(out).toContain("Любить каву");
  });

  it("does not throw with empty data", () => {
    const lines: string[] = [];
    expect(() => appendAiSignalLines(lines)).not.toThrow();
  });

  // priv-06: сервер зрізає health-рядки за міткою з @sergeant/shared; мітка,
  // яку пише клієнт, мусить із нею збігатись.
  it("мітки health-категорій у CATEGORY_META збігаються з переліком у shared", () => {
    for (const cat of HEALTH_MEMORY_CATEGORIES) {
      expect(CATEGORY_META[cat]?.label).toBe(
        HEALTH_MEMORY_CATEGORY_LABELS[cat],
      );
    }
  });

  it.each(HEALTH_MEMORY_CATEGORIES.map((c) => [c]))(
    "категорія %s пишеться рядком із міткою, яку сервер визнає health",
    (category) => {
      writeMemoryEntries([
        { id: "m1", fact: "СЕКРЕТНИЙ-ФАКТ", category, createdAt: 1 },
      ] as never);
      const lines: string[] = [];
      appendAiSignalLines(lines);
      const line = lines.find((l) => l.includes("СЕКРЕТНИЙ-ФАКТ"));
      expect(line).toBeDefined();
      const label = line!.trim().split(":")[0]!;
      expect(isHealthProfileLabel(label)).toBe(true);
    },
  );

  it("ціль про вагу йде окремим рядком із health-міткою, ціль без ваги лишається «Цілі»", () => {
    writeMemoryEntries([
      {
        id: "g1",
        fact: "схуднути до 70 кг",
        category: GOAL_MEMORY_CATEGORY,
        createdAt: 1,
      },
      {
        id: "g2",
        fact: "накопичити на відпустку",
        category: GOAL_MEMORY_CATEGORY,
        createdAt: 2,
      },
    ] as never);
    const lines: string[] = [];
    appendAiSignalLines(lines);
    const weight = lines.find((l) => l.includes("70 кг"))!;
    const plain = lines.find((l) => l.includes("відпустку"))!;
    expect(isHealthProfileLabel(weight.trim().split(":")[0]!)).toBe(true);
    expect(weight).not.toContain("відпустку");
    expect(plain.trim().startsWith("Цілі:")).toBe(true);
    expect(isHealthProfileLabel(plain.trim().split(":")[0]!)).toBe(false);
  });
});
