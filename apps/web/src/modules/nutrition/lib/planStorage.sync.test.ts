// @vitest-environment jsdom
/**
 * Плани харчування в синк-сховищі (міграція 180): запис через dual-write,
 * читання з кешу, гейт першого pull, легасі-слот localStorage і одноразове
 * перенесення. Без SQLite: `triggerNutritionDualWrite` - шпигун, кеш - тестовий.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSqliteKVStore } from "@sergeant/shared";

const triggerSpy = vi.fn();

vi.mock("./sqliteWriter/index", async () => {
  const actual = await vi.importActual<typeof import("./sqliteWriter/index")>(
    "./sqliteWriter/index",
  );
  return {
    ...actual,
    triggerNutritionDualWrite: (...args: unknown[]) => triggerSpy(...args),
  };
});

import {
  NUTRITION_DAY_PLAN_KEY,
  NUTRITION_WEEK_PLAN_KEY,
  __resetPlanStorageForTests,
  loadDayPlan,
  loadWeekPlan,
  migrateLegacyPlans,
  saveDayPlan,
  saveWeekPlan,
} from "./planStorage";
import { __resetNutritionPlanStoreForTests } from "./nutritionPlanStore";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
} from "./sqliteReader";
import {
  __resetInitialPullStateForTests,
  markInitialPullComplete,
} from "../../../core/syncEngine/initialPullState";
import * as kvStoreBoot from "../../../core/db/kvStoreBoot";
import type { NutritionDualWriteState } from "./sqliteWriter/diff";

const PLAN = {
  meals: [{ type: "breakfast", title: "Вівсянка", kcal: 420 }],
  totalKcal: 420,
};

function lastNext(): NutritionDualWriteState {
  const call = triggerSpy.mock.calls.at(-1);
  return call![1] as NutritionDualWriteState;
}

beforeEach(() => {
  localStorage.clear();
  triggerSpy.mockReset();
  clearNutritionSqliteCache();
  __resetNutritionPlanStoreForTests();
  __resetPlanStorageForTests();
  __resetInitialPullStateForTests();
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 10, 29, 12, 0, 0)); // 2026-11-29, неділя
});
afterEach(() => {
  vi.useRealTimers();
});

describe("плани в синк-сховищі: гейт відкритий", () => {
  beforeEach(() => {
    __setNutritionSqliteCacheForTests({});
    markInitialPullComplete("user-1", {});
  });

  it("денний план пишеться через dual-write з device-local ключем дня", () => {
    const savedAt = saveDayPlan(PLAN);
    expect(savedAt).toBe(Date.now());
    expect(triggerSpy).toHaveBeenCalledTimes(1);
    const day = lastNext().plans?.find((p) => p.kind === "day");
    expect(day?.planKey).toBe("2026-11-29");
    expect(JSON.parse(day!.dataJson)).toEqual({ plan: PLAN, savedAt });
    // легасі-слот не створюється
    expect(localStorage.getItem(NUTRITION_DAY_PLAN_KEY)).toBeNull();
  });

  it("читання одразу після запису бачить план (read-your-write, кеш ще старий)", () => {
    saveDayPlan(PLAN);
    expect(loadDayPlan()).toMatchObject({ plan: PLAN, dayKey: "2026-11-29" });
  });

  it("тижневий план: ключ - понеділок тижня пристрою, plan і raw одним документом", () => {
    saveWeekPlan({ days: [{ day: "Пн" }] }, "сирий");
    const week = lastNext().plans?.find((p) => p.kind === "week");
    expect(week?.planKey).toBe("2026-11-23");
    // `raw` поруч зі структурою не зберігається (подвоював би документ).
    expect(JSON.parse(week!.dataJson)).toMatchObject({
      plan: { days: [{ day: "Пн" }] },
      raw: "",
    });
    expect(loadWeekPlan()).toMatchObject({ raw: "", weekKey: "2026-11-23" });
    saveWeekPlan(null, "лише текст");
    expect(
      JSON.parse(lastNext().plans!.find((p) => p.kind === "week")!.dataJson)
        .raw,
    ).toBe("лише текст");
  });

  it("повторний запис такого самого плану нічого не пише і не омолоджує savedAt", () => {
    const first = saveDayPlan(PLAN);
    vi.setSystemTime(new Date(2026, 10, 29, 13, 0, 0));
    const second = saveDayPlan({ ...PLAN });
    expect(second).toBe(first);
    expect(triggerSpy).toHaveBeenCalledTimes(1);
  });

  it("очищення плану пишеться порожнім документом (їде в синк), читання дає null", () => {
    saveDayPlan(PLAN);
    saveDayPlan(null);
    expect(triggerSpy).toHaveBeenCalledTimes(2);
    const doc = JSON.parse(
      lastNext().plans!.find((p) => p.kind === "day")!.dataJson,
    );
    expect(doc.plan).toBeNull();
    expect(loadDayPlan()).toBeNull();
  });

  it("очищення, коли плану й так немає, нічого не пише", () => {
    expect(saveDayPlan(null)).toBeNull();
    saveWeekPlan(null, "");
    expect(triggerSpy).not.toHaveBeenCalled();
  });

  it("план з іншого пристрою (рядок у кеші) читається з ключем дня", () => {
    __setNutritionSqliteCacheForTests({
      plans: {
        day: {
          planKey: "2026-11-28",
          dataJson: JSON.stringify({ plan: PLAN, savedAt: 123 }),
        },
        week: null,
      },
    });
    expect(loadDayPlan()).toEqual({
      plan: PLAN,
      savedAt: 123,
      dayKey: "2026-11-28",
    });
  });

  it("той самий документ у кеші - той самий обʼєкт (хук не перемальовується)", () => {
    __setNutritionSqliteCacheForTests({
      plans: {
        day: {
          planKey: "2026-11-28",
          dataJson: JSON.stringify({ plan: PLAN, savedAt: 123 }),
        },
        week: null,
      },
    });
    expect(loadDayPlan()).toBe(loadDayPlan());
  });
});

describe("плани: гейт закритий і легасі-слот", () => {
  it("кеш не прогрітий: план лишається в легасі-слоті, dual-write не викликається", () => {
    saveDayPlan(PLAN);
    expect(triggerSpy).not.toHaveBeenCalled();
    expect(localStorage.getItem(NUTRITION_DAY_PLAN_KEY)).not.toBeNull();
    expect(loadDayPlan()?.plan).toEqual(PLAN);
  });

  it("новий пристрій до першого pull: запис не затирає серверний, іде в слот", () => {
    __setNutritionSqliteCacheForTests({}); // прогрітий, але без рядка й без pull
    saveWeekPlan(null, "текст");
    expect(triggerSpy).not.toHaveBeenCalled();
    expect(localStorage.getItem(NUTRITION_WEEK_PLAN_KEY)).not.toBeNull();
  });

  it("migrateLegacyPlans переносить легасі-плани, коли гейт відкрився, і прибирає слот", () => {
    localStorage.setItem(
      NUTRITION_DAY_PLAN_KEY,
      JSON.stringify({
        plan: PLAN,
        savedAt: new Date(2026, 10, 27, 9, 0, 0).getTime(),
      }),
    );
    localStorage.setItem(
      NUTRITION_WEEK_PLAN_KEY,
      JSON.stringify({
        plan: null,
        raw: "тиждень",
        savedAt: new Date(2026, 10, 25, 9, 0, 0).getTime(),
      }),
    );
    __setNutritionSqliteCacheForTests({});
    migrateLegacyPlans();
    expect(triggerSpy).not.toHaveBeenCalled(); // pull ще не завершено
    expect(localStorage.getItem(NUTRITION_DAY_PLAN_KEY)).not.toBeNull();

    markInitialPullComplete("user-1", {});
    migrateLegacyPlans();
    // Кеш у тесті не оновлюється (dual-write - шпигун), тож кожен виклик несе
    // лише свій план: збираємо їх з усіх викликів.
    const plans = triggerSpy.mock.calls.flatMap(
      (c) => (c[1] as NutritionDualWriteState).plans ?? [],
    );
    // мітка запису в синк = коли план згенеровано, а не момент перенесення
    expect(plans.find((p) => p.kind === "day")?.clientTs).toBe(
      new Date(2026, 10, 27, 9, 0, 0).toISOString(),
    );
    // ключі виводяться з savedAt годинником пристрою
    expect(plans.find((p) => p.kind === "day")?.planKey).toBe("2026-11-27");
    expect(plans.find((p) => p.kind === "week")?.planKey).toBe("2026-11-23");
    // dual-write асинхронний: до підтвердження слот лишається запасним, а
    // повторний виклик не пише той самий план вдруге
    expect(localStorage.getItem(NUTRITION_DAY_PLAN_KEY)).not.toBeNull();
    expect(localStorage.getItem(NUTRITION_WEEK_PLAN_KEY)).not.toBeNull();
    const writes = triggerSpy.mock.calls.length;
    migrateLegacyPlans();
    migrateLegacyPlans();
    expect(triggerSpy.mock.calls.length).toBe(writes);
    // кеш підтвердив рядки (dual-write дійшов) - слот стирається, нових записів нема
    __setNutritionSqliteCacheForTests({
      plans: {
        day: {
          planKey: "2026-11-27",
          dataJson: JSON.stringify({
            plan: PLAN,
            savedAt: new Date(2026, 10, 27, 9, 0, 0).getTime(),
          }),
        },
        week: {
          planKey: "2026-11-23",
          dataJson: JSON.stringify({
            plan: null,
            raw: "тиждень",
            savedAt: new Date(2026, 10, 25, 9, 0, 0).getTime(),
          }),
        },
      },
    });
    migrateLegacyPlans();
    expect(localStorage.getItem(NUTRITION_DAY_PLAN_KEY)).toBeNull();
    expect(localStorage.getItem(NUTRITION_WEEK_PLAN_KEY)).toBeNull();
    expect(triggerSpy.mock.calls.length).toBe(writes);
  });

  it("dual-write не дійшов до бази: слот лишається, і наступний тік кеша повторює запис", () => {
    markInitialPullComplete("user-1", {});
    localStorage.setItem(
      NUTRITION_DAY_PLAN_KEY,
      JSON.stringify({ plan: PLAN, savedAt: 5000 }),
    );
    __setNutritionSqliteCacheForTests({});
    migrateLegacyPlans();
    expect(triggerSpy).toHaveBeenCalledTimes(1);
    // кеш оновився, але рядка плану в ньому немає (запис упав)
    __setNutritionSqliteCacheForTests({});
    migrateLegacyPlans();
    expect(localStorage.getItem(NUTRITION_DAY_PLAN_KEY)).not.toBeNull();
    expect(triggerSpy).toHaveBeenCalledTimes(2);
  });

  it("dual-write стабільно падає: перенесення має межу повторів, слот не губиться", () => {
    markInitialPullComplete("user-1", {});
    localStorage.setItem(
      NUTRITION_DAY_PLAN_KEY,
      JSON.stringify({ plan: PLAN, savedAt: 5000 }),
    );
    for (let i = 0; i < 10; i += 1) {
      __setNutritionSqliteCacheForTests({});
      migrateLegacyPlans();
    }
    expect(triggerSpy).toHaveBeenCalledTimes(3);
    expect(localStorage.getItem(NUTRITION_DAY_PLAN_KEY)).not.toBeNull();
  });

  it("легасі, старіший за серверний план, не перезаписує його і просто прибирається", () => {
    markInitialPullComplete("user-1", {});
    __setNutritionSqliteCacheForTests({
      plans: {
        day: {
          planKey: "2026-11-29",
          dataJson: JSON.stringify({ plan: PLAN, savedAt: 2000 }),
        },
        week: null,
      },
    });
    localStorage.setItem(
      NUTRITION_DAY_PLAN_KEY,
      JSON.stringify({ plan: { meals: [{ title: "старе" }] }, savedAt: 1000 }),
    );
    migrateLegacyPlans();
    expect(triggerSpy).not.toHaveBeenCalled();
    expect(localStorage.getItem(NUTRITION_DAY_PLAN_KEY)).toBeNull();
    expect(loadDayPlan()?.plan).toEqual(PLAN);
  });

  it("читання бере новіший з двох джерел (легасі новіший за кеш)", () => {
    __setNutritionSqliteCacheForTests({
      plans: {
        day: {
          planKey: "2026-11-29",
          dataJson: JSON.stringify({ plan: PLAN, savedAt: 1000 }),
        },
        week: null,
      },
    });
    const newer = { meals: [{ title: "новіше" }] };
    localStorage.setItem(
      NUTRITION_DAY_PLAN_KEY,
      JSON.stringify({ plan: newer, savedAt: 2000 }),
    );
    expect(loadDayPlan()?.plan).toEqual(newer);
  });
});

describe("плани: фізичний легасі-слот після запуску SQLite KV", () => {
  function activateSqliteKv() {
    const sqlite = createSqliteKVStore({
      boot: { loaded: true, warmCache: new Map() },
      sqlite: { upsert: vi.fn(), remove: vi.fn() },
    });
    vi.spyOn(kvStoreBoot, "getActiveSqliteKvStore").mockReturnValue(sqlite);
    return sqlite;
  }

  afterEach(() => vi.restoreAllMocks());

  it("одразу читає записаний до першого pull план за активного SQLite KV", () => {
    const sqlite = activateSqliteKv();
    __setNutritionSqliteCacheForTests({});

    const savedAt = saveDayPlan(PLAN);

    expect(savedAt).toBe(Date.now());
    expect(triggerSpy).not.toHaveBeenCalled();
    expect(sqlite.getString(NUTRITION_DAY_PLAN_KEY)).toBeNull();
    expect(JSON.parse(localStorage.getItem(NUTRITION_DAY_PLAN_KEY)!)).toEqual({
      plan: PLAN,
      savedAt,
    });
    expect(loadDayPlan()).toEqual({ plan: PLAN, savedAt, dayKey: null });
  });

  it.each([
    { rawAt: 20, routedAt: 10, expected: "raw" },
    { rawAt: 10, routedAt: 20, expected: "routed" },
    { rawAt: 20, routedAt: 20, expected: "routed" },
  ])(
    "зіставляє дату фізичної копії $rawAt з датою KV $routedAt",
    ({ rawAt, routedAt, expected }) => {
      const sqlite = activateSqliteKv();
      const raw = { plan: { ...PLAN, note: "raw" }, savedAt: rawAt };
      const routed = { plan: { ...PLAN, note: "routed" }, savedAt: routedAt };
      localStorage.setItem(NUTRITION_DAY_PLAN_KEY, JSON.stringify(raw));
      sqlite.setString(NUTRITION_DAY_PLAN_KEY, JSON.stringify(routed));

      expect(loadDayPlan()?.plan.note).toBe(expected);
    },
  );

  it("читає валідну копію KV, якщо фізичний слот пошкоджено", () => {
    const sqlite = activateSqliteKv();
    localStorage.setItem(NUTRITION_DAY_PLAN_KEY, "{");
    sqlite.setString(
      NUTRITION_DAY_PLAN_KEY,
      JSON.stringify({ plan: PLAN, savedAt: 10 }),
    );

    expect(loadDayPlan()?.plan).toEqual(PLAN);
  });

  it("застосовує новішу фізичну мітку очищення та прибирає обидві копії після підтвердження", () => {
    const sqlite = activateSqliteKv();
    __setNutritionSqliteCacheForTests({});
    const cleared = { plan: null, savedAt: Date.now() };
    const dataJson = JSON.stringify(cleared);
    localStorage.setItem(NUTRITION_DAY_PLAN_KEY, dataJson);
    sqlite.setString(
      NUTRITION_DAY_PLAN_KEY,
      JSON.stringify({ plan: PLAN, savedAt: 10 }),
    );

    expect(loadDayPlan()).toBeNull();
    markInitialPullComplete("user-1", {});
    migrateLegacyPlans();
    const saved = lastNext().plans?.find((plan) => plan.kind === "day");
    expect(saved?.dataJson).toBe(dataJson);
    expect(localStorage.getItem(NUTRITION_DAY_PLAN_KEY)).toBe(dataJson);

    __setNutritionSqliteCacheForTests({
      plans: { day: { planKey: null, dataJson }, week: null },
    });
    migrateLegacyPlans();

    expect(localStorage.getItem(NUTRITION_DAY_PLAN_KEY)).toBeNull();
    expect(sqlite.getString(NUTRITION_DAY_PLAN_KEY)).toBeNull();
    expect(loadDayPlan()).toBeNull();
  });
});

describe("плани: очищення при закритому гейті не воскресає", () => {
  it("кеш не прогрітий: очищення лягає в слот міткою, а коли рядок зʼявився - застосовується в сховищі", () => {
    saveDayPlan(null); // кеш холодний, плану в слоті немає
    expect(triggerSpy).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(NUTRITION_DAY_PLAN_KEY)!).plan).toBe(
      null,
    );
    // кеш прогрівся і приніс СТАРИЙ рядок плану: очищення новіше, план прихований
    __setNutritionSqliteCacheForTests({
      plans: {
        day: {
          planKey: "2026-11-01",
          dataJson: JSON.stringify({ plan: PLAN, savedAt: 1000 }),
        },
        week: null,
      },
    });
    markInitialPullComplete("user-1", {});
    expect(loadDayPlan()).toBeNull();
    migrateLegacyPlans();
    const written = triggerSpy.mock.calls.flatMap(
      (c) => (c[1] as NutritionDualWriteState).plans ?? [],
    );
    expect(JSON.parse(written[0]!.dataJson).plan).toBeNull();
    // слот лишається запасним, доки сховище не підтвердило запис
    expect(localStorage.getItem(NUTRITION_DAY_PLAN_KEY)).not.toBeNull();
  });

  it("очищення в прогрітому кеші без рядка просто прибирає слот", () => {
    __setNutritionSqliteCacheForTests({}); // прогрітий, рядка немає, pull не завершено
    localStorage.setItem(
      NUTRITION_DAY_PLAN_KEY,
      JSON.stringify({ plan: PLAN, savedAt: 1 }),
    );
    saveDayPlan(null);
    expect(localStorage.getItem(NUTRITION_DAY_PLAN_KEY)).toBeNull();
  });
});

describe("плани: відновлення з бекапу і розмір документа", () => {
  beforeEach(() => {
    __setNutritionSqliteCacheForTests({});
    markInitialPullComplete("user-1", {});
  });

  it("savedAt з файлу лягає в документ", () => {
    const fileSavedAt = new Date(2026, 9, 1, 8, 0, 0).getTime();
    expect(saveDayPlan(PLAN, { savedAt: fileSavedAt })).toBe(fileSavedAt);
    expect(loadDayPlan()?.savedAt).toBe(fileSavedAt);
  });

  it("тижневий документ не несе raw, коли є структура", () => {
    saveWeekPlan({ days: [{ day: "Пн" }] }, "x".repeat(50_000));
    const doc = lastNext().plans!.find((p) => p.kind === "week")!.dataJson;
    expect(doc.length).toBeLessThan(1000);
  });
});
