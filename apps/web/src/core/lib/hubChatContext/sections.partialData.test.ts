// @vitest-environment jsdom
/** Status: Active. Контекст HubChat зі станом Рутини та журналом Харчування. */
import { normalizeNutritionPrefs, type Meal } from "@sergeant/nutrition-domain";
import { afterEach, describe, expect, it } from "vitest";

import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
} from "../../../modules/nutrition/lib/sqliteReader";
import {
  __setRoutineSqliteCompletionsCacheForTests,
  __setRoutineSqliteStateCacheForTests,
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
} from "../../../modules/routine/lib/sqliteReader";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../../../modules/fizruk/lib/sqliteReader";
import {
  appendNutritionLines,
  appendRoutineLines,
  appendWorkoutLines,
} from "./sections";

const NOW = new Date(2026, 5, 15, 12);
const TODAY = "2026-06-15";

afterEach(() => {
  clearFizrukSqliteCache();
  clearNutritionSqliteCache();
  clearSqliteCompletionsCache();
  clearSqliteRoutineStateCache();
});

describe("контекст HubChat з локальних журналів", () => {
  it("розрізняє відмітку, пропуск із причиною, невиконану й архівну звички", () => {
    __setRoutineSqliteStateCacheForTests({
      habits: [
        { id: "done", name: "Вода", recurrence: "daily" },
        { id: "skip", name: "Біг", recurrence: "daily" },
        { id: "pending", name: "Читання", recurrence: "daily" },
        { id: "old", name: "Архів", recurrence: "daily", archived: true },
      ],
      skips: { skip: { [TODAY]: { reason: "sick", at: NOW.toISOString() } } },
    });
    __setRoutineSqliteCompletionsCacheForTests({
      completions: { done: [TODAY], old: [TODAY] },
    });

    const lines: string[] = [];
    appendRoutineLines(lines, NOW);

    expect(lines).toContain(
      "[Рутина] 3 активних звичок, виконано сьогодні: 1 з 2",
    );
    expect(lines).toContain(
      "[Рутина сьогодні] Вода (id:done): виконано, Біг (id:skip): пропущено з причиною, Читання (id:pending): не виконано",
    );
    expect(lines).toContain("[Рутина тиждень] 50% виконання (1 з 2)");
    expect(lines.join("\n")).not.toContain("Архів");
  });

  it("рахує рядок їжі з відсутніми макросами, але виключає його з днів із калоріями", () => {
    const unknownMacros: Meal = {
      id: "unmeasured",
      name: "",
      time: "08:00",
      mealType: "breakfast",
      label: "",
      macros: { kcal: null, protein_g: null, fat_g: null, carbs_g: null },
      source: "manual",
      macroSource: "manual",
      amount_g: null,
      foodId: null,
    };
    __setNutritionSqliteCacheForTests({
      log: {
        [TODAY]: { meals: [unknownMacros] },
        "2026-06-12": {
          meals: [
            {
              ...unknownMacros,
              id: "measured",
              name: "Суп",
              macros: { ...unknownMacros.macros, kcal: 245 },
            },
          ],
        },
      },
      prefs: normalizeNutritionPrefs({
        dailyTargetKcal: 0,
        dailyTargetProtein_g: 0,
      }),
    });

    const lines: string[] = [];
    appendNutritionLines(lines, NOW);

    expect(lines).toContain(
      "[Харчування сьогодні] 0 ккал | білок: 0г | жири: 0г | вуглеводи: 0г | прийомів: 1",
    );
    expect(lines).toContain("[Харчування прийоми] ? (0 ккал, id:unmeasured)");
    expect(lines).toContain(
      "[Харчування тиждень] середньо 245 ккал/день (за 1 днів)",
    );
    expect(lines.some((line) => line.startsWith("[Харчування ціль]"))).toBe(
      false,
    );
  });

  it("вибирає найсвіжішу сесію з кешу незалежно від порядку записів", () => {
    __setFizrukSqliteCacheForTests({
      workouts: [
        {
          id: "older",
          startedAt: "2026-06-14T09:00:00.000Z",
          endedAt: "2026-06-14T10:00:00.000Z",
          items: [{ nameUk: "Присід" }],
        },
        {
          id: "latest",
          startedAt: "2026-06-15T09:00:00.000Z",
          endedAt: "2026-06-15T10:00:00.000Z",
          items: [{ nameUk: "Тяга" }],
        },
      ] as never,
    });

    const lines: string[] = [];
    appendWorkoutLines(lines);

    expect(lines[0]).toContain("завершених всього: 2");
    expect(lines).toContain("[Останнє тренування вправи] Тяга");
    expect(lines).not.toContain("[Останнє тренування вправи] Присід");
  });
});
