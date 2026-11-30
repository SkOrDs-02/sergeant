// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { useNutritionPlanState } from "./useNutritionPlanState";
import {
  NUTRITION_DAY_PLAN_KEY,
  __resetPlanStorageForTests,
  loadDayPlan,
  loadWeekPlan,
} from "../lib/planStorage";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
} from "../lib/sqliteReader";
import { notifyNutritionSqliteCacheRefresh } from "../lib/sqliteReadGate";
import { __resetNutritionPlanStoreForTests } from "../lib/nutritionPlanStore";
import * as writer from "../lib/sqliteWriter/index";
import {
  __resetInitialPullStateForTests,
  markInitialPullComplete,
} from "../../../core/syncEngine/initialPullState";

const PLAN = {
  meals: [{ type: "lunch", title: "Гречка з куркою", kcal: 610 }],
  totalKcal: 610,
};

describe("useNutritionPlanState", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("починає з порожнього стану, коли в сховищі нічого немає", () => {
    const { result } = renderHook(() => useNutritionPlanState());
    expect(result.current.dayPlan).toBeNull();
    expect(result.current.weekPlan).toBeNull();
    expect(result.current.weekPlanRaw).toBe("");
  });

  it("повертає денний план після перемонтування — власне репорт тестера", () => {
    // Перемонтування тут моделює і закриття застосунку, і перехід
    // «Хаб → Харчування»: `/nutrition/*` — lazy-роут, тож `NutritionApp`
    // розмонтовується в обох випадках однаково.
    const first = renderHook(() => useNutritionPlanState());
    act(() => {
      first.result.current.setDayPlan(PLAN);
    });
    first.unmount();

    const second = renderHook(() => useNutritionPlanState());
    expect(second.result.current.dayPlan).toEqual(PLAN);
  });

  it("повертає тижневий план; сирий текст не зберігається поруч зі структурою", () => {
    const weekPlan = { days: [{ day: "Пн", meals: [] }] };
    const first = renderHook(() => useNutritionPlanState());
    act(() => {
      first.result.current.setWeekPlan(weekPlan);
      first.result.current.setWeekPlanRaw("сирий текст");
    });
    first.unmount();

    const second = renderHook(() => useNutritionPlanState());
    expect(second.result.current.weekPlan).toEqual(weekPlan);
    expect(second.result.current.weekPlanRaw).toBe("");
  });

  it("НЕ затирає збережений план на першому рендері", () => {
    // Регресійний пін на причину, через яку тут lazy-`useState`, а не
    // гідрація в ефекті: ефект запису відпрацював би раніше за гідрацію і
    // зніс би збережений план початковим `null`.
    const first = renderHook(() => useNutritionPlanState());
    act(() => {
      first.result.current.setDayPlan(PLAN);
    });
    first.unmount();

    renderHook(() => useNutritionPlanState()).unmount();

    const third = renderHook(() => useNutritionPlanState());
    expect(third.result.current.dayPlan).toEqual(PLAN);
  });

  it("не «омолоджує» savedAt денного плану на перемонтуванні", () => {
    // Перемонтування — не генерація. Якби ефект запису відпрацював на маунті,
    // `savedAt` ставав би часом останнього відкриття модуля, і мітка, заради
    // якої вона й існує (показати, коли план згенеровано), брехала б.
    //
    // Годинник підмінено навмисно: без цього обидва записи впали б в одну
    // мілісекунду і тест проходив би вхолосту, нічого не доводячи.
    const first = renderHook(() => useNutritionPlanState());
    act(() => {
      first.result.current.setDayPlan(PLAN);
    });
    first.unmount();
    const savedAt = loadDayPlan()?.savedAt;

    const clock = vi
      .spyOn(Date, "now")
      .mockReturnValue((savedAt ?? 0) + 60_000);
    renderHook(() => useNutritionPlanState()).unmount();
    clock.mockRestore();

    expect(loadDayPlan()?.savedAt).toBe(savedAt);
  });

  it("не «омолоджує» savedAt тижневого плану на перемонтуванні", () => {
    const first = renderHook(() => useNutritionPlanState());
    act(() => {
      first.result.current.setWeekPlan({ days: [{ day: "Пн" }] });
    });
    first.unmount();
    const savedAt = loadWeekPlan()?.savedAt;

    const clock = vi
      .spyOn(Date, "now")
      .mockReturnValue((savedAt ?? 0) + 60_000);
    renderHook(() => useNutritionPlanState()).unmount();
    clock.mockRestore();

    expect(loadWeekPlan()?.savedAt).toBe(savedAt);
  });

  it("прибирає план зі сховища, коли його знято", () => {
    const first = renderHook(() => useNutritionPlanState());
    act(() => {
      first.result.current.setDayPlan(PLAN);
    });
    act(() => {
      first.result.current.setDayPlan(null);
    });
    first.unmount();

    const second = renderHook(() => useNutritionPlanState());
    expect(second.result.current.dayPlan).toBeNull();
  });

  describe("крос-девайс (синк-сховище)", () => {
    beforeEach(() => {
      clearNutritionSqliteCache();
      __resetNutritionPlanStoreForTests();
      __resetPlanStorageForTests();
      __resetInitialPullStateForTests();
      vi.restoreAllMocks();
    });

    it("план, що приїхав з іншого пристрою (pull -> тік кеша), зʼявляється без перезавантаження і нічого не пише", () => {
      const trigger = vi.spyOn(writer, "triggerNutritionDualWrite");
      __setNutritionSqliteCacheForTests({});
      markInitialPullComplete("user-1", {});
      const { result } = renderHook(() => useNutritionPlanState());
      expect(result.current.dayPlan).toBeNull();

      act(() => {
        __setNutritionSqliteCacheForTests({
          plans: {
            day: {
              planKey: "2026-11-29",
              dataJson: JSON.stringify({ plan: PLAN, savedAt: 777 }),
            },
            week: null,
          },
        });
        notifyNutritionSqliteCacheRefresh();
      });

      expect(result.current.dayPlan).toEqual(PLAN);
      expect(result.current.dayPlanSavedAt).toBe(777);
      // гідрація не створює ні нового savedAt, ні sync-оп-а
      expect(trigger).not.toHaveBeenCalled();
      expect(loadDayPlan()?.savedAt).toBe(777);
    });

    it("легасі-слот переноситься в сховище при монтуванні, коли гейт відкритий", () => {
      const trigger = vi
        .spyOn(writer, "triggerNutritionDualWrite")
        .mockImplementation(() => undefined);
      localStorage.setItem(
        NUTRITION_DAY_PLAN_KEY,
        JSON.stringify({ plan: PLAN, savedAt: 1700000000000 }),
      );
      __setNutritionSqliteCacheForTests({});
      markInitialPullComplete("user-1", {});
      renderHook(() => useNutritionPlanState());
      expect(trigger).toHaveBeenCalledTimes(1);
      // слот лишається запасним, доки сховище не підтвердило запис
      expect(localStorage.getItem(NUTRITION_DAY_PLAN_KEY)).not.toBeNull();
    });
    it("гейт відкрився ПІСЛЯ маунту без жодного тіку кеша: легасі-план переноситься сам", () => {
      const trigger = vi
        .spyOn(writer, "triggerNutritionDualWrite")
        .mockImplementation(() => undefined);
      localStorage.setItem(
        NUTRITION_DAY_PLAN_KEY,
        JSON.stringify({ plan: PLAN, savedAt: 1700000000000 }),
      );
      __setNutritionSqliteCacheForTests({}); // прогрітий, pull ще не завершено
      renderHook(() => useNutritionPlanState());
      expect(trigger).not.toHaveBeenCalled();
      expect(localStorage.getItem(NUTRITION_DAY_PLAN_KEY)).not.toBeNull();

      act(() => {
        markInitialPullComplete("user-1", {});
      });
      expect(trigger).toHaveBeenCalledTimes(1);
      // слот лишається запасним, доки сховище не підтвердило запис
      expect(localStorage.getItem(NUTRITION_DAY_PLAN_KEY)).not.toBeNull();
    });
  });
});
