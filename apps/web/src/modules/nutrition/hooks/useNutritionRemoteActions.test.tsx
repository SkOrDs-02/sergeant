import { cancelAiRequest } from "../lib/aiRequestControl";
// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { PANTRY_ONLY_EMPTY_MESSAGE } from "@sergeant/shared";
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

import { useNutritionRemoteActions } from "./useNutritionRemoteActions";
import { saveDayPlan } from "../lib/planStorage";
import { writeRecipeCache } from "../lib/recipeCache";
import { nutritionApi } from "@shared/api";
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

const BASE_PREFS: UseNutritionRemoteActionsParams["prefs"] = {
  goal: "balanced",
  servings: 2,
  timeMinutes: 30,
  exclude: "",
  dailyTargetKcal: 2000,
  dailyTargetProtein_g: 120,
  dailyTargetFat_g: 70,
  dailyTargetCarbs_g: 200,
};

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

  const base: UseNutritionRemoteActionsParams = {
    setBusy,
    setErr,
    setStatusText,
    setDenial,
    pantry: {
      effectiveItems: [{ name: "яйця", qty: 10, unit: "шт", notes: null }],
    },
    prefs: BASE_PREFS,
    recipes: [],
    setRecipes,
    setRecipesRaw,
    setRecipesTried,
    recipeCacheKey: "k",
    weekPlan: null,
    setWeekPlan,
    weekPlanRaw: "",
    setWeekPlanRaw,
    setWeekPlanBusy,
    setDayPlan,
    setDayPlanBusy,
    log: {
      nutritionLog: {},
      getActiveDate: () => "2025-01-01",
      handleAddMeal: vi.fn(() => "2025-01-01"),
    },
    shopping: { setGeneratedList },
    setShoppingBusy,
    ...overrides,
  };

  const { result, rerender } = renderHook(
    (p: UseNutritionRemoteActionsParams) => useNutritionRemoteActions(p),
    {
      wrapper: makeWrapper(),
      initialProps: base,
    },
  );
  return {
    result,
    rerender,
    base,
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
    },
  };
}

describe("useNutritionRemoteActions", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  describe("recommendRecipes", () => {
    it("пише кеш під ключем зі старту запиту, а не останнього рендера", async () => {
      let resolve: (v: unknown) => void = () => {};
      apiRecommendRecipes.mockReturnValueOnce(
        new Promise((r) => {
          resolve = r;
        }),
      );
      const { result, rerender, base } = makeHarness({
        recipeCacheKey: "k-airfryer",
      });
      act(() => result.current.recommendRecipes());
      // Людина пішла з екрана: разовий вибір скинувся, ключ інший.
      rerender({ ...base, recipeCacheKey: "k-any" });
      await act(async () => {
        resolve({ recipes: [{ id: "r1", title: "Курка" }], rawText: "" });
      });
      await waitFor(() => expect(writeRecipeCache).toHaveBeenCalled());
      expect(writeRecipeCache).toHaveBeenCalledWith(
        "k-airfryer",
        expect.objectContaining({ recipes: expect.any(Array) }),
      );
      expect(writeRecipeCache).not.toHaveBeenCalledWith(
        "k-any",
        expect.anything(),
      );
    });

    function deferred() {
      let resolve: (v: unknown) => void = () => {};
      apiRecommendRecipes.mockReturnValueOnce(
        new Promise((r) => {
          resolve = r;
        }),
      );
      return (v: unknown) => resolve(v);
    }

    it("інша техніка до відповіді: лише кеш, а recipesTried вертається до значення до старту", async () => {
      const resolve = deferred();
      const { result, rerender, base, spies } = makeHarness({
        recipeCacheKey: "k-airfryer",
        equipmentKey: "airfryer",
        recipesTried: true,
        recipes: [{ id: "old", title: "Стара" } as never],
      });
      act(() => result.current.recommendRecipes());
      rerender({
        ...base,
        recipeCacheKey: "k-any",
        equipmentKey: "",
        recipesTried: true,
        recipes: [{ id: "old", title: "Стара" } as never],
      });
      await act(async () => {
        resolve({ recipes: [{ id: "r1", title: "Курка" }], rawText: "" });
      });
      await waitFor(() => expect(writeRecipeCache).toHaveBeenCalled());
      expect(spies.setRecipes).not.toHaveBeenCalled();
      expect(spies.setRecipesRaw).not.toHaveBeenCalled();
      expect(spies.setRecipesTried).toHaveBeenLastCalledWith(true);
    });

    it("інша техніка й порожній екран: recipesTried лишається false (без «Рецептів не повернулося»)", async () => {
      const resolve = deferred();
      const { result, rerender, base, spies } = makeHarness({
        equipmentKey: "airfryer",
        recipesTried: false,
      });
      act(() => result.current.recommendRecipes());
      rerender({ ...base, equipmentKey: "" });
      await act(async () => {
        resolve({ recipes: [{ id: "r1", title: "Курка" }], rawText: "" });
      });
      await waitFor(() => expect(writeRecipeCache).toHaveBeenCalled());
      expect(spies.setRecipes).not.toHaveBeenCalled();
      expect(spies.setRecipesTried).toHaveBeenLastCalledWith(false);
    });

    it("та сама техніка, але змінилась решта ключа (комора синком): відповідь іде на екран", async () => {
      const resolve = deferred();
      const { result, rerender, base, spies } = makeHarness({
        recipeCacheKey: "k-pantry-1",
        equipmentKey: "airfryer",
      });
      act(() => result.current.recommendRecipes());
      rerender({ ...base, recipeCacheKey: "k-pantry-2" });
      await act(async () => {
        resolve({ recipes: [{ id: "r1", title: "Курка" }], rawText: "" });
      });
      await waitFor(() => expect(spies.setRecipes).toHaveBeenCalled());
      // Кеш лягає під ключем зі старту запиту.
      expect(writeRecipeCache).toHaveBeenCalledWith(
        "k-pantry-1",
        expect.anything(),
      );
      expect(spies.setRecipesTried).not.toHaveBeenLastCalledWith(false);
    });

    it("відповідь під активний ключ іде на екран і сповіщає про запис кешу", async () => {
      apiRecommendRecipes.mockResolvedValueOnce({
        recipes: [{ id: "r1", title: "Курка" }],
        rawText: "",
      });
      const onRecipeCacheWritten = vi.fn();
      const { result, spies } = makeHarness({ onRecipeCacheWritten });
      act(() => result.current.recommendRecipes());
      await waitFor(() => expect(spies.setRecipes).toHaveBeenCalled());
      expect(onRecipeCacheWritten).toHaveBeenCalledTimes(1);
    });

    it("posts items + preferences and feeds result through setters", async () => {
      apiRecommendRecipes.mockResolvedValueOnce({
        recipes: [
          { id: "r1", name: "Омлет", kcal: 300 },
          { name: "Яєчня" /* no id — derive */ },
        ],
        rawText: "raw blob",
      });
      const { result, spies } = makeHarness();

      act(() => {
        result.current.recommendRecipes();
      });

      await waitFor(() => expect(spies.setRecipes).toHaveBeenCalled());
      const pushed = spies.setRecipes.mock.calls.at(-1)![0];
      expect(pushed).toHaveLength(2);
      expect(pushed[0].id).toBe("r1");
      expect(pushed[1].id).toBeTruthy(); // derived id
      expect(spies.setRecipesRaw).toHaveBeenCalledWith("raw blob");
      expect(spies.setRecipesTried).toHaveBeenCalledWith(true);
      expect(apiRecommendRecipes).toHaveBeenCalledWith(
        expect.objectContaining({
          pantry: expect.any(Array),
          preferences: expect.objectContaining({
            goal: "balanced",
            locale: "uk-UA",
          }),
        }),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    it("скасування рецептів вертає recipesTried до значення до запиту", async () => {
      // Справжній шлях кнопки «Скасувати»: `cancelAiRequest` знецінює токен
      // запиту ДО того, як мережа відхилиться. Тест, що лише відхиляв запит
      // без скасування, не ловив недосяжну гілку abort.
      const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
      let rejectRequest: (e: unknown) => void = () => {};
      apiRecommendRecipes.mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectRequest = reject;
          }),
      );
      const { result, spies } = makeHarness({ recipesTried: false });

      act(() => {
        result.current.recommendRecipes();
      });

      await waitFor(() => expect(apiRecommendRecipes).toHaveBeenCalled());
      act(() => cancelAiRequest("recipes"));
      rejectRequest(abort);
      await waitFor(() =>
        expect(spies.setRecipesTried).toHaveBeenLastCalledWith(false),
      );
      expect(spies.setRecipesTried).toHaveBeenCalledWith(true);
      expect(spies.setErr).not.toHaveBeenCalledWith(
        expect.stringMatching(/\S/),
      );
    });

    it("блокує only, коли комора порожня", async () => {
      const { result, spies } = makeHarness({
        pantry: { effectiveItems: [] },
        prefs: { ...BASE_PREFS, recipePantryMode: "only" },
      });
      act(() => {
        result.current.recommendRecipes();
      });
      await waitFor(() => {
        expect(spies.setErr).toHaveBeenCalledWith(PANTRY_ONLY_EMPTY_MESSAGE);
      });
      expect(apiRecommendRecipes).not.toHaveBeenCalled();
    });

    it("дозволяє prefer без продуктів — комора не є обовʼязковою", async () => {
      apiRecommendRecipes.mockResolvedValueOnce({ recipes: [] });
      const { result } = makeHarness({
        pantry: { effectiveItems: [] },
        prefs: { ...BASE_PREFS, recipePantryMode: "prefer" },
      });

      act(() => result.current.recommendRecipes());

      await waitFor(() => expect(apiRecommendRecipes).toHaveBeenCalled());
      expect(apiRecommendRecipes).toHaveBeenCalledWith(
        expect.objectContaining({ pantry: [] }),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
  });

  describe("fetchWeekPlan", () => {
    it("sets week plan + raw text on success", async () => {
      apiFetchWeekPlan.mockResolvedValueOnce({
        plan: { days: [{ day: 1 }] },
        rawText: "wk-raw",
      });
      const { result, spies } = makeHarness();
      act(() => {
        result.current.fetchWeekPlan();
      });
      await waitFor(() =>
        expect(spies.setWeekPlan).toHaveBeenCalledWith({ days: [{ day: 1 }] }),
      );
      expect(spies.setWeekPlanRaw).toHaveBeenCalledWith("wk-raw");
    });

    it("allows generating a plan before the pantry is filled", async () => {
      apiFetchWeekPlan.mockResolvedValueOnce({
        plan: { days: [] },
        rawText: "empty-pantry-plan",
      });
      const { result, spies } = makeHarness({ pantry: { effectiveItems: [] } });
      act(() => {
        result.current.fetchWeekPlan();
      });
      await waitFor(() => expect(apiFetchWeekPlan).toHaveBeenCalled());
      expect(apiFetchWeekPlan).toHaveBeenCalledWith(
        expect.objectContaining({ pantry: [] }),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      expect(spies.setErr).not.toHaveBeenCalledWith("Додай продукти в комору.");
    });

    it("блокує only на порожній коморі й не викликає API", async () => {
      const { result, spies } = makeHarness({
        pantry: { effectiveItems: [] },
        prefs: { ...BASE_PREFS, recipePantryMode: "only" },
      });

      act(() => result.current.fetchWeekPlan());

      await waitFor(() =>
        expect(spies.setErr).toHaveBeenCalledWith(PANTRY_ONLY_EMPTY_MESSAGE),
      );
      expect(apiFetchWeekPlan).not.toHaveBeenCalled();
    });

    it("шле pantryMode і не шле комору, коли обрано «не враховувати»", async () => {
      // Репорт founder-а: у пікері обрано «не враховувати комору», а тижневий
      // план усе одно пропонував страви з комори. Причина — тіло запиту
      // взагалі не мало `pantryMode`, а список комори йшов беззастережно.
      apiFetchWeekPlan.mockResolvedValueOnce({ plan: { days: [] } });
      const { result } = makeHarness({
        prefs: { ...BASE_PREFS, recipePantryMode: "ignore" },
      });
      act(() => {
        result.current.fetchWeekPlan();
      });
      await waitFor(() => expect(apiFetchWeekPlan).toHaveBeenCalled());
      expect(apiFetchWeekPlan).toHaveBeenCalledWith(
        expect.objectContaining({ pantryMode: "ignore", pantry: [] }),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    it("D4: шле цілі КБЖВ, як денний план", async () => {
      apiFetchWeekPlan.mockResolvedValueOnce({ plan: { days: [] } });
      const { result } = makeHarness({
        prefs: {
          ...BASE_PREFS,
          dailyTargetKcal: 2200,
          dailyTargetProtein_g: 140,
          dailyTargetFat_g: 70,
          dailyTargetCarbs_g: 250,
        },
      });
      act(() => {
        result.current.fetchWeekPlan();
      });
      await waitFor(() => expect(apiFetchWeekPlan).toHaveBeenCalled());
      expect(apiFetchWeekPlan).toHaveBeenCalledWith(
        expect.objectContaining({
          targets: { kcal: 2200, protein_g: 140, fat_g: 70, carbs_g: 250 },
        }),
        expect.anything(),
      );
    });

    it("відкат повертає і структуру, і сирий текст", async () => {
      // Це два представлення ОДНІЄЇ відповіді LLM. Відкат, що вертає лише
      // структуру, лишає картку з планом одного покоління і текстом іншого.
      // Доки стан жив у памʼяті, розбіжність помирала на розмонтуванні;
      // відколи план пишеться у сховище — переживає перезапуск.
      apiFetchWeekPlan.mockRejectedValueOnce(new Error("мережа впала"));
      const { result, spies } = makeHarness({
        weekPlan: { days: [{ day: "Пн" }] },
        weekPlanRaw: "попередній текст",
      });
      act(() => {
        result.current.fetchWeekPlan();
      });
      await waitFor(() =>
        expect(spies.setWeekPlan).toHaveBeenCalledWith({
          days: [{ day: "Пн" }],
        }),
      );
      expect(spies.setWeekPlanRaw).toHaveBeenCalledWith("попередній текст");
    });
  });

  describe("fetchDayPlan", () => {
    it("sets the returned plan on success (no regenerate)", async () => {
      const plan = {
        meals: [
          { type: "breakfast", name: "Омлет", kcal: 300 },
          { type: "lunch", name: "Борщ", kcal: 500 },
        ],
        totalKcal: 800,
      };
      apiFetchDayPlan.mockResolvedValueOnce({ plan });
      const { result, spies } = makeHarness();

      act(() => {
        result.current.fetchDayPlan();
      });
      await waitFor(() => expect(spies.setDayPlan).toHaveBeenCalled());

      // Functional setState — call the updater with null prev to see the
      // "plain replace" branch.
      const updater = spies.setDayPlan.mock.calls.at(-1)![0];
      expect(typeof updater).toBe("function");
      expect(updater(null)).toEqual(plan);
    });

    it("throws with a cause + action when server returns empty plan (prefer/ignore)", async () => {
      apiFetchDayPlan.mockResolvedValueOnce({ plan: null });
      const { result, spies } = makeHarness();
      act(() => {
        result.current.fetchDayPlan();
      });
      await waitFor(() =>
        expect(spies.setErr).toHaveBeenCalledWith(
          "Сержант повернув порожній план харчування. Спробуй згенерувати ще раз.",
        ),
      );
    });

    // UX-1 (аудит 2026-09-01): режим «тільки з наявного» дає окрему причину
    // (комора не вистачила на страву), а не той самий текст, що prefer/ignore.
    it("throws with the pantry-specific cause when mode is 'only'", async () => {
      apiFetchDayPlan.mockResolvedValueOnce({ plan: { meals: [] } });
      const { result, spies } = makeHarness({
        pantry: {
          effectiveItems: [{ name: "Яйця", qty: 10, unit: "шт", notes: null }],
        },
        prefs: { ...BASE_PREFS, recipePantryMode: "only" },
      });
      act(() => {
        result.current.fetchDayPlan();
      });
      await waitFor(() =>
        expect(spies.setErr).toHaveBeenCalledWith(
          "Сержант не зміг скласти план тільки з наявних продуктів. Додай ще позицій у комору або зміни режим комори.",
        ),
      );
    });

    it("блокує only на порожній коморі й не викликає API", async () => {
      const { result, spies } = makeHarness({
        pantry: { effectiveItems: [] },
        prefs: { ...BASE_PREFS, recipePantryMode: "only" },
      });

      act(() => result.current.fetchDayPlan());

      await waitFor(() =>
        expect(spies.setErr).toHaveBeenCalledWith(PANTRY_ONLY_EMPTY_MESSAGE),
      );
      expect(apiFetchDayPlan).not.toHaveBeenCalled();
    });

    it("posts `pantry` (not `items`) and omits regenerateMealType when no regen target", async () => {
      // Matches server DayPlanSchema: expects `pantry: [...]` and
      // `regenerateMealType` as a valid enum value or absent — not `null`.
      apiFetchDayPlan.mockResolvedValueOnce({ plan: { meals: [] } });
      const { result } = makeHarness();
      act(() => {
        result.current.fetchDayPlan();
      });
      await waitFor(() => expect(apiFetchDayPlan).toHaveBeenCalled());
      const body = apiFetchDayPlan.mock.calls.at(-1)?.[0];
      expect(body).toEqual(
        expect.objectContaining({
          pantry: expect.any(Array),
          targets: expect.any(Object),
          locale: "uk-UA",
        }),
      );
      expect(body).not.toHaveProperty("items");
      expect(body).not.toHaveProperty("regenerateMealType");
    });

    it("шле pantryMode і не шле комору, коли обрано «не враховувати»", async () => {
      // Ядро репорту founder-а: вибір «не враховувати комору» не доїжджав до
      // денного плану взагалі — у тілі запиту не було ані `pantryMode`, ані
      // причини не слати повний список продуктів.
      apiFetchDayPlan.mockResolvedValueOnce({ plan: { meals: [] } });
      const { result } = makeHarness({
        prefs: { ...BASE_PREFS, recipePantryMode: "ignore" },
      });
      act(() => {
        result.current.fetchDayPlan();
      });
      await waitFor(() => expect(apiFetchDayPlan).toHaveBeenCalled());
      const body = apiFetchDayPlan.mock.calls.at(-1)?.[0];
      expect(body).toEqual(
        expect.objectContaining({ pantryMode: "ignore", pantry: [] }),
      );
    });

    it("шле повну комору в режимі prefer (дефолт)", async () => {
      apiFetchDayPlan.mockResolvedValueOnce({ plan: { meals: [] } });
      const { result } = makeHarness();
      act(() => {
        result.current.fetchDayPlan();
      });
      await waitFor(() => expect(apiFetchDayPlan).toHaveBeenCalled());
      const body = apiFetchDayPlan.mock.calls.at(-1)?.[0];
      expect(body).toEqual(
        expect.objectContaining({
          pantryMode: "prefer",
          pantry: [{ name: "яйця", qty: 10, unit: "шт", notes: null }],
        }),
      );
    });

    it("includes regenerateMealType when regenerating a specific meal", async () => {
      apiFetchDayPlan.mockResolvedValueOnce({ plan: { meals: [] } });
      const { result } = makeHarness();
      act(() => {
        result.current.fetchDayPlan("lunch");
      });
      await waitFor(() => expect(apiFetchDayPlan).toHaveBeenCalled());
      const body = apiFetchDayPlan.mock.calls.at(-1)?.[0];
      expect(body).toEqual(
        expect.objectContaining({
          pantry: expect.any(Array),
          regenerateMealType: "lunch",
        }),
      );
    });
  });

  describe("regression: fetchDayPlan regenerateMealType (issue #189)", () => {
    it("uses functional setDayPlan so merge happens against LATEST state, not stale closure", async () => {
      // Simulates regenerating only the `lunch` meal while breakfast/dinner
      // already exist in the prior plan. The merge must preserve breakfast
      // and dinner from `prev`, replace lunch, and recompute totals.
      apiFetchDayPlan.mockResolvedValueOnce({
        plan: {
          meals: [
            {
              type: "lunch",
              name: "Новий суп",
              kcal: 400,
              protein_g: 30,
              fat_g: 10,
              carbs_g: 40,
            },
          ],
        },
      });
      const { result, spies } = makeHarness();

      act(() => {
        result.current.fetchDayPlan("lunch");
      });
      await waitFor(() => expect(spies.setDayPlan).toHaveBeenCalled());

      const updater = spies.setDayPlan.mock.calls.at(-1)![0];
      expect(typeof updater).toBe("function");

      // Simulate "latest committed state" — stale closure would have missed
      // these recent edits entirely.
      const latestPrev = {
        meals: [
          {
            type: "breakfast",
            name: "Омлет",
            kcal: 300,
            protein_g: 20,
            fat_g: 15,
            carbs_g: 10,
          },
          {
            type: "lunch",
            name: "СТАРИЙ",
            kcal: 999,
            protein_g: 1,
            fat_g: 1,
            carbs_g: 1,
          },
          {
            type: "dinner",
            name: "Риба",
            kcal: 500,
            protein_g: 40,
            fat_g: 20,
            carbs_g: 10,
          },
        ],
        totalKcal: 1799,
      };

      const merged = updater(latestPrev);
      const byType = Object.fromEntries(
        merged.meals.map((m: { type: string }) => [m.type, m]),
      );

      // Breakfast + dinner preserved from prev.
      expect(byType["breakfast"].name).toBe("Омлет");
      expect(byType["dinner"].name).toBe("Риба");
      // Lunch replaced by regenerated meal.
      expect(byType["lunch"].name).toBe("Новий суп");
      // Totals recomputed off merged meals, not prev's stale totalKcal.
      expect(merged.totalKcal).toBe(300 + 400 + 500);
      expect(merged.totalProtein_g).toBe(20 + 30 + 40);
      expect(merged.totalFat_g).toBe(15 + 10 + 20);
      expect(merged.totalCarbs_g).toBe(10 + 40 + 10);
    });

    it("D1: заміна другого перекусу за індексом не чіпає перший", async () => {
      apiFetchDayPlan.mockResolvedValueOnce({
        plan: {
          meals: [{ type: "snack", name: "Сир", kcal: 200, protein_g: 1 }],
        },
      });
      const { result, spies } = makeHarness();
      act(() => {
        result.current.fetchDayPlan("snack", 2, "Яблуко");
      });
      await waitFor(() => expect(spies.setDayPlan).toHaveBeenCalled());
      const updater = spies.setDayPlan.mock.calls.at(-1)![0];
      const merged = updater({
        meals: [
          { type: "breakfast", name: "Омлет", kcal: 1000 },
          { type: "snack", name: "Йогурт", kcal: 310 },
          { type: "snack", name: "Яблуко", kcal: 210 },
        ],
      });
      expect(merged.meals.map((m: { name: string }) => m.name)).toEqual([
        "Омлет",
        "Йогурт",
        "Сир",
      ]);
      expect(merged.totalKcal).toBe(1510);
    });

    it("V1: при заміні страви запит несе назви наявних страв", async () => {
      apiFetchDayPlan.mockResolvedValueOnce({
        plan: { meals: [{ type: "snack", name: "Сир", kcal: 200 }] },
      });
      saveDayPlan({
        meals: [
          { type: "snack", name: "Сир з яблуком", kcal: 100 },
          { type: "snack", name: "Йогурт", kcal: 100 },
        ],
      } as never);
      const { result } = makeHarness();
      act(() => {
        result.current.fetchDayPlan("snack", 0, "Сир з яблуком");
      });
      await waitFor(() => expect(apiFetchDayPlan).toHaveBeenCalled());
      expect(apiFetchDayPlan.mock.calls.at(-1)![0]).toMatchObject({
        regenerateMealType: "snack",
        existingMeals: ["Сир з яблуком", "Йогурт"],
      });
      localStorage.clear();
    });

    it("L4 + MAJOR-D: запит несе макро замінюваної страви, довга назва обрізана до 120", async () => {
      apiFetchDayPlan.mockResolvedValueOnce({
        plan: { meals: [{ type: "snack", name: "Сир", kcal: 200 }] },
      });
      saveDayPlan({
        meals: [
          {
            type: "snack",
            name: "Д".repeat(180),
            kcal: 310,
            protein_g: 12,
            fat_g: 9,
            carbs_g: 40,
          },
        ],
      } as never);
      const { result } = makeHarness();
      act(() => {
        result.current.fetchDayPlan("snack", 0, "Д".repeat(180));
      });
      await waitFor(() => expect(apiFetchDayPlan).toHaveBeenCalled());
      const body = apiFetchDayPlan.mock.calls.at(-1)![0] as {
        existingMeals: string[];
        replaceMeal: object;
      };
      expect(body.replaceMeal).toEqual({
        kcal: 310,
        protein_g: 12,
        fat_g: 9,
        carbs_g: 40,
      });
      expect(body.existingMeals[0]).toHaveLength(120);
      localStorage.clear();
    });

    it("R3: значення страви поза межами схеми йдуть як null (заміна не дає 400)", async () => {
      apiFetchDayPlan.mockResolvedValueOnce({
        plan: { meals: [{ type: "snack", name: "Сир", kcal: 200 }] },
      });
      saveDayPlan({
        meals: [{ type: "snack", name: "Дивна", kcal: 9000, protein_g: 5000 }],
      } as never);
      const { result } = makeHarness();
      act(() => {
        result.current.fetchDayPlan("snack", 0, "Дивна");
      });
      await waitFor(() => expect(apiFetchDayPlan).toHaveBeenCalled());
      expect(
        (apiFetchDayPlan.mock.calls.at(-1)![0] as { replaceMeal: object })
          .replaceMeal,
      ).toEqual({ kcal: 9000, protein_g: null, fat_g: null, carbs_g: null });
      localStorage.clear();
    });

    it("MINOR-1: план змінився під час запиту — нічого не зливаємо і кажемо про це", async () => {
      apiFetchDayPlan.mockResolvedValueOnce({
        plan: { meals: [{ type: "snack", name: "Сир", kcal: 200 }] },
      });
      const { result, spies } = makeHarness();
      // У сховищі інший план: рядка «Яблуко» там уже немає.
      saveDayPlan({
        meals: [{ type: "snack", name: "Банан", kcal: 100 }],
      } as never);
      act(() => {
        result.current.fetchDayPlan("snack", 0, "Яблуко");
      });
      await waitFor(() =>
        expect(spies.setErr).toHaveBeenCalledWith(
          "План змінився, спробуй ще раз.",
        ),
      );
      expect(spies.setDayPlan).not.toHaveBeenCalled();
      localStorage.clear();
    });

    it("falls back to plain replace when prev has no meals (first-time generate)", async () => {
      const plan = {
        meals: [{ type: "breakfast", name: "Only meal", kcal: 100 }],
        totalKcal: 100,
      };
      apiFetchDayPlan.mockResolvedValueOnce({ plan });
      const { result, spies } = makeHarness();

      act(() => {
        // Even though regenerate is requested, prev has no meals → replace.
        result.current.fetchDayPlan("breakfast");
      });
      await waitFor(() => expect(spies.setDayPlan).toHaveBeenCalled());

      const updater = spies.setDayPlan.mock.calls.at(-1)![0];
      expect(updater({ meals: [] })).toEqual(plan);
      expect(updater(null)).toEqual(plan);
    });
  });

  describe("generateShoppingList", () => {
    it("throws if neither recipes nor weekPlan available", async () => {
      const { result, spies } = makeHarness();
      act(() => {
        result.current.generateShoppingList("weekplan");
      });
      await waitFor(() =>
        expect(spies.setErr).toHaveBeenCalledWith(
          "Немає рецептів чи тижневого плану для генерації.",
        ),
      );
      expect(apiFetchShoppingList).not.toHaveBeenCalled();
    });

    // Одна таксономія з коморою (рішення власника 2026-10-01): відповідь моделі
    // зводиться до категорій комори до того, як потрапить у список.
    it("зводить старі й невідомі назви категорій відповіді до категорій комори", async () => {
      apiFetchShoppingList.mockResolvedValueOnce({
        categories: [
          {
            name: "Мʼясо та риба",
            items: [
              { name: "Лосось", quantity: "300 г", note: "" },
              { name: "Куряче філе", quantity: "500 г", note: "" },
            ],
          },
          {
            name: "Спреди та намазки",
            items: [{ name: "Паста арахісова", quantity: "1 шт", note: "" }],
          },
          {
            name: "Щось своє",
            items: [{ name: "Кефір", quantity: "1 л", note: "" }],
          },
        ],
      });
      const { result, spies } = makeHarness({
        recipes: [{ id: "r1", name: "Сендвіч" }],
      });
      act(() => {
        result.current.generateShoppingList("recipes");
      });
      await waitFor(() => expect(spies.setGeneratedList).toHaveBeenCalled());

      const generated = spies.setGeneratedList.mock.calls[0]?.[0] as Array<{
        name: string;
        items: Array<{ name: string }>;
      }>;
      expect(
        generated.map((c) => [c.name, c.items.map((i) => i.name)]),
      ).toEqual([
        ["Риба та морепродукти", ["Лосось"]],
        ["Мʼясо та птиця", ["Куряче філе"]],
        ["Спреди та намазки", ["Паста арахісова"]],
        ["Молочні та яйця", ["Кефір"]],
      ]);
    });

    it("posts recipes when source fallback and feeds categories to shopping", async () => {
      apiFetchShoppingList.mockResolvedValueOnce({
        categories: [
          {
            name: "Овочі",
            items: [{ name: "Помідори", quantity: "2 шт", note: "" }],
          },
        ],
      });
      const { result, spies } = makeHarness({
        recipes: [{ id: "r1", name: "Омлет" }],
      });
      act(() => {
        result.current.generateShoppingList("recipes");
      });
      await waitFor(() =>
        expect(spies.setGeneratedList).toHaveBeenCalledWith([
          {
            name: "Овочі",
            items: [
              expect.objectContaining({
                name: "Помідори",
                quantity: "2 шт",
                checked: false,
              }),
            ],
          },
        ]),
      );
    });

    describe("вибір рецептів (збережені + згенеровані)", () => {
      const OK = {
        categories: [
          {
            name: "Овочі",
            items: [{ name: "Помідори", quantity: "2 шт", note: "" }],
          },
        ],
      };

      it("шле на сервер лише позначені рецепти, а не все, що в памʼяті", async () => {
        apiFetchShoppingList.mockResolvedValueOnce(OK);
        const { result, spies } = makeHarness({
          // Згенеровані в памʼяті - їх у запиті бути не має.
          recipes: [{ id: "g-all", title: "Лишній", ingredients: ["сіль"] }],
        });
        act(() => {
          result.current.generateShoppingList("recipes", [
            // Збережений рецепт із кроками й макросами: серверу для списку
            // покупок потрібні лише назва та інгредієнти.
            {
              id: "s1",
              title: "Борщ",
              ingredients: ["буряк"],
              steps: ["Зварити"],
              macros: { kcal: 300 },
            },
            { id: "g1", title: "Омлет", ingredients: ["яйця"] },
          ]);
        });
        await waitFor(() => expect(spies.setGeneratedList).toHaveBeenCalled());
        const body = apiFetchShoppingList.mock.calls[0]![0] as {
          recipes: unknown[];
          weekPlan?: unknown;
        };
        expect(body.recipes).toEqual([
          { title: "Борщ", ingredients: ["буряк"] },
          { title: "Омлет", ingredients: ["яйця"] },
        ]);
        expect(body.weekPlan).toBeUndefined();
      });

      it("вкладає запит у стелі схеми: ≤20 рецептів, ≤50 інгредієнтів по ≤200", async () => {
        apiFetchShoppingList.mockResolvedValueOnce(OK);
        const { result, spies } = makeHarness();
        const many = Array.from({ length: 25 }, (_, i) => ({
          id: `s${i}`,
          title: `Рецепт ${i}`,
          ingredients: Array.from({ length: 70 }, () => "і".repeat(250)),
        }));
        act(() => {
          result.current.generateShoppingList("recipes", many);
        });
        await waitFor(() => expect(spies.setGeneratedList).toHaveBeenCalled());
        const body = apiFetchShoppingList.mock.calls[0]![0] as {
          recipes: Array<{ ingredients: string[] }>;
        };
        expect(body.recipes).toHaveLength(20);
        expect(body.recipes[0]!.ingredients).toHaveLength(50);
        expect(body.recipes[0]!.ingredients[0]).toHaveLength(200);
      });

      it("порожній вибір - помилка, а не мовчазний запит із усіма рецептами", async () => {
        const { result, spies } = makeHarness({
          recipes: [{ id: "g-all", title: "Лишній" }],
        });
        act(() => {
          result.current.generateShoppingList("recipes", []);
        });
        await waitFor(() =>
          expect(spies.setErr).toHaveBeenCalledWith(
            "Немає рецептів чи тижневого плану для генерації.",
          ),
        );
        expect(apiFetchShoppingList).not.toHaveBeenCalled();
      });

      it("без вибору (старі виклики) бере всі рецепти з памʼяті, як і раніше", async () => {
        apiFetchShoppingList.mockResolvedValueOnce(OK);
        const recipes = [{ id: "g1", title: "Омлет", ingredients: ["яйця"] }];
        const { result, spies } = makeHarness({ recipes });
        act(() => {
          result.current.generateShoppingList("recipes");
        });
        await waitFor(() => expect(spies.setGeneratedList).toHaveBeenCalled());
        expect(
          (apiFetchShoppingList.mock.calls[0]![0] as { recipes: unknown[] })
            .recipes,
        ).toEqual(recipes);
      });
    });

    it("MAJOR-B: запит несе pantryHandledByClient: true", async () => {
      apiFetchShoppingList.mockResolvedValueOnce({ categories: [] });
      const { result } = makeHarness({
        recipes: [{ id: "r1", name: "Омлет" }],
      });
      act(() => result.current.generateShoppingList("recipes"));
      await waitFor(() => expect(apiFetchShoppingList).toHaveBeenCalled());
      expect(apiFetchShoppingList.mock.calls.at(-1)![0]).toMatchObject({
        pantryHandledByClient: true,
      });
    });

    it("MAJOR-B: запит несе pantryHandledByClient: true", async () => {
      apiFetchShoppingList.mockResolvedValueOnce({ categories: [] });
      const { result } = makeHarness({
        recipes: [{ id: "r1", name: "Омлет" }],
      });
      act(() => result.current.generateShoppingList("recipes"));
      await waitFor(() => expect(apiFetchShoppingList).toHaveBeenCalled());
      expect(apiFetchShoppingList.mock.calls.at(-1)![0]).toMatchObject({
        pantryHandledByClient: true,
      });
    });

    it("порожня відповідь: «не зміг скласти», а не порожній список (D4)", async () => {
      apiFetchShoppingList.mockResolvedValueOnce({ categories: [] });
      const { result, spies } = makeHarness({
        pantry: { effectiveItems: [] },
        recipes: [{ id: "r1", name: "Омлет" }],
      });

      act(() => result.current.generateShoppingList("recipes"));

      await waitFor(() =>
        expect(spies.setErr).toHaveBeenCalledWith(
          expect.stringContaining("Сержант не зміг скласти список"),
        ),
      );
      expect(spies.setGeneratedList).not.toHaveBeenCalled();
    });
  });
});

describe("useNutritionRemoteActions: кухонна техніка", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  const WITH_EQ = {
    ...BASE_PREFS,
    kitchenEquipment: ["airfryer", "oven"],
    kitchenEquipmentCustom: ["Казан"],
  };

  it("порожня техніка: поля equipment у трьох запитах немає", async () => {
    apiRecommendRecipes.mockResolvedValueOnce({ recipes: [], rawText: "" });
    apiFetchDayPlan.mockResolvedValueOnce({ plan: { meals: [] } });
    apiFetchWeekPlan.mockResolvedValueOnce({ plan: { days: [] } });
    const { result } = makeHarness({
      prefs: {
        ...BASE_PREFS,
        kitchenEquipment: [],
        kitchenEquipmentCustom: [],
      },
      preferredEquipment: "airfryer",
    });
    act(() => {
      result.current.recommendRecipes();
      result.current.fetchDayPlan();
      result.current.fetchWeekPlan();
    });
    await waitFor(() => expect(apiFetchWeekPlan).toHaveBeenCalled());
    await waitFor(() => expect(apiFetchDayPlan).toHaveBeenCalled());
    expect(
      apiRecommendRecipes.mock.calls[0]![0].preferences,
    ).not.toHaveProperty("equipment");
    expect(apiFetchDayPlan.mock.calls[0]![0]).not.toHaveProperty("equipment");
    expect(apiFetchWeekPlan.mock.calls[0]![0]).not.toHaveProperty("equipment");
  });

  it("непорожня техніка іде в рецепти (з preferred), денний і тижневий план", async () => {
    apiRecommendRecipes.mockResolvedValueOnce({ recipes: [], rawText: "" });
    apiFetchDayPlan.mockResolvedValueOnce({ plan: { meals: [] } });
    apiFetchWeekPlan.mockResolvedValueOnce({ plan: { days: [] } });
    const { result } = makeHarness({
      prefs: WITH_EQ,
      preferredEquipment: "airfryer",
    });
    act(() => {
      result.current.recommendRecipes();
      result.current.fetchDayPlan();
      result.current.fetchWeekPlan();
    });
    await waitFor(() => expect(apiFetchWeekPlan).toHaveBeenCalled());
    await waitFor(() => expect(apiFetchDayPlan).toHaveBeenCalled());
    expect(apiRecommendRecipes.mock.calls[0]![0].preferences.equipment).toEqual(
      {
        owned: ["airfryer", "oven"],
        custom: ["Казан"],
        preferred: "airfryer",
      },
    );
    // Разовий вибір лише для рецептів.
    expect(apiFetchDayPlan.mock.calls[0]![0].equipment).toEqual({
      owned: ["airfryer", "oven"],
      custom: ["Казан"],
    });
    expect(apiFetchWeekPlan.mock.calls[0]![0].equipment).toEqual({
      owned: ["airfryer", "oven"],
      custom: ["Казан"],
    });
  });

  it("preferred, якого вже немає у списку, в запит не йде", async () => {
    apiRecommendRecipes.mockResolvedValueOnce({ recipes: [], rawText: "" });
    const { result } = makeHarness({
      prefs: WITH_EQ,
      preferredEquipment: "blender",
    });
    act(() => {
      result.current.recommendRecipes();
    });
    await waitFor(() => expect(apiRecommendRecipes).toHaveBeenCalled());
    expect(apiRecommendRecipes.mock.calls[0]![0].preferences.equipment).toEqual(
      {
        owned: ["airfryer", "oven"],
        custom: ["Казан"],
      },
    );
  });
});
