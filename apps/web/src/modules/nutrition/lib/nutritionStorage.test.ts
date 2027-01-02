/**
 * Stage 8 PR #057n-tombstone — `load*` / `persist*` no longer read from
 * (or write to) `localStorage`. Reads come from the SQLite warm cache
 * (`apps/web/src/modules/nutrition/lib/sqliteReader.ts`) and writes go
 * through `triggerNutritionDualWrite`. These tests exercise the new
 * surface using `__setNutritionSqliteCacheForTests` and a
 * `vi.mock` of the dual-write trigger.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const triggerSpy = vi.fn();
const pendingWritesSpy = vi.fn(() => false);

vi.mock("./sqliteWriter/index", async () => {
  const actual = await vi.importActual<typeof import("./sqliteWriter/index")>(
    "./sqliteWriter/index",
  );
  return {
    ...actual,
    triggerNutritionDualWrite: (...args: unknown[]) => triggerSpy(...args),
    hasPendingNutritionDualWrites: () => pendingWritesSpy(),
  };
});

import {
  __clearNutritionDualWriteContextForTests,
  registerNutritionDualWriteContext,
} from "./sqliteWriter/index";
import {
  NUTRITION_ACTIVE_PANTRY_KEY,
  NUTRITION_LOG_KEY,
  NUTRITION_PANTRIES_KEY,
  NUTRITION_PREFS_KEY,
  __resetNutritionPantryBackfillForTests,
  appendNutritionPantryEvent,
  backfillNutritionPantryCheckpoints,
  defaultNutritionPrefs,
  loadActivePantryId,
  loadNutritionLog,
  loadNutritionPrefs,
  loadPantries,
  normalizeNutritionLog,
  normalizePantries,
  persistNutritionLog,
  isNutritionPrefsHydrated,
  patchNutritionPrefs,
  persistNutritionPrefs,
  persistNutritionShoppingList,
  persistNutritionWaterLog,
  persistPantries,
  type Pantry,
} from "./nutritionStorage";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
  getCachedNutritionSqliteState as getCachedNutritionSqliteStateForTest,
} from "./sqliteReader";
import {
  __resetInitialPullStateForTests,
  markInitialPullComplete,
} from "../../../core/syncEngine/initialPullState";
import {
  __resetActiveSqliteVfsForTests,
  noteActiveSqliteVfs,
} from "../../../core/db/storageBackendState";

/** Початковий pull дійшов до кінця оп-логу (data-04). */
function completeInitialPull(): void {
  markInitialPullComplete("user-1", {});
}

function createLocalStorageMock() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string): string | null =>
      store.has(String(k)) ? (store.get(String(k)) ?? null) : null,
    setItem: (k: string, v: string): void =>
      void store.set(String(k), String(v)),
    removeItem: (k: string): void => void store.delete(String(k)),
    clear: (): void => void store.clear(),
    _dump: (): Record<string, string> => Object.fromEntries(store.entries()),
  };
}

beforeEach(() => {
  globalThis.localStorage = createLocalStorageMock() as unknown as Storage;
  clearNutritionSqliteCache();
  __resetInitialPullStateForTests();
  triggerSpy.mockReset();
  pendingWritesSpy.mockReturnValue(false);
});

afterEach(() => {
  for (const [, , onSettled] of triggerSpy.mock.calls) {
    if (typeof onSettled === "function") onSettled();
  }
  clearNutritionSqliteCache();
  __resetInitialPullStateForTests();
  __resetActiveSqliteVfsForTests();
});

// -------------------------------------------------------------------------
// Reads — backed by SQLite warm cache.
// -------------------------------------------------------------------------

describe("loadActivePantryId — cache-backed", () => {
  it("returns home when cache has no active pantry", () => {
    expect(loadActivePantryId(NUTRITION_ACTIVE_PANTRY_KEY)).toBe("home");
  });

  it("returns the cache value once set", () => {
    __setNutritionSqliteCacheForTests({ activePantryId: "kitchen" });
    expect(loadActivePantryId(NUTRITION_ACTIVE_PANTRY_KEY)).toBe("kitchen");
  });
});

describe("loadPantries — cache-backed", () => {
  it("returns the default pantry when cache is empty", () => {
    const pantries = loadPantries(
      NUTRITION_PANTRIES_KEY,
      NUTRITION_ACTIVE_PANTRY_KEY,
    );
    expect(pantries).toHaveLength(1);
    expect(pantries[0]!.id).toBe("home");
  });

  it("returns cached pantries when present", () => {
    const pantries: Pantry[] = [
      { id: "home", name: "Дім", items: [], text: "x" },
      { id: "work", name: "Робота", items: [], text: "" },
    ];
    __setNutritionSqliteCacheForTests({ pantries });
    const out = loadPantries(
      NUTRITION_PANTRIES_KEY,
      NUTRITION_ACTIVE_PANTRY_KEY,
    );
    expect(out).toHaveLength(2);
    expect(out[0]!.text).toBe("x");
  });
});

describe("loadNutritionLog — cache-backed", () => {
  it("returns empty object when cache is empty", () => {
    expect(loadNutritionLog(NUTRITION_LOG_KEY)).toEqual({});
  });

  it("normalizes the cached log", () => {
    __setNutritionSqliteCacheForTests({
      log: {
        "2026-03-03": {
          meals: [
            {
              id: "m1",
              name: "Тест",
              label: "Сніданок",
              macros: { kcal: 1, protein_g: null, fat_g: null, carbs_g: null },
              time: "08:00",
              mealType: "breakfast",
              source: "manual",
              macroSource: "manual",
              amount_g: null,
              foodId: null,
            },
          ],
        },
      },
    });
    const log = loadNutritionLog(NUTRITION_LOG_KEY);
    expect(log["2026-03-03"]!.meals[0]!.mealType).toBe("breakfast");
  });
});

describe("loadNutritionPrefs — cache-backed defaults", () => {
  it("returns defaults when cache has no prefs", () => {
    expect(loadNutritionPrefs(NUTRITION_PREFS_KEY)).toEqual(
      defaultNutritionPrefs(),
    );
  });

  it("returns the cached prefs when set", () => {
    __setNutritionSqliteCacheForTests({
      prefs: { ...defaultNutritionPrefs(), goal: "lean", servings: 3 },
    });
    const prefs = loadNutritionPrefs(NUTRITION_PREFS_KEY);
    expect(prefs.goal).toBe("lean");
    expect(prefs.servings).toBe(3);
    // default fields preserved by normalize
    expect(prefs.timeMinutes).toBe(25);
    expect(prefs.waterGoalMl).toBe(2000);
  });

  it("clamps reminderHour into [0,23]", () => {
    __setNutritionSqliteCacheForTests({
      prefs: {
        ...defaultNutritionPrefs(),
        reminderHour: 99 as unknown as number,
      },
    });
    expect(loadNutritionPrefs(NUTRITION_PREFS_KEY).reminderHour).toBe(23);

    __setNutritionSqliteCacheForTests({
      prefs: {
        ...defaultNutritionPrefs(),
        reminderHour: -5 as unknown as number,
      },
    });
    expect(loadNutritionPrefs(NUTRITION_PREFS_KEY).reminderHour).toBe(0);
  });
});

// -------------------------------------------------------------------------
// Writes — fire dual-write only, never touch localStorage.
// -------------------------------------------------------------------------

describe("persistPantries — dual-write only (no LS write)", () => {
  it("does not touch localStorage", () => {
    persistPantries(
      NUTRITION_PANTRIES_KEY,
      NUTRITION_ACTIVE_PANTRY_KEY,
      [{ id: "a", name: "A", items: [], text: "" }],
      "a",
    );
    expect(globalThis.localStorage.getItem(NUTRITION_PANTRIES_KEY)).toBeNull();
    expect(
      globalThis.localStorage.getItem(NUTRITION_ACTIVE_PANTRY_KEY),
    ).toBeNull();
  });

  it("triggers dual-write when context is registered", () => {
    persistPantries(
      NUTRITION_PANTRIES_KEY,
      NUTRITION_ACTIVE_PANTRY_KEY,
      [{ id: "a", name: "A", items: [], text: "" }],
      "a",
    );
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });

  it("diffs a quick undo against the queued pantry snapshot before SQLite refresh", () => {
    const pantry = (qty: number): Pantry[] => [
      {
        id: "home",
        name: "Дім",
        text: "",
        items: [{ id: "eggs", name: "яйця", qty, unit: "шт", notes: null }],
      },
    ];
    __setNutritionSqliteCacheForTests({ pantries: pantry(2) });
    persistPantries(undefined, undefined, pantry(3));
    persistPantries(undefined, undefined, pantry(2));

    const [prev, next, onSettled] = triggerSpy.mock.calls[1]!;
    expect(prev.pantries[0].items[0].qty).toBe(3);
    expect(next.pantries[0].items[0].qty).toBe(2);

    onSettled();
    __setNutritionSqliteCacheForTests({ pantries: pantry(8) });
    persistPantries(undefined, undefined, pantry(9));
    expect(triggerSpy.mock.calls[2]![0].pantries[0].items[0].qty).toBe(8);
  });

  it("serializes pantry items into stable dual-write item snapshots", () => {
    persistPantries(
      NUTRITION_PANTRIES_KEY,
      NUTRITION_ACTIVE_PANTRY_KEY,
      [
        {
          id: "home",
          name: "Дім",
          text: "молоко 1л",
          items: [{ name: "Молоко", qty: 1, unit: "л", notes: "тепле" }],
        },
      ],
      "home",
    );

    const [, next] = triggerSpy.mock.calls[0]!;
    expect(next).toMatchObject({
      pantries: [
        {
          id: "home",
          items: [
            {
              id: "home::0::Молоко",
              name: "Молоко",
              qty: 1,
              unit: "л",
              notes: "тепле",
            },
          ],
        },
      ],
    });
  });

  // Regression for the blind nutrition run (2026-09-28): a write made
  // before `useNutritionDualWriteBoot` registers its context (auth
  // still resolving) used to report "saved" while dropping the write
  // entirely. It must still reach `triggerNutritionDualWrite` — which
  // buffers and replays once a context registers (see sqliteWriter/index.ts)
  // — so the row isn't lost.
  it("still forwards to triggerNutritionDualWrite before the dual-write context is registered", () => {
    persistPantries(
      NUTRITION_PANTRIES_KEY,
      NUTRITION_ACTIVE_PANTRY_KEY,
      [{ id: "a", name: "A", items: [], text: "" }],
      "a",
    );
    expect(triggerSpy).toHaveBeenCalledTimes(1);
    expect(globalThis.localStorage.getItem(NUTRITION_PANTRIES_KEY)).toBeNull();
  });
});

// data-10: у memory-режимі (фолбек `:memory:` при збої OPFS/квоти) модуль бачить
// порожню базу. Знімок комори з неї журналюється (у memory журнал не знімається)
// і на справжній базі видаляє живі позиції, тож до гідратації його не пишемо.
describe("persistPantries — memory-режим не пише знімки з негідрованого стану (data-10)", () => {
  const DEFAULT_PLACES: Pantry[] = [
    { id: "home", name: "Дім", items: [], text: "" },
    { id: "fridge", name: "Холодильник", items: [], text: "" },
    { id: "freezer", name: "Морозилка", items: [], text: "" },
  ];
  const write = (pantries: Pantry[] = DEFAULT_PLACES) =>
    persistPantries(
      NUTRITION_PANTRIES_KEY,
      NUTRITION_ACTIVE_PANTRY_KEY,
      pantries,
      null,
    );

  it("холодний memory-старт (кеш прогрітий порожньою базою, pull не було) не породжує pantry-опів", () => {
    noteActiveSqliteVfs("memory");
    __setNutritionSqliteCacheForTests({});

    expect(write()).toBe(false);
    expect(triggerSpy).not.toHaveBeenCalled();
  });

  it("пише, коли кеш уже має комори (гідровано)", () => {
    noteActiveSqliteVfs("memory");
    __setNutritionSqliteCacheForTests({
      pantries: [{ id: "home", name: "Дім", items: [], text: "" }],
    });

    expect(write()).toBe(true);
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });

  it("пише, коли початковий pull завершено (на сервері комор немає)", () => {
    noteActiveSqliteVfs("memory");
    __setNutritionSqliteCacheForTests({});
    completeInitialPull();

    expect(write()).toBe(true);
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });

  it("на персистентній базі поведінка не змінилась: холодний кеш пише як і раніше", () => {
    noteActiveSqliteVfs("opfs-sahpool");
    __setNutritionSqliteCacheForTests({});

    expect(write()).toBe(true);
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });
});

describe("persistNutritionLog — dual-write only", () => {
  it("does not touch localStorage", () => {
    persistNutritionLog({}, NUTRITION_LOG_KEY);
    expect(globalThis.localStorage.getItem(NUTRITION_LOG_KEY)).toBeNull();
  });

  it("triggers dual-write when context is registered and a log is provided", () => {
    persistNutritionLog(
      {
        "2026-04-04": {
          meals: [
            {
              id: "m1",
              name: "Хліб",
              time: "10:00",
              mealType: "snack",
              label: "",
              macros: { kcal: 10, protein_g: 0, fat_g: 0, carbs_g: 2 },
              source: "manual",
              macroSource: "manual",
              amount_g: null,
              foodId: null,
            },
          ],
        },
      },
      NUTRITION_LOG_KEY,
    );
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });
});

describe("persistNutritionPrefs — dual-write only", () => {
  beforeEach(() => {
    // Гейт гідратації: кеш прогрітий І pull завершено.
    __setNutritionSqliteCacheForTests({});
    completeInitialPull();
  });

  it("does not write to localStorage", () => {
    persistNutritionPrefs(
      { ...defaultNutritionPrefs(), reminderHour: 8 },
      NUTRITION_PREFS_KEY,
    );
    expect(globalThis.localStorage.getItem(NUTRITION_PREFS_KEY)).toBeNull();
  });

  it("triggers dual-write when context is registered", () => {
    persistNutritionPrefs(
      { ...defaultNutritionPrefs(), reminderHour: 8 },
      NUTRITION_PREFS_KEY,
    );
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });
});

describe("data-04 — гейт гідратації prefs і patchNutritionPrefs", () => {
  const template = {
    id: "t1",
    name: "Сніданок",
    mealType: "breakfast" as const,
    macros: { kcal: 400, protein_g: 20, fat_g: 10, carbs_g: 50 },
  };
  const accountPrefs = {
    ...defaultNutritionPrefs(),
    dailyTargetKcal: 2100,
    adaptiveGoalEnabled: false,
    waterGoalMl: 2750,
    reminderEnabled: true,
    mealTemplates: [template],
  };

  it("холодний кеш без pull: prefs не гідратовано і нічого не пишеться", () => {
    // Локальний бут завершено (refreshedAt), але рядка prefs немає і pull ще
    // не йшов — `loadNutritionPrefs()` віддає ДЕФОЛТИ.
    __setNutritionSqliteCacheForTests({});
    expect(isNutritionPrefsHydrated()).toBe(false);
    expect(
      persistNutritionPrefs({ ...defaultNutritionPrefs(), reminderHour: 8 }),
    ).toBe(false);
    expect(patchNutritionPrefs({ dailyTargetKcal: 2740 })).toBe(false);
    expect(triggerSpy).not.toHaveBeenCalled();
  });

  it("після завершення початкового pull правки пишуться", () => {
    __setNutritionSqliteCacheForTests({});
    completeInitialPull();
    expect(isNutritionPrefsHydrated()).toBe(true);
    expect(patchNutritionPrefs({ reminderHour: 8 })).toBe(true);
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });

  it("кеш з рядком prefs вважається гідратованим і без pull", () => {
    __setNutritionSqliteCacheForTests({ prefs: accountPrefs });
    expect(isNutritionPrefsHydrated()).toBe(true);
    expect(patchNutritionPrefs({ reminderHour: 8 })).toBe(true);
  });

  it("pull ІНШОГО користувача не гідратує prefs поточного", () => {
    __setNutritionSqliteCacheForTests({});
    const unregister = registerNutritionDualWriteContext({
      getUserId: () => "user-B",
      getMigrationClient: async () => null,
      getNow: () => "2026-10-02T00:00:00.000Z",
    });
    try {
      markInitialPullComplete("user-A", {});
      expect(isNutritionPrefsHydrated()).toBe(false);
      expect(patchNutritionPrefs({ reminderHour: 8 })).toBe(false);

      markInitialPullComplete("user-B", {});
      expect(isNutritionPrefsHydrated()).toBe(true);
    } finally {
      unregister();
      __clearNutritionDualWriteContextForTests();
    }
  });

  it("pull завершено, але кеш Їжі НЕ прогрітий (refreshedAt === null): prefs не гідратовано, нічого не пишеться", () => {
    // Вже наявний пристрій: pull без nutrition-опів кеш не торкається, а бут
    // кешу впав або ще не довантажився — `loadNutritionPrefs()` дає дефолти.
    clearNutritionSqliteCache();
    completeInitialPull();
    expect(getCachedNutritionSqliteStateForTest().refreshedAt).toBeNull();
    expect(isNutritionPrefsHydrated()).toBe(false);
    expect(
      persistNutritionPrefs({ ...defaultNutritionPrefs(), reminderHour: 8 }),
    ).toBe(false);
    expect(patchNutritionPrefs({ dailyTargetKcal: 2740 })).toBe(false);
    expect(triggerSpy).not.toHaveBeenCalled();
  });

  it("два патчі підряд без оновлення кешу: другий містить поля обох", () => {
    // Blur поля і одразу click по тумблеру: dual-write ще не відпрацював, кеш
    // старий. Другий патч не має загубити перший.
    __setNutritionSqliteCacheForTests({ prefs: accountPrefs });
    expect(patchNutritionPrefs({ waterGoalMl: 2500 })).toBe(true);
    expect(patchNutritionPrefs({ adaptiveGoalEnabled: true })).toBe(true);

    const [, next] = triggerSpy.mock.calls[1]!;
    const written = JSON.parse(next.prefs.prefsJson as string) as Record<
      string,
      unknown
    >;
    expect(written["waterGoalMl"]).toBe(2500);
    expect(written["adaptiveGoalEnabled"]).toBe(true);
    expect(written["mealTemplates"]).toEqual([template]);
    // `prev` другого виклику теж бачить перший запис: diff емітить лише різницю.
    const [prev2] = triggerSpy.mock.calls[1]!;
    expect(
      (JSON.parse(prev2.prefs.prefsJson as string) as Record<string, unknown>)[
        "waterGoalMl"
      ],
    ).toBe(2500);
  });

  it("після оновлення кешу патч знову береться з кешу (зміни з pull не губляться)", () => {
    __setNutritionSqliteCacheForTests({ prefs: accountPrefs });
    expect(patchNutritionPrefs({ waterGoalMl: 2500 })).toBe(true);
    // Refresh приніс інші prefs (наприклад, з іншого пристрою).
    __setNutritionSqliteCacheForTests({
      prefs: { ...accountPrefs, waterGoalMl: 3100, reminderHour: 7 },
    });
    expect(patchNutritionPrefs({ adaptiveGoalEnabled: true })).toBe(true);

    const [, next] = triggerSpy.mock.calls[1]!;
    const written = JSON.parse(next.prefs.prefsJson as string) as Record<
      string,
      unknown
    >;
    expect(written["waterGoalMl"]).toBe(3100);
    expect(written["reminderHour"]).toBe(7);
  });

  it("скидання прапора (logout) знову блокує запис", () => {
    __setNutritionSqliteCacheForTests({});
    completeInitialPull();
    expect(isNutritionPrefsHydrated()).toBe(true);
    __resetInitialPullStateForTests();
    expect(isNutritionPrefsHydrated()).toBe(false);
  });

  it("patch накладає лише змінені поля на актуальний кеш: шаблони, вода, нагадування цілі", () => {
    __setNutritionSqliteCacheForTests({ prefs: accountPrefs });
    expect(patchNutritionPrefs({ reminderHour: 8 })).toBe(true);

    const [, next] = triggerSpy.mock.calls[0]!;
    const written = JSON.parse(next.prefs.prefsJson as string) as Record<
      string,
      unknown
    >;
    expect(written["reminderHour"]).toBe(8);
    expect(written["mealTemplates"]).toEqual([template]);
    expect(written["waterGoalMl"]).toBe(2750);
    expect(written["reminderEnabled"]).toBe(true);
    expect(written["dailyTargetKcal"]).toBe(2100);
    expect(written["adaptiveGoalEnabled"]).toBe(false);
  });

  it("patch береться з кешу В МОМЕНТ ВИКЛИКУ, а не зі знімка, взятого раніше", () => {
    __setNutritionSqliteCacheForTests({ prefs: defaultNutritionPrefs() });
    const staleSnapshot = loadNutritionPrefs();
    // Pull приніс справжні prefs уже після того, як компонент зняв знімок.
    __setNutritionSqliteCacheForTests({ prefs: accountPrefs });

    expect(staleSnapshot.mealTemplates).toEqual([]);
    expect(patchNutritionPrefs({ reminderHour: 9 })).toBe(true);

    const [, next] = triggerSpy.mock.calls[0]!;
    const written = JSON.parse(next.prefs.prefsJson as string) as Record<
      string,
      unknown
    >;
    expect(written["mealTemplates"]).toEqual([template]);
    expect(written["waterGoalMl"]).toBe(2750);
  });

  it("whole-blob вода й список покупок: прогрітий кеш БЕЗ власного рядка і без pull не пишеться", () => {
    __setNutritionSqliteCacheForTests({});
    expect(persistNutritionWaterLog({ "2026-07-01": 500 })).toBe(false);
    expect(
      persistNutritionShoppingList({
        categories: [
          {
            name: "Інше",
            items: [
              {
                id: "i1",
                name: "Молоко",
                quantity: "",
                note: "",
                checked: false,
              },
            ],
          },
        ],
      }),
    ).toBe(false);
    expect(triggerSpy).not.toHaveBeenCalled();
  });

  it("whole-blob вода й список покупок: з власним рядком у кеші пишуться й без pull", () => {
    __setNutritionSqliteCacheForTests({
      waterLog: { "2026-07-01": 300 },
      shoppingList: { categories: [] },
    });
    expect(persistNutritionWaterLog({ "2026-07-01": 500 })).toBe(true);
    expect(persistNutritionShoppingList({ categories: [] })).toBe(true);
  });
});

describe("persistNutritionWaterLog — dual-write only", () => {
  it("data-03: на непрогрітому кеші — no-op (нічого не пише)", () => {
    expect(persistNutritionWaterLog({ "2026-07-01": 500 })).toBe(false);
    expect(triggerSpy).not.toHaveBeenCalled();
  });

  it("sanitizes the water log and sends it through dual-write", () => {
    __setNutritionSqliteCacheForTests({});
    completeInitialPull();
    persistNutritionWaterLog({
      "2026-07-01": 750.6,
      "2026-07-02": -10,
      "2026-07-03": Number.NaN,
      "2026-07-04": 0,
    });

    expect(triggerSpy).toHaveBeenCalledTimes(1);
    const [prev, next] = triggerSpy.mock.calls[0]!;
    expect(prev).toMatchObject({ waterLog: {} });
    expect(next).toMatchObject({
      waterLog: { "2026-07-01": 751, "2026-07-04": 0 },
    });
  });

  it("still forwards to triggerNutritionDualWrite before the dual-write context is registered", () => {
    __setNutritionSqliteCacheForTests({});
    completeInitialPull();
    expect(persistNutritionWaterLog({ "2026-07-01": 500 })).toBe(true);
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });
});

describe("persistNutritionShoppingList — dual-write only", () => {
  it("diffs a shopping undo against the queued removal", () => {
    const list = {
      categories: [
        {
          name: "Інше",
          items: [
            { id: "i1", name: "Молоко", quantity: "", note: "", checked: true },
          ],
        },
      ],
    };
    __setNutritionSqliteCacheForTests({ shoppingList: list });
    persistNutritionShoppingList({ categories: [] });
    persistNutritionShoppingList(list);

    const [prev, next] = triggerSpy.mock.calls[1]!;
    expect(JSON.parse(prev.shoppingList.dataJson)).toEqual({ categories: [] });
    expect(JSON.parse(next.shoppingList.dataJson)).toMatchObject(list);
  });

  it("data-03: на непрогрітому кеші (refreshedAt === null) — no-op", () => {
    expect(
      persistNutritionShoppingList({
        categories: [
          {
            name: "Інше",
            items: [
              {
                id: "i1",
                name: "Молоко",
                quantity: "",
                note: "",
                checked: false,
              },
            ],
          },
        ],
      }),
    ).toBe(false);
    expect(persistNutritionShoppingList({ categories: [] })).toBe(false);
    expect(triggerSpy).not.toHaveBeenCalled();
  });

  it("data-03: після прогріву звичайні правки пишуться", () => {
    __setNutritionSqliteCacheForTests({});
    completeInitialPull();
    expect(
      persistNutritionShoppingList({
        categories: [
          {
            name: "Інше",
            items: [
              {
                id: "i1",
                name: "Молоко",
                quantity: "",
                note: "",
                checked: false,
              },
            ],
          },
        ],
      }),
    ).toBe(true);
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });

  it("normalizes the shopping-list document and sends it through dual-write", () => {
    __setNutritionSqliteCacheForTests({});
    completeInitialPull();
    persistNutritionShoppingList({
      categories: [
        {
          name: "Овочі",
          items: [
            {
              id: "i1",
              name: " Огірок ",
              quantity: "2 шт",
              note: "",
              checked: false,
            },
            {
              id: "i2",
              name: "",
              quantity: "skip",
              note: "",
              checked: false,
            },
          ],
        },
      ],
    });

    expect(triggerSpy).toHaveBeenCalledTimes(1);
    const [, next] = triggerSpy.mock.calls[0]!;
    const shoppingList = JSON.parse(
      next.shoppingList.dataJson as string,
    ) as unknown;
    expect(shoppingList).toEqual({
      categories: [
        {
          name: "Овочі",
          items: [
            {
              id: "i1",
              name: "Огірок",
              quantity: "2 шт",
              note: "",
              checked: false,
            },
          ],
        },
      ],
    });
  });

  it("still forwards to triggerNutritionDualWrite before the dual-write context is registered", () => {
    __setNutritionSqliteCacheForTests({});
    completeInitialPull();
    expect(persistNutritionShoppingList({ categories: [] })).toBe(true);
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });
});

describe("appendNutritionPantryEvent — W1-PANTRY-APPEND стадія 2", () => {
  it("triggers dual-write with the event appended to pantryEvents", () => {
    appendNutritionPantryEvent({
      id: null,
      pantryId: "home",
      itemId: null,
      itemKey: "рис",
      kind: "consume",
      deltaQty: -120,
      absQty: null,
      unit: "г",
      source: "meal_log",
      mealId: null,
    });
    expect(triggerSpy).toHaveBeenCalledTimes(1);
    const [prev, next] = triggerSpy.mock.calls[0]!;
    expect(prev.pantryEvents).toEqual([]);
    expect(next.pantryEvents).toHaveLength(1);
    expect(next.pantryEvents[0]).toMatchObject({
      kind: "consume",
      deltaQty: -120,
    });
  });

  it("still forwards to triggerNutritionDualWrite before the dual-write context is registered", () => {
    appendNutritionPantryEvent({
      id: null,
      pantryId: "home",
      itemId: null,
      itemKey: "рис",
      kind: "consume",
      deltaQty: -1,
      absQty: null,
      unit: "г",
      source: "meal_log",
      mealId: null,
    });
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });
});

describe("backfillNutritionPantryCheckpoints — один чекпойнт на позицію", () => {
  beforeEach(() => {
    __resetNutritionPantryBackfillForTests();
  });

  it("емітить 'initial' лише для позицій із відомою qty", () => {
    __setNutritionSqliteCacheForTests({
      pantries: [
        {
          id: "home",
          name: "Дім",
          text: "",
          items: [
            { name: "Рис", qty: 500, unit: "г", notes: null },
            { name: "Сіль", qty: null, unit: null, notes: null },
          ],
        },
      ],
    });
    backfillNutritionPantryCheckpoints();

    expect(triggerSpy).toHaveBeenCalledTimes(1);
    const [, next] = triggerSpy.mock.calls[0]!;
    expect(next.pantryEvents).toHaveLength(1);
    expect(next.pantryEvents[0]).toMatchObject({
      kind: "initial",
      absQty: 500,
      source: "backfill",
    });
  });

  it("повторний виклик у тій самій сесії — no-op (не дублює чекпойнт)", () => {
    __setNutritionSqliteCacheForTests({
      pantries: [
        {
          id: "home",
          name: "Дім",
          text: "",
          items: [{ name: "Рис", qty: 500, unit: "г", notes: null }],
        },
      ],
    });
    backfillNutritionPantryCheckpoints();
    backfillNutritionPantryCheckpoints();
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });

  it("однакова позиція → однаковий детермінований id (клієнт/сервер сходяться)", () => {
    __setNutritionSqliteCacheForTests({
      pantries: [
        {
          id: "home",
          name: "Дім",
          text: "",
          items: [{ name: "Рис", qty: 500, unit: "г", notes: null }],
        },
      ],
    });
    backfillNutritionPantryCheckpoints();
    const idFirst = triggerSpy.mock.calls[0]![1].pantryEvents[0].id as string;

    __resetNutritionPantryBackfillForTests();
    triggerSpy.mockClear();
    backfillNutritionPantryCheckpoints();
    const idSecond = triggerSpy.mock.calls[0]![1].pantryEvents[0].id as string;

    expect(idFirst).toBe(idSecond);
  });
});

// -------------------------------------------------------------------------
// Pure helpers (unchanged by tombstone — kept for regression coverage).
// -------------------------------------------------------------------------

describe("normalizeNutritionLog", () => {
  it("infers mealType from Ukrainian label", () => {
    const raw = {
      "2026-01-01": {
        meals: [{ id: "x", name: "Суп", label: "Обід", macros: { kcal: 100 } }],
      },
    };
    const out = normalizeNutritionLog(raw);
    expect(out["2026-01-01"]!.meals[0]!.mealType).toBe("lunch");
    expect(out["2026-01-01"]!.meals[0]!.macros.kcal).toBe(100);
  });

  it("keeps mealType when valid", () => {
    const out = normalizeNutritionLog({
      "2026-02-02": {
        meals: [
          {
            id: "a",
            name: "x",
            mealType: "dinner",
            label: "Вечеря",
            macros: {},
          },
        ],
      },
    });
    expect(out["2026-02-02"]!.meals[0]!.mealType).toBe("dinner");
  });
});

describe("normalizePantries", () => {
  it("filters non-object entries and invalid items", () => {
    const out = normalizePantries([
      null,
      "oops",
      { id: "a", name: "A", items: [null, { name: "" }, { name: "Хліб" }] },
      { items: [{ name: "Сир" }] },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]!.items.map((i) => i.name)).toEqual(["Хліб"]);
    expect(out[1]!.name).toBe("Комора");
    expect(out[1]!.id).toBeTruthy();
  });

  it("deduplicates pantry ids (re-assigns colliding ones)", () => {
    const out = normalizePantries([
      { id: "same", name: "A", items: [] },
      { id: "same", name: "B", items: [] },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]!.id).not.toBe(out[1]!.id);
  });

  it("returns empty array for non-array input", () => {
    expect(normalizePantries(null)).toEqual([]);
    expect(normalizePantries({})).toEqual([]);
    expect(normalizePantries("x")).toEqual([]);
  });
});
