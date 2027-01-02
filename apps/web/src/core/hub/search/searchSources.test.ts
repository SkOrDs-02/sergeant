/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";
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

beforeEach(() => {
  localStorage.clear();
  // The search LRU persists across calls. Reset its backing stores before
  // seeding new data, including sources that read SQLite warm caches.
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
    archived?: boolean;
    weeklyTargetHistory?: Habit["weeklyTargetHistory"];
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

  it("matches a Finyk transaction by description token", () => {
    __setFinykMonoMirrorCacheForTests({
      transactions: [
        {
          id: "tx-coffee",
          amount: -4500,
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
    // The non-matching transaction must be filtered out (score < 0).
    expect(results.some((r) => r.title === "Оренда квартири")).toBe(false);
  });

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

  it("finds a new transaction note even when the edit preserves its length", () => {
    __setFinykMonoMirrorCacheForTests({
      transactions: [
        {
          id: "tx-lru-note",
          amount: -50000,
          time: 1_700_000_000,
          description: "Книгарня",
        },
      ] as never[],
    });
    const match = () =>
      performSearch("тату").find((hit) => hit.id === "finyk_tx_tx-lru-note");
    __setFinykSqliteStateCacheForTests({
      txNotes: { "tx-lru-note": "Подарунок мамі" },
    });
    expect(match()).toBeUndefined();

    __setFinykSqliteStateCacheForTests({
      txNotes: { "tx-lru-note": "Подарунок тату" },
    });
    expect(match()).toMatchObject({ title: "Книгарня" });
  });

  it("updates the amount of a manual transaction without a description change", () => {
    const seedAmount = (amount: number) =>
      __setFinykSqliteStateCacheForTests({
        manualExpenses: [
          {
            id: "m-lru-amount",
            description: "Ремонт велосипеда",
            amount,
            category: "transport",
            date: "2026-12-28T10:00:00.000Z",
          },
        ],
      } as never);
    const result = () =>
      performSearch("велосипеда").find(
        (hit) => hit.id === "finyk_tx_manual_m-lru-amount",
      );
    seedAmount(150);
    expect(result()?.subtitle).toMatch(/150\s*₴/);

    seedAmount(180);
    expect(result()?.subtitle).toMatch(/180\s*₴/);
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

  it("refreshes a matching meal after its calories change without changing the daily count", () => {
    const day = "2026-12-27";
    const seedMeal = (kcal: number) =>
      seedNutrition({
        [day]: {
          meals: [
            { id: "meal-lru-kcal", name: "Рис із сочевицею", macros: { kcal } },
          ],
        },
      });
    const query = "сочевицею";
    seedMeal(250);
    const initial = performSearch(query);
    expect(
      initial.find((hit) => hit.id === "nutrition_m_meal-lru-kcal"),
    ).toMatchObject({
      subtitle: `${day} · 250 ккал`,
    });

    seedMeal(360);
    const updated = performSearch(query);
    expect(
      updated.find((hit) => hit.id === "nutrition_m_meal-lru-kcal"),
    ).toMatchObject({
      subtitle: `${day} · 360 ккал`,
    });
    expect(performSearch(query)).toBe(updated);
  });

  it("finds a renamed meal when the same query was previously cached without it", () => {
    const day = "2026-12-28";
    const seedMeal = (name: string) =>
      seedNutrition({ [day]: { meals: [{ id: "meal-lru-name", name }] } });
    const query = "амарант";
    seedMeal("Вівсянка");
    expect(
      performSearch(query).some(
        (hit) => hit.id === "nutrition_m_meal-lru-name",
      ),
    ).toBe(false);

    seedMeal("Амарант");
    expect(
      performSearch(query).find(
        (hit) => hit.id === "nutrition_m_meal-lru-name",
      ),
    ).toMatchObject({
      title: "Амарант",
    });
  });

  it("updates a workout's search title after editing its note", () => {
    const seedWorkout = (note: string) =>
      seedFizruk({
        workouts: [
          {
            id: "w-lru-note",
            startedAt: "2026-12-27T10:00:00.000Z",
            items: [],
            note,
          },
        ],
      });
    const result = () =>
      performSearch("Розминка").find((hit) => hit.id === "fizruk_w_w-lru-note");
    seedWorkout("Розминка коло");
    expect(result()).toMatchObject({ title: "Розминка коло" });

    seedWorkout("Розминка фінал");
    expect(result()).toMatchObject({ title: "Розминка фінал" });
  });

  it("updates a habit's search subtitle after archiving it", () => {
    const habit = {
      id: "h-lru-archive",
      name: "Прочитати роман",
      recurrence: "daily",
    };
    seedRoutine([habit]);
    const result = () =>
      performSearch("роман").find(
        (hit) => hit.id === "routine_h_h-lru-archive",
      );
    expect(result()).toMatchObject({ subtitle: "Щодня" });

    seedRoutine([{ ...habit, archived: true }]);
    expect(result()).toMatchObject({ subtitle: "Архівовано" });
  });

  it("shows the new canonical subscription amount without renaming the subscription", () => {
    const seedSubscription = (expectedAmount: number) =>
      __setFinykSqliteStateCacheForTests({
        subscriptions: [
          {
            id: "sub-lru-price",
            name: "Клуб кінокласики",
            expectedAmount,
            currency: "UAH",
          },
        ] as never[],
      });
    const result = () =>
      performSearch("кінокласики").find(
        (hit) => hit.id === "finyk_sub_sub-lru-price",
      );

    seedSubscription(14_500);
    expect(result()?.subtitle).toMatch(/145\s*₴/);

    seedSubscription(15_950);
    expect(result()?.subtitle).toMatch(/159,5\s*₴/);
  });

  it("uses the subscription currency and honors a change to hidden balances", () => {
    const subscriptions = [
      {
        id: "sub-search-fx",
        name: "Студія фотографії",
        expectedAmount: 749,
        currency: "USD",
      },
    ] as never[];
    const result = () =>
      performSearch("фотографії").find(
        (hit) => hit.id === "finyk_sub_sub-search-fx",
      );
    __setFinykSqliteStateCacheForTests({ subscriptions, showBalance: true });
    expect(result()?.subtitle).toMatch(/7,49\s*\$/);

    __setFinykSqliteStateCacheForTests({ subscriptions, showBalance: false });
    expect(result()?.subtitle).toBe("Підписка · ••••");
  });

  it("uses the new weekly habit target after the device day rolls over", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      seedRoutine([
        {
          id: "h-lru-week",
          name: "Гуляти біля озера",
          recurrence: "flexible",
          weeklyTargetHistory: [
            { from: "2026-12-21", target: 3 },
            { from: "2026-12-28", target: 5 },
          ],
        },
      ]);
      const result = () =>
        performSearch("озера").find((hit) => hit.id === "routine_h_h-lru-week");
      vi.setSystemTime(new Date(2026, 11, 27, 23, 59));
      expect(result()?.subtitle).toContain("3 рази");

      vi.setSystemTime(new Date(2026, 11, 28, 0, 1));
      expect(result()?.subtitle).toContain("5 разів");
    } finally {
      vi.useRealTimers();
    }
  });
});
