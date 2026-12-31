// @vitest-environment jsdom
/**
 * Last validated: 2026-11-29
 * Status: Active
 * AI-потоки Їжі: збереження плану в onSuccess, скасування, лічильник busy,
 * paywall на 429, часткова перегенерація без потрібної страви.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UseNutritionRemoteActionsParams } from "./useNutritionRemoteActions";

vi.mock("@shared/api", async () => {
  const actual =
    await vi.importActual<typeof import("@shared/api")>("@shared/api");
  return {
    ...actual,
    nutritionApi: {
      recommendRecipes: vi.fn(),
      weekPlan: vi.fn(),
      dayPlan: vi.fn(),
      shoppingList: vi.fn(),
    },
  };
});
vi.mock("../../../core/access/useCanUse", async () => {
  const actual = await vi.importActual<
    typeof import("../../../core/access/useCanUse")
  >("../../../core/access/useCanUse");
  return {
    ...actual,
    useCanUse: () => () => null,
    useAccessGuard: () => (_feature: unknown, run: () => void) => run(),
  };
});
vi.mock("../lib/recipeCache.js", () => ({ writeRecipeCache: vi.fn() }));
vi.mock("@shared/lib/adapters/haptic", () => ({ hapticSuccess: vi.fn() }));

import { useNutritionRemoteActions } from "./useNutritionRemoteActions";
import { ApiError, nutritionApi } from "@shared/api";
import {
  cancelAiRequest,
  subscribeAiQuotaExceeded,
} from "../lib/aiRequestControl";
import { loadDayPlan, loadWeekPlan, saveDayPlan } from "../lib/planStorage";

type MockFn = ReturnType<typeof vi.fn>;
const apiRecipes = nutritionApi.recommendRecipes as unknown as MockFn;
const apiWeek = nutritionApi.weekPlan as unknown as MockFn;
const apiDay = nutritionApi.dayPlan as unknown as MockFn;
const apiShopping = nutritionApi.shoppingList as unknown as MockFn;

function wrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return function W({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  };
}

function harness(overrides: Partial<UseNutritionRemoteActionsParams> = {}) {
  const spies = {
    setBusy: vi.fn(),
    setErr: vi.fn(),
    setStatusText: vi.fn(),
    setRecipes: vi.fn(),
    setRecipesRaw: vi.fn(),
    setRecipesTried: vi.fn(),
    setWeekPlan: vi.fn(),
    setWeekPlanRaw: vi.fn(),
    setWeekPlanBusy: vi.fn(),
    setDayPlan: vi.fn(),
    setDayPlanBusy: vi.fn(),
    setShoppingBusy: vi.fn(),
    setGeneratedList: vi.fn(),
  };
  const params: UseNutritionRemoteActionsParams = {
    setBusy: spies.setBusy,
    setErr: spies.setErr,
    setStatusText: spies.setStatusText,
    setDenial: vi.fn(),
    pantry: {
      effectiveItems: [{ name: "яйця", qty: 10, unit: "шт", notes: null }],
    },
    prefs: {
      goal: "balanced",
      servings: 2,
      timeMinutes: 30,
      exclude: "",
      dailyTargetKcal: 2000,
      dailyTargetProtein_g: 120,
      dailyTargetFat_g: 70,
      dailyTargetCarbs_g: 200,
      trainingDayProteinEnabled: false,
    },
    recipes: [{ id: "old", title: "Старий" }] as never,
    setRecipes: spies.setRecipes,
    setRecipesRaw: spies.setRecipesRaw,
    setRecipesTried: spies.setRecipesTried,
    recipeCacheKey: "k",
    weekPlan: { days: [{ label: "Пн", note: "", meals: ["x"] }] } as never,
    setWeekPlan: spies.setWeekPlan,
    weekPlanRaw: "raw",
    setWeekPlanRaw: spies.setWeekPlanRaw,
    setWeekPlanBusy: spies.setWeekPlanBusy,
    setDayPlan: spies.setDayPlan,
    setDayPlanBusy: spies.setDayPlanBusy,
    log: {
      nutritionLog: {},
      getActiveDate: () => "2025-01-01",
      handleAddMeal: vi.fn(() => "2025-01-01"),
    },
    shopping: { setGeneratedList: spies.setGeneratedList },
    setShoppingBusy: spies.setShoppingBusy,
    ...overrides,
  };
  const hook = renderHook(
    (p: UseNutritionRemoteActionsParams) => useNutritionRemoteActions(p),
    { wrapper: wrapper(), initialProps: params },
  );
  return { ...hook, spies };
}

const lunch = (name: string, kcal = 400) => ({
  type: "lunch",
  label: "Обід",
  name,
  description: "",
  ingredients: [],
  kcal,
  protein_g: 10,
  fat_g: 10,
  carbs_g: 10,
});
const breakfast = {
  type: "breakfast",
  label: "Сніданок",
  name: "Омлет",
  description: "",
  ingredients: [],
  kcal: 300,
  protein_g: 10,
  fat_g: 10,
  carbs_g: 10,
};

function quotaError(path: string) {
  return new ApiError({
    kind: "http",
    status: 429,
    message: "HTTP 429",
    url: `https://api.test/api/nutrition/${path}`,
    body: { code: "AI_QUOTA", error: "Тижневий ліміт" },
  });
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});

describe("денний план: збереження і часткова перегенерація", () => {
  it("зберігає план у сховище прямо в onSuccess (без змонтованого ефекту)", async () => {
    apiDay.mockResolvedValueOnce({ plan: { meals: [breakfast], note: "" } });
    const { result, spies, unmount } = harness();
    // Користувач вийшов з модуля, поки запит ішов.
    act(() => result.current.fetchDayPlan(null));
    unmount();
    await waitFor(() => expect(loadDayPlan()?.plan.meals?.length).toBe(1));
    expect(spies.setDayPlan).toBeDefined();
  });

  it("часткова заміна зливає з планом зі сховища на тому ж місці", async () => {
    saveDayPlan({
      meals: [breakfast, lunch("СТАРИЙ", 999)],
      totalKcal: 1299,
    } as never);
    apiDay.mockResolvedValueOnce({
      plan: { meals: [lunch("Новий суп", 400)], note: "" },
    });
    const { result } = harness();
    act(() => result.current.fetchDayPlan("lunch"));
    await waitFor(() =>
      expect(
        (loadDayPlan()?.plan.meals as { name: string }[] | undefined)?.map(
          (m) => m.name,
        ),
      ).toEqual(["Омлет", "Новий суп"]),
    );
    expect(loadDayPlan()?.plan.totalKcal).toBe(700);
  });

  it("модель не повернула страву потрібного типу: план лишається, є помилка", async () => {
    saveDayPlan({ meals: [breakfast, lunch("Мій обід")] } as never);
    apiDay.mockResolvedValueOnce({ plan: { meals: [breakfast], note: "" } });
    const { result, spies } = harness();
    act(() => result.current.fetchDayPlan("lunch"));
    await waitFor(() =>
      expect(spies.setErr).toHaveBeenLastCalledWith(
        expect.stringContaining("Обід"),
      ),
    );
    expect(spies.setDayPlan).not.toHaveBeenCalled();
    expect(
      (loadDayPlan()?.plan.meals as { name: string }[] | undefined)?.map(
        (m) => m.name,
      ),
    ).toEqual(["Омлет", "Мій обід"]);
  });
});

describe("тижневий план і рецепти", () => {
  it("тижневий план пишеться у сховище в onSuccess", async () => {
    apiWeek.mockResolvedValueOnce({
      plan: {
        days: [{ label: "Вт", note: "", meals: ["a"] }],
        shoppingList: [],
      },
      rawText: "r",
    });
    const { result, unmount } = harness();
    act(() => result.current.fetchWeekPlan());
    unmount();
    // `raw` поруч зі структурою не зберігається (плани в синку, ліміт документа).
    await waitFor(() => expect(loadWeekPlan()?.plan?.days).toHaveLength(1));
    expect(loadWeekPlan()?.raw).toBe("");
  });

  it("нова генерація рецептів не стирає попередні до відповіді", async () => {
    const d = deferred<unknown>();
    apiRecipes.mockReturnValueOnce(d.promise);
    const { result, spies } = harness();
    act(() => result.current.recommendRecipes());
    await waitFor(() => expect(apiRecipes).toHaveBeenCalled());
    expect(spies.setRecipes).not.toHaveBeenCalled();
    d.reject(new Error("мережа"));
    await waitFor(() =>
      expect(spies.setErr).toHaveBeenLastCalledWith("мережа"),
    );
    expect(spies.setRecipes).not.toHaveBeenCalled();
  });
});

describe("busy і скасування", () => {
  it("busy гасне лише коли завершились ВСІ запити одного типу", async () => {
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    apiDay
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { result, spies } = harness();
    act(() => {
      result.current.fetchDayPlan(null);
      result.current.fetchDayPlan(null);
    });
    await waitFor(() => expect(apiDay).toHaveBeenCalledTimes(2));
    first.resolve({ plan: { meals: [breakfast], note: "" } });
    await waitFor(() => expect(first.promise).resolves.toBeDefined());
    await act(async () => {
      await Promise.resolve();
    });
    expect(spies.setDayPlanBusy).not.toHaveBeenCalledWith(false);
    second.resolve({ plan: { meals: [breakfast], note: "" } });
    await waitFor(() =>
      expect(spies.setDayPlanBusy).toHaveBeenLastCalledWith(false),
    );
  });

  it("«Скасувати»: busy гасне одразу, відповідь ігнорується без помилки", async () => {
    const d = deferred<unknown>();
    apiDay.mockReturnValueOnce(d.promise);
    const { result, spies } = harness();
    act(() => result.current.fetchDayPlan(null));
    await waitFor(() =>
      expect(spies.setDayPlanBusy).toHaveBeenCalledWith(true),
    );
    act(() => cancelAiRequest("dayPlan"));
    expect(spies.setDayPlanBusy).toHaveBeenLastCalledWith(false);
    d.resolve({ plan: { meals: [breakfast], note: "" } });
    await act(async () => {
      await d.promise;
      await Promise.resolve();
    });
    expect(spies.setDayPlan).not.toHaveBeenCalled();
    expect(loadDayPlan()).toBeNull();
    expect(spies.setErr).not.toHaveBeenCalledWith(expect.stringMatching(/\S/));
  });

  it("скасований запит, що впав, не показує помилку", async () => {
    const d = deferred<unknown>();
    apiRecipes.mockReturnValueOnce(d.promise);
    const { result, spies } = harness();
    act(() => result.current.recommendRecipes());
    await waitFor(() => expect(spies.setBusy).toHaveBeenCalledWith(true));
    act(() => cancelAiRequest("recipes"));
    expect(spies.setBusy).toHaveBeenLastCalledWith(false);
    expect(spies.setStatusText).toHaveBeenLastCalledWith("");
    d.reject(new Error("мережа"));
    await act(async () => {
      await d.promise.catch(() => {});
    });
    expect(spies.setErr).not.toHaveBeenCalledWith("мережа");
  });
});

describe("paywall на 429 AI_QUOTA", () => {
  it.each([
    [
      "денний план",
      () => apiDay,
      (r: ReturnType<typeof harness>) => r.result.current.fetchDayPlan(null),
    ],
    [
      "тижневий план",
      () => apiWeek,
      (r: ReturnType<typeof harness>) => r.result.current.fetchWeekPlan(),
    ],
    [
      "рецепти",
      () => apiRecipes,
      (r: ReturnType<typeof harness>) => r.result.current.recommendRecipes(),
    ],
    [
      "список покупок",
      () => apiShopping,
      (r: ReturnType<typeof harness>) =>
        r.result.current.generateShoppingList("recipes"),
    ],
  ])("%s: 429 відкриває paywall", async (_name, api, run) => {
    api().mockRejectedValueOnce(quotaError("x"));
    const listener = vi.fn();
    const off = subscribeAiQuotaExceeded(listener);
    const h = harness();
    act(() => run(h));
    await waitFor(() => expect(listener).toHaveBeenCalledTimes(1));
    off();
  });

  it("інша помилка paywall не відкриває", async () => {
    apiDay.mockRejectedValueOnce(new Error("boom"));
    const listener = vi.fn();
    const off = subscribeAiQuotaExceeded(listener);
    const h = harness();
    act(() => h.result.current.fetchDayPlan(null));
    await waitFor(() =>
      expect(h.spies.setErr).toHaveBeenLastCalledWith("boom"),
    );
    expect(listener).not.toHaveBeenCalled();
    off();
  });
});
