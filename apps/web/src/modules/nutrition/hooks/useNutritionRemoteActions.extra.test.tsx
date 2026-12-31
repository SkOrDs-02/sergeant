// @vitest-environment jsdom
/**
 * Last validated: 2026-07-10
 * Status: Active
 * Extra branch-coverage tests for useNutritionRemoteActions.ts.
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

// A3, поставка 2: ці сюїти перевіряють ПОТІК ДАНИХ, а не доступ. У них
// немає `AuthProvider`, тож справжній pre-gate чесно відповів би «немає
// акаунта» і жодна дія не стартувала б. Сам гейт покрито окремо —
// `core/access/featureAccess.test.ts` і `AccessDenialNotice.test.tsx`.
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
vi.mock("../lib/recipeCache.js", () => ({
  writeRecipeCache: vi.fn(),
}));
vi.mock("@shared/lib/adapters/haptic", () => ({
  hapticSuccess: vi.fn(),
}));

import { useNutritionRemoteActions } from "./useNutritionRemoteActions";
import { nutritionApi } from "@shared/api";
import { deviceDayKey } from "@sergeant/nutrition-domain";

type MockFn = ReturnType<typeof vi.fn>;
const apiRecommendRecipes = nutritionApi.recommendRecipes as unknown as MockFn;
const apiFetchWeekPlan = nutritionApi.weekPlan as unknown as MockFn;
const apiFetchDayPlan = nutritionApi.dayPlan as unknown as MockFn;
const apiFetchShoppingList = nutritionApi.shoppingList as unknown as MockFn;

function makeWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  };
}

function makeHarness(overrides: Partial<UseNutritionRemoteActionsParams> = {}) {
  const setBusy = vi.fn();
  const setErr = vi.fn();
  const setStatusText = vi.fn();
  const setDenial = vi.fn();
  const setRecipes = vi.fn();
  const setRecipesRaw = vi.fn();
  const setRecipesTried = vi.fn();
  const setWeekPlan = vi.fn();
  const setWeekPlanRaw = vi.fn();
  const setWeekPlanBusy = vi.fn();
  const setDayPlan = vi.fn();
  const setDayPlanBusy = vi.fn();
  const setShoppingBusy = vi.fn();
  const setGeneratedList = vi.fn();
  const handleAddMeal = vi.fn(() => "2025-01-01");

  const base: UseNutritionRemoteActionsParams = {
    setBusy,
    setErr,
    setStatusText,
    setDenial,
    pantry: {
      effectiveItems: [{ name: "яйця", qty: 10, unit: "шт", notes: null }],
    },
    prefs: {
      goal: "balanced",
      servings: "bad",
      timeMinutes: 0,
      exclude: null,
      dailyTargetKcal: 2000,
      dailyTargetProtein_g: 120,
      dailyTargetFat_g: 70,
      dailyTargetCarbs_g: 200,
      trainingDayProteinEnabled: false,
    },
    recipes: [],
    setRecipes,
    setRecipesRaw,
    setRecipesTried,
    recipeCacheKey: "k",
    weekPlan: { days: [{ day: 1 }] },
    setWeekPlan,
    weekPlanRaw: "",
    setWeekPlanRaw,
    setWeekPlanBusy,
    setDayPlan,
    setDayPlanBusy,
    log: {
      nutritionLog: {},
      getActiveDate: () => "2025-01-01",
      handleAddMeal,
    },
    shopping: { setGeneratedList },
    setShoppingBusy,
    ...overrides,
  };

  const { result } = renderHook(
    (p: UseNutritionRemoteActionsParams) => useNutritionRemoteActions(p),
    { wrapper: makeWrapper(), initialProps: base },
  );

  return {
    result,
    spies: {
      setBusy,
      setErr,
      setStatusText,
      setRecipes,
      setRecipesRaw,
      setRecipesTried,
      setWeekPlan,
      setWeekPlanRaw,
      setWeekPlanBusy,
      setDayPlan,
      setDayPlanBusy,
      setShoppingBusy,
      setGeneratedList,
      handleAddMeal,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useNutritionRemoteActions — recipe + week plan branches", () => {
  it("coerces invalid pref numbers and handles empty recipe payloads", async () => {
    apiRecommendRecipes.mockResolvedValueOnce({ recipes: null, rawText: 42 });
    const { result, spies } = makeHarness();

    act(() => result.current.recommendRecipes());
    await waitFor(() => expect(spies.setRecipes).toHaveBeenCalledWith([]));
    expect(spies.setRecipesRaw).toHaveBeenCalledWith("");
    expect(apiRecommendRecipes).toHaveBeenCalledWith(
      expect.objectContaining({
        preferences: expect.objectContaining({
          servings: 1,
          timeMinutes: 25,
          exclude: "",
        }),
      }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("rolls week plan back to the snapshot captured on mutate", async () => {
    const prevPlan = { days: [{ day: 99 }] };
    apiFetchWeekPlan.mockRejectedValueOnce(new Error("boom"));
    const { result, spies } = makeHarness({ weekPlan: prevPlan });

    act(() => result.current.fetchWeekPlan());
    await waitFor(() =>
      expect(spies.setWeekPlan).toHaveBeenCalledWith(prevPlan),
    );
    expect(spies.setErr).toHaveBeenLastCalledWith("boom");
    expect(spies.setWeekPlanBusy).toHaveBeenCalledWith(false);
  });
});

describe("useNutritionRemoteActions — day plan error branch", () => {
  it("збій часткової перегенерації НЕ стирає план: setDayPlan не викликається", async () => {
    apiFetchDayPlan.mockRejectedValueOnce(new Error("fail"));
    const { result, spies } = makeHarness();

    act(() => result.current.fetchDayPlan("lunch"));
    await waitFor(() => expect(spies.setErr).toHaveBeenLastCalledWith("fail"));
    expect(spies.setDayPlan).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(spies.setDayPlanBusy).toHaveBeenLastCalledWith(false),
    );
  });
});

describe("useNutritionRemoteActions — addMealFromPlan branches", () => {
  it("stamps current time only when the active date is today", () => {
    // ADR-0078: активний день — device-local day key.
    const today = deviceDayKey(new Date());
    const handleAddMeal = vi.fn();
    const todayHarness = makeHarness({
      log: {
        nutritionLog: {},
        getActiveDate: () => today,
        handleAddMeal,
      },
    });

    act(() =>
      todayHarness.result.current.addMealFromPlan({
        type: "breakfast",
        name: "Омлет",
        kcal: 300,
      }),
    );
    expect(handleAddMeal).toHaveBeenCalledWith(
      expect.objectContaining({
        mealType: "breakfast",
        label: "Сніданок",
        time: expect.stringMatching(/^\d{2}:\d{2}$/),
      }),
    );

    handleAddMeal.mockClear();
    const pastHarness = makeHarness({
      log: {
        nutritionLog: {},
        getActiveDate: () => "2020-01-01",
        handleAddMeal,
      },
    });
    act(() =>
      pastHarness.result.current.addMealFromPlan({
        type: "dinner",
        name: "Риба",
      }),
    );
    expect(handleAddMeal).toHaveBeenCalledWith(
      expect.objectContaining({ time: "", label: "Вечеря" }),
    );
  });

  it("повертає, КУДИ ліг запис — без цього «Скасувати» нічим зняти", () => {
    // PR-N1 (залишок). Тост живе на рівні `NutritionApp`, а id генерує сам
    // хук, тож без повернення `{id, dateKey}` сторінка не мала б чим
    // скасувати запис — і цей шлях лишався б єдиним із трьох, що пише в
    // журнал мовчки.
    // `handleAddMeal` віддає день, під яким запис ЛЯГ, — саме його бере
    // «Скасувати», а не `selectedDate` рендеру, що міг відстати.
    const handleAddMeal = vi.fn(() => "2026-03-07");
    const { result } = makeHarness({
      log: {
        nutritionLog: {},
        getActiveDate: () => "2026-03-07",
        handleAddMeal,
      },
    });

    let out: { id: string; dateKey: string } | undefined;
    act(() => {
      out = result.current.addMealFromPlan({ name: "Каша", type: "breakfast" });
    });

    expect(out?.dateKey).toBe("2026-03-07");
    // Саме той id, який пішов у журнал — інакше «Скасувати» зняло б чужий
    // запис або нічого.
    expect(handleAddMeal).toHaveBeenCalledWith(
      expect.objectContaining({ id: out?.id }),
    );
    expect(out?.id).toBeTruthy();
  });

  it("falls back to snack label when meal type is unknown", () => {
    const handleAddMeal = vi.fn();
    const { result } = makeHarness({
      log: {
        nutritionLog: {},
        getActiveDate: () => "2020-01-01",
        handleAddMeal,
      },
    });

    act(() => result.current.addMealFromPlan({ name: "Перекус" }));
    expect(handleAddMeal).toHaveBeenCalledWith(
      expect.objectContaining({
        mealType: "snack",
        label: "Прийом їжі",
        name: "Перекус",
      }),
    );
  });
});

describe("useNutritionRemoteActions — shopping list branches", () => {
  it("posts weekPlan when source is weekplan and days exist", async () => {
    apiFetchShoppingList.mockResolvedValueOnce({
      categories: [
        {
          name: "Молочне",
          items: [{ name: "Молоко", quantity: "1 л", note: "" }],
        },
      ],
    });
    const weekPlan = { days: [{ day: 1, meals: [] }] };
    const { result, spies } = makeHarness({ weekPlan });

    act(() => result.current.generateShoppingList("weekplan"));
    await waitFor(() => expect(spies.setGeneratedList).toHaveBeenCalled());
    const body = apiFetchShoppingList.mock.calls.at(-1)?.[0];
    expect(body.weekPlan).toEqual(weekPlan);
    const adapted = spies.setGeneratedList.mock.calls.at(-1)?.[0];
    expect(adapted[0].items[0]).toEqual(
      expect.objectContaining({
        name: "Молоко",
        quantity: "1 л",
        checked: false,
        id: expect.stringMatching(/^sl_/),
      }),
    );
  });

  it("surfaces an error when categories are missing from the response", async () => {
    apiFetchShoppingList.mockResolvedValueOnce({ categories: null });
    const { result, spies } = makeHarness({
      recipes: [{ id: "r1", name: "Омлет" }],
    });

    act(() => result.current.generateShoppingList("recipes"));
    await waitFor(() =>
      expect(spies.setErr).toHaveBeenCalledWith(
        "Не вдалося згенерувати список покупок.",
      ),
    );
  });
});
