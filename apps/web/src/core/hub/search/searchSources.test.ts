/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it } from "vitest";
import type { Habit } from "@sergeant/routine-domain";
import {
  __setRoutineSqliteStateCacheForTests,
  clearSqliteRoutineStateCache,
  clearSqliteCompletionsCache,
} from "@routine/lib/sqliteReader";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "@fizruk/lib/sqliteReader";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
} from "@nutrition/lib/sqliteReader";
import {
  __setFinykMonoMirrorCacheForTests,
  clearFinykMonoMirrorCache,
} from "@finyk/lib/monoMirrorReader";
import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "@finyk/lib/sqliteReader";
import { performSearch } from "./searchSources";
import type { Hit } from "./searchTypes";

// Each test seeds a *distinct* localStorage payload before calling
// `performSearch`. Both the module-level `parseCache` and the `scoreLru`
// (searchCache.ts) key on a snapshot built from the raw stored strings, so
// different fixture content always produces a fresh snapshot → no cross-test
// cache bleed even though those caches persist for the module's lifetime.
beforeEach(() => {
  localStorage.clear();
  // Routine / Fizruk / Nutrition are SQLite-cache-backed now — reset the warm
  // caches so seeded fixtures never leak across specs.
  clearSqliteRoutineStateCache();
  clearSqliteCompletionsCache();
  clearFizrukSqliteCache();
  clearNutritionSqliteCache();
  clearFinykMonoMirrorCache();
  clearFinykSqliteCache();
});

function finykHit(results: Hit[]): Hit | undefined {
  return results.find((r) => r.module === "finyk" && r.id.startsWith("finyk_"));
}

// Tombstoned keys (hub_routine_v1 / nutrition_log_v1 / fizruk_*_v1) are read
// from the SQLite warm caches — seed those directly instead of localStorage.
function seedRoutine(
  habits: Array<{
    id: string;
    name?: string;
    emoji?: string;
    recurrence?: string;
  }>,
): void {
  __setRoutineSqliteStateCacheForTests({
    habits: habits as unknown as Habit[],
    habitOrder: habits.map((h) => h.id),
  });
}
function seedNutrition(log: unknown): void {
  __setNutritionSqliteCacheForTests({ log } as unknown as Parameters<
    typeof __setNutritionSqliteCacheForTests
  >[0]);
}
function seedFizruk(partial: {
  workouts?: unknown[];
  customExercises?: unknown[];
}): void {
  __setFizrukSqliteCacheForTests(
    partial as unknown as Parameters<typeof __setFizrukSqliteCacheForTests>[0],
  );
}

describe("searchSources.performSearch (audit 03 F22 — scoring)", () => {
  it("returns only the quick-add Actions for an empty query (launcher landing)", () => {
    const results = performSearch("");
    expect(results).toHaveLength(4);
    expect(results.every((r) => r.module === "actions")).toBe(true);
  });

  it.each([
    ["чек", "scan_receipt"],
    ["штрихкод", "scan_barcode"],
    ["проведене", "log_past_workout"],
  ])("відкриває конкретну дію за запитом %s", (query, action) => {
    expect(
      performSearch(query!).some(
        (hit) => hit.target.kind === "action" && hit.target.action === action,
      ),
    ).toBe(true);
  });

  it.each([
    [-4500, "-45 ₴"],
    [-6850, "-68,50 ₴"],
    [6805, "+68,05 ₴"],
  ] as const)(
    "matches a Finyk transaction by description and formats %i",
    (amount, expected) => {
      __setFinykMonoMirrorCacheForTests({
        transactions: [
          {
            id: `tx-coffee-${amount}`,
            amount,
            time: 1_700_000_000_000,
            description: "Кава на районі",
          },
          {
            id: "tx-rent",
            amount: -1_200_000,
            time: 1_700_000_100_000,
            description: "Оренда квартири",
          },
        ] as never[],
      });
      const results = performSearch("кава");
      const hit = finykHit(results);
      expect(hit).toBeDefined();
      expect(hit!.title).toBe("Кава на районі");
      expect(hit!.subtitle).toContain(expected + " · ");
      // The non-matching transaction must be filtered out (score < 0).
      expect(results.some((r) => r.title === "Оренда квартири")).toBe(false);
    },
  );

  it("Ф-2 (а): знаходить ручний запис Фініка за описом і тегом, веде на операцію", () => {
    __setFinykSqliteStateCacheForTests({
      manualExpenses: [
        {
          id: "m1",
          description: "Ринок Житній",
          amount: 150,
          category: "food",
          date: "2026-11-10T10:00:00.000Z",
        },
      ],
      txTags: { manual_m1: ["Відпустка"] },
    } as never);
    const byName = performSearch("житній").find(
      (r) => r.id === "finyk_tx_manual_m1",
    );
    expect(byName).toBeDefined();
    expect(byName!.title).toBe("Ринок Житній");
    expect(byName!.target).toEqual({
      kind: "module",
      moduleId: "finyk",
      path: "/finyk/transactions?tx=manual_m1",
    });
    // Тег шукається, але в підпис рядка не лізе.
    const byTag = performSearch("відпустка").find(
      (r) => r.id === "finyk_tx_manual_m1",
    );
    expect(byTag).toBeDefined();
    expect(byTag!.subtitle).not.toContain("Відпустка");
  });

  it("Ф-2 (а): банківська операція шукається за нотаткою і веде на неї", () => {
    __setFinykMonoMirrorCacheForTests({
      transactions: [
        {
          id: "tx-gift",
          amount: -50000,
          time: 1_700_000_000,
          description: "Rozetka",
        },
      ] as never[],
    });
    __setFinykSqliteStateCacheForTests({
      txNotes: { "tx-gift": "подарунок мамі" },
    } as never);
    const hit = performSearch("мамі").find((r) => r.id === "finyk_tx_tx-gift");
    expect(hit).toBeDefined();
    expect(hit!.target).toEqual({
      kind: "module",
      moduleId: "finyk",
      path: "/finyk/transactions?tx=tx-gift",
    });
  });

  it("scores a title-prefix match above a subtitle-only match", () => {
    // Підписки живуть у SQLite-кеші Фініка (LS `finyk_subs` — tombstone).
    __setFinykSqliteStateCacheForTests({
      subscriptions: [
        // "netflix" appears in the title → prefix/title bonus.
        { id: "sub-a", name: "Netflix", amount: 25_900 },
        // "netflix" appears only as a free word inside another title, so the
        // higher-scoring one must sort first.
        { id: "sub-b", name: "Подарунок netflix другу", amount: 50_000 },
      ] as never[],
    });
    const results = performSearch("netflix");
    const subs = results.filter((r) => r.id.startsWith("finyk_sub_"));
    expect(subs).toHaveLength(2);
    expect(subs[0]!.title).toBe("Netflix");
    expect(subs[0]!._score).toBeGreaterThan(subs[1]!._score);
  });

  it("знаходить підписку Фініка з SQLite-кешу при порожньому localStorage (logic-09)", () => {
    __setFinykSqliteStateCacheForTests({
      subscriptions: [
        { id: "sub-spotify", name: "Spotify", amount: 9_900 },
      ] as never[],
    });
    expect(localStorage.getItem("finyk_subs")).toBeNull();
    const hit = performSearch("spotify").find((r) =>
      r.id.startsWith("finyk_sub_"),
    );
    expect(hit).toBeDefined();
    expect(hit!.title).toBe("Spotify");

    clearFinykSqliteCache();
    expect(
      performSearch("spotify").some((r) => r.id.startsWith("finyk_sub_")),
    ).toBe(false);
  });

  it("matches a Routine habit by name and skips non-matches", () => {
    seedRoutine([
      { id: "h1", name: "Медитація", emoji: "🧘" },
      { id: "h2", name: "Пробіжка", emoji: "🏃" },
    ]);
    const results = performSearch("медитація");
    const habit = results.find((r) => r.module === "routine");
    expect(habit).toBeDefined();
    expect(habit!.title).toContain("Медитація");
    expect(results.some((r) => r.title.includes("Пробіжка"))).toBe(false);
  });

  it("підпис хіта Рутини — людський розклад, а не сирий ключ «daily»", () => {
    seedRoutine([{ id: "h1", name: "Прогулянка", recurrence: "daily" }]);
    const habit = performSearch("прогулянка").find(
      (r) => r.module === "routine",
    );
    expect(habit?.subtitle).toBe("Щодня");
  });

  it("matches a Nutrition meal by name", () => {
    seedNutrition({
      "2026-06-14": {
        meals: [
          { id: "m1", name: "Овочевий салат", macros: { kcal: 220 } },
          { id: "m2", name: "Стейк", macros: { kcal: 600 } },
        ],
      },
    });
    const results = performSearch("салат");
    const meal = results.find((r) => r.module === "nutrition");
    expect(meal).toBeDefined();
    expect(meal!.title).toBe("Овочевий салат");
  });

  it("оновлює назву прийому їжі після редагування запису з тим самим ID", () => {
    const mealId = "search-edited-meal";
    seedNutrition({
      "2026-11-20": {
        meals: [{ id: mealId, name: "Салат із редискою" }],
      },
    });
    expect(performSearch("редискою")).toContainEqual(
      expect.objectContaining({ id: `nutrition_m_${mealId}` }),
    );

    seedNutrition({
      "2026-11-20": {
        meals: [{ id: mealId, name: "Салат із грушею" }],
      },
    });
    expect(
      performSearch("редискою").some((hit) => hit.module === "nutrition"),
    ).toBe(false);
    expect(performSearch("грушею")).toContainEqual(
      expect.objectContaining({
        id: `nutrition_m_${mealId}`,
        title: "Салат із грушею",
      }),
    );
  });

  it("показує актуальну калорійність при повторному запиті", () => {
    const meal = { id: "search-edited-kcal", name: "Булгур з овочами" };
    const logWithCalories = (kcal: number) => ({
      "2026-11-21": { meals: [{ ...meal, macros: { kcal } }] },
    });
    const findMeal = () =>
      performSearch("булгур").find(
        (hit) => hit.id === `nutrition_m_${meal.id}`,
      );
    seedNutrition(logWithCalories(230));
    expect(findMeal()?.subtitle).toBe("2026-11-21 · 230 ккал");

    seedNutrition(logWithCalories(320));
    expect(findMeal()?.subtitle).toBe("2026-11-21 · 320 ккал");

    clearNutritionSqliteCache();
    expect(findMeal()).toBeUndefined();
  });

  it("залишає найсвіжіший однойменний прийом їжі й обмежує видачу десятьма збігами", () => {
    seedNutrition({
      "2026-11-22": {
        meals: [
          { id: "old-omelette", name: "Омлет із сиром" },
          { id: "older-omelette", name: "Омлет із зеленню" },
        ],
      },
      "2026-11-23": {
        meals: [
          { id: "new-omelette", name: "Омлет із сиром" },
          { id: "new-omelette-repeat", name: "Омлет із сиром" },
          ...Array.from({ length: 10 }, (_, index) => ({
            id: `omelette-${index}`,
            name: `Омлет, порція ${index + 1}`,
          })),
        ],
      },
    });

    const hits = performSearch("омлет").filter(
      (hit) => hit.module === "nutrition",
    );
    expect(hits.map((hit) => hit.id)).toEqual([
      "nutrition_m_new-omelette",
      ...Array.from(
        { length: 9 },
        (_, index) => `nutrition_m_omelette-${index}`,
      ),
    ]);
  });

  it("matches a Fizruk workout by exercise name (canonical SQLite cache)", () => {
    seedFizruk({
      workouts: [
        {
          id: "w1",
          startedAt: "2026-06-14T10:00:00.000Z",
          endedAt: "2026-06-14T11:00:00.000Z",
          items: [{ nameUk: "Жим лежачи" }],
          note: "",
        },
      ],
    });
    const results = performSearch("жим лежачи");
    const hit = results.find(
      (r) => r.module === "fizruk" && r.id.startsWith("fizruk_w_"),
    );
    expect(hit).toBeDefined();
    expect(hit!.title).toContain("Жим лежачи");
  });

  // Українська плюралізація — три форми (one/few/many), не бінарна
  // «N vs many». 11 і 21 ловлять класичну помилку: 11 бере "many"
  // ("вправ"), 21 повертається до "one" ("вправа").
  it.each([
    [1, "вправа"],
    [2, "вправи"],
    [5, "вправ"],
    [11, "вправ"],
    [21, "вправа"],
  ])(
    "uses the correct plural form for a workout subtitle with N=%i (%s)",
    (n, form) => {
      // Unique id per iteration — `storageSnapshot()` fingerprints the
      // Fizruk cache by workout id, not by item count, so a repeated
      // "w1" across `it.each` runs would hit the LRU (searchCache.ts)
      // and silently return the previous iteration's result.
      seedFizruk({
        workouts: [
          {
            id: `w-${n}`,
            startedAt: "2026-06-14T10:00:00.000Z",
            endedAt: "2026-06-14T11:00:00.000Z",
            // Кожна вправа з зарахованим підходом — повна форма «N вправ».
            items: Array.from({ length: n }, () => ({
              nameUk: "Присідання",
              type: "strength",
              sets: [{ weightKg: 0, reps: 10 }],
            })),
            note: "",
          },
        ],
      });
      const results = performSearch("присідання");
      const hit = results.find(
        (r) => r.module === "fizruk" && r.id.startsWith("fizruk_w_"),
      );
      expect(hit).toBeDefined();
      expect(hit!.subtitle).toContain(`· ${n} ${form} ·`);
    },
  );

  // Той самий лічильник, що історія Фізрука (`workoutItemsLabel`): вправа
  // без зарахованого підходу не зроблена, і підпис каже «N з M», а не голе
  // число доданих вправ (рішення founder-а 2026-11-18, «Вправ N з M»).
  it("підпис тренування з незробленою вправою — «1 з 2 вправ», як в історії", () => {
    seedFizruk({
      workouts: [
        {
          id: "w-partial",
          startedAt: "2026-06-14T10:00:00.000Z",
          endedAt: "2026-06-14T11:00:00.000Z",
          items: [
            {
              nameUk: "Тяга штанги",
              type: "strength",
              sets: [{ weightKg: 60, reps: 8 }],
            },
            {
              nameUk: "Тяга блоку",
              type: "strength",
              sets: [{ weightKg: 40, reps: 0 }],
            },
          ],
          note: "",
        },
      ],
    });
    const hit = performSearch("тяга").find(
      (r) => r.id === "fizruk_w_w-partial",
    );
    expect(hit).toBeDefined();
    expect(hit!.subtitle).toContain("· 1 з 2 вправ ·");
    expect(hit!.subtitle).not.toContain("2 вправи");
  });

  it("matches a Fizruk custom exercise by name (canonical SQLite cache)", () => {
    seedFizruk({
      customExercises: [
        {
          id: "ce1",
          name: { uk: "Жим Арнольда", en: "Arnold press" },
          primaryGroup: "shoulders",
          primaryGroupUk: "Плечі",
        },
      ],
    });
    const results = performSearch("арнольда");
    const hit = results.find(
      (r) => r.module === "fizruk" && r.id.startsWith("fizruk_ex_"),
    );
    expect(hit).toBeDefined();
    expect(hit!.title).toBe("Жим Арнольда");
  });

  it("always appends an ai-handoff fallback hit for a non-empty query", () => {
    // Empty storage → no structured module hits, but the launcher must still
    // offer the "ask the assistant" escape hatch.
    const results = performSearch("щось геть невідоме 12345");
    const ai = results.find((r) => r.target.kind === "ai-handoff");
    expect(ai).toBeDefined();
    if (ai && ai.target.kind === "ai-handoff") {
      expect(ai.target.query).toBe("щось геть невідоме 12345");
    }
  });

  // PR-S5 (аудит 2026-09-13 хвиля 5): «пароль», «сесії», «PIN», «вага»,
  // «вийти», «видалити акаунт» давали нуль результатів через увесь
  // пайплайн `performSearch` — Профіль не мав джерела, на відміну від
  // Налаштувань. Перевірка на рівні top-level entry point, не лише
  // ізольованого `searchProfile()` (див. `searchProfile.test.ts`).
  it("surfaces a Profile hit for queries the audit named as unreachable", () => {
    for (const query of ["пароль", "сесії", "pin", "вага", "вийти"]) {
      const results = performSearch(query);
      expect(
        results.some((r) => r.target.kind === "profile"),
        `expected a profile hit for query "${query}"`,
      ).toBe(true);
    }
  });

  it("returns the same cached result set for a repeated query (LRU hit)", () => {
    __setFinykMonoMirrorCacheForTests({
      transactions: [
        {
          id: "tx-lru",
          amount: -1000,
          time: 1_700_000_200_000,
          description: "Унікальний кеш-маркер",
        },
      ] as never[],
    });
    const first = performSearch("маркер");
    const second = performSearch("маркер");
    // Same snapshot + query → identical array instance from the LRU.
    expect(second).toBe(first);
  });
});
