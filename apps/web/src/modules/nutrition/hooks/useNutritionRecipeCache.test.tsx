// @vitest-environment jsdom
/**
 * Last validated: 2026-06-24
 * Status: Active
 * Unit tests for the recipe-cache hydration effect.
 */
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/recipeCache", () => ({
  readRecipeCache: vi.fn(),
}));

import { useNutritionRecipeCache } from "./useNutritionRecipeCache";
import { readRecipeCache } from "../lib/recipeCache";
import type { NutritionPage, MenuSubTab } from "../lib/nutritionRouter";

const readMock = readRecipeCache as unknown as ReturnType<typeof vi.fn>;

function renderCache(
  activePage: NutritionPage,
  menuSubTab: MenuSubTab,
  setters = {
    setRecipes: vi.fn(),
    setRecipesRaw: vi.fn(),
    setRecipesTried: vi.fn(),
  },
) {
  renderHook(() =>
    useNutritionRecipeCache({
      activePage,
      menuSubTab,
      recipeCacheKey: "k1",
      ...setters,
    }),
  );
  return setters;
}

beforeEach(() => readMock.mockReset());
afterEach(() => vi.clearAllMocks());

describe("useNutritionRecipeCache", () => {
  it("does not touch the cache outside the menu/recipes tab", () => {
    renderCache("today" as NutritionPage, "recipes" as MenuSubTab);
    expect(readMock).not.toHaveBeenCalled();
  });

  it("does not touch the cache on a non-recipes menu sub-tab", () => {
    renderCache("menu" as NutritionPage, "plan" as MenuSubTab);
    expect(readMock).not.toHaveBeenCalled();
  });

  it("читає кеш на сторінці «Комора»: вкладка «Покупки» бере згенеровані рецепти як джерело", () => {
    readMock.mockReturnValue({
      recipes: [{ id: "g1", title: "Омлет" }],
      recipesRaw: "",
    });
    const setters = renderCache(
      "pantry" as NutritionPage,
      "plan" as MenuSubTab,
    );
    expect(readMock).toHaveBeenCalledWith("k1");
    expect(setters.setRecipes).toHaveBeenCalledTimes(1);
  });

  it("ignores an empty cache", () => {
    readMock.mockReturnValue({ recipes: [], recipesRaw: "" });
    const setters = renderCache(
      "menu" as NutritionPage,
      "recipes" as MenuSubTab,
    );
    expect(readMock).toHaveBeenCalledWith("k1");
    expect(setters.setRecipes).not.toHaveBeenCalled();
  });

  it("hydrates recipes, keeping an explicit id and synthesising a missing one", () => {
    readMock.mockReturnValue({
      recipes: [{ id: 7, title: "Борщ" }, { title: "Без id" }],
      recipesRaw: "RAW",
    });
    const setters = renderCache(
      "menu" as NutritionPage,
      "recipes" as MenuSubTab,
    );
    expect(setters.setRecipes).toHaveBeenCalledTimes(1);
    const next = setters.setRecipes.mock.calls[0]![0] as Array<{ id: string }>;
    expect(next[0]!.id).toBe("7");
    // missing id gets a non-empty stable id
    expect(typeof next[1]!.id).toBe("string");
    expect(next[1]!.id.length).toBeGreaterThan(0);
    expect(setters.setRecipesRaw).toHaveBeenCalledWith("RAW");
    expect(setters.setRecipesTried).toHaveBeenCalledWith(true);
  });

  describe("зміна техніки", () => {
    function renderWithEquipment(initial: { key: string; eq: string }) {
      const setters = {
        setRecipes: vi.fn(),
        setRecipesRaw: vi.fn(),
        setRecipesTried: vi.fn(),
      };
      const { rerender } = renderHook(
        (p: { key: string; eq: string }) =>
          useNutritionRecipeCache({
            activePage: "menu" as NutritionPage,
            menuSubTab: "recipes" as MenuSubTab,
            recipeCacheKey: p.key,
            equipmentKey: p.eq,
            ...setters,
          }),
        { initialProps: initial },
      );
      return { setters, rerender };
    }

    it("equipmentChanged: true після очищення через техніку, false після повернення до кешу", () => {
      readMock.mockReturnValue(null);
      const setters = {
        setRecipes: vi.fn(),
        setRecipesRaw: vi.fn(),
        setRecipesTried: vi.fn(),
      };
      const { result, rerender } = renderHook(
        (p: { key: string; eq: string }) =>
          useNutritionRecipeCache({
            activePage: "menu" as NutritionPage,
            menuSubTab: "recipes" as MenuSubTab,
            recipeCacheKey: p.key,
            equipmentKey: p.eq,
            recipesCount: 2,
            ...setters,
          }),
        { initialProps: { key: "a", eq: "" } },
      );
      expect(result.current.equipmentChanged).toBe(false);
      rerender({ key: "b", eq: "airfryer" });
      expect(result.current.equipmentChanged).toBe(true);
      readMock.mockReturnValue({
        recipes: [{ id: "x", title: "Курка" }],
        recipesRaw: "",
      });
      rerender({ key: "a", eq: "" });
      expect(result.current.equipmentChanged).toBe(false);
    });

    it("новий акаунт: добірки немає, зміна списку підказки не ставить", () => {
      readMock.mockReturnValue(null);
      const setters = {
        setRecipes: vi.fn(),
        setRecipesRaw: vi.fn(),
        setRecipesTried: vi.fn(),
      };
      const { result, rerender } = renderHook(
        (p: { key: string; eq: string }) =>
          useNutritionRecipeCache({
            activePage: "menu" as NutritionPage,
            menuSubTab: "recipes" as MenuSubTab,
            recipeCacheKey: p.key,
            equipmentKey: p.eq,
            recipesCount: 0,
            ...setters,
          }),
        { initialProps: { key: "a", eq: "" } },
      );
      rerender({ key: "b", eq: "airfryer" });
      expect(result.current.equipmentChanged).toBe(false);
      rerender({ key: "c", eq: "airfryer,oven" });
      expect(result.current.equipmentChanged).toBe(false);
    });

    it("очищає добірку, коли техніка змінилась і запису під новим ключем немає", () => {
      readMock.mockReturnValue(null);
      const { setters, rerender } = renderWithEquipment({ key: "a", eq: "" });
      expect(setters.setRecipes).not.toHaveBeenCalled();
      rerender({ key: "b", eq: "airfryer" });
      expect(setters.setRecipes).toHaveBeenCalledWith([]);
      expect(setters.setRecipesRaw).toHaveBeenCalledWith("");
      expect(setters.setRecipesTried).toHaveBeenCalledWith(false);
    });

    it("підставляє запис кешу, коли він є під новим ключем техніки", () => {
      readMock.mockReturnValue(null);
      const { setters, rerender } = renderWithEquipment({ key: "a", eq: "" });
      readMock.mockReturnValue({
        recipes: [{ id: "x", title: "Курка" }],
        recipesRaw: "",
      });
      rerender({ key: "b", eq: "airfryer" });
      expect(setters.setRecipes).toHaveBeenCalledTimes(1);
      expect(setters.setRecipes.mock.calls[0]![0]).toHaveLength(1);
    });

    it("не чіпає добірку, коли змінилась лише решта налаштувань", () => {
      readMock.mockReturnValue(null);
      const { setters, rerender } = renderWithEquipment({ key: "a", eq: "e" });
      rerender({ key: "b", eq: "e" });
      expect(setters.setRecipes).not.toHaveBeenCalled();
      expect(setters.setRecipesTried).not.toHaveBeenCalled();
    });

    describe("гідратація prefs (Б1)", () => {
      const REAL = '[["oven","stove"],[],""]';
      function render(page: string, ready: boolean, eq: string, key: string) {
        const setters = {
          setRecipes: vi.fn(),
          setRecipesRaw: vi.fn(),
          setRecipesTried: vi.fn(),
        };
        const hook = renderHook(
          (p: { page: string; ready: boolean; eq: string; key: string }) =>
            useNutritionRecipeCache({
              activePage: p.page as NutritionPage,
              menuSubTab: "recipes" as MenuSubTab,
              recipeCacheKey: p.key,
              equipmentKey: p.eq,
              equipmentReady: p.ready,
              recipesCount: 2,
              ...setters,
            }),
          { initialProps: { page, ready, eq, key } },
        );
        return { ...hook, setters };
      }

      it("холодний старт на вкладці Рецепти: ключ із гідратації не є зміною техніки", () => {
        readMock.mockReturnValue(null);
        const { result, rerender, setters } = render("menu", false, "", "c0");
        rerender({ page: "menu", ready: false, eq: REAL, key: "c1" });
        expect(setters.setRecipes).not.toHaveBeenCalled();
        rerender({ page: "menu", ready: true, eq: REAL, key: "c1" });
        expect(result.current.equipmentChanged).toBe(false);
        expect(setters.setRecipes).not.toHaveBeenCalled();
      });

      it("холодний старт: гідратація на «Огляді», потім вхід у Рецепти", () => {
        readMock.mockReturnValue(null);
        const { result, rerender, setters } = render(
          "overview",
          true,
          "",
          "c0",
        );
        rerender({ page: "overview", ready: true, eq: REAL, key: "c1" });
        rerender({ page: "menu", ready: true, eq: REAL, key: "c1" });
        expect(result.current.equipmentChanged).toBe(false);
        expect(setters.setRecipes).not.toHaveBeenCalled();
      });

      it("зміна техніки після гідратації все ще очищає й показує підказку", () => {
        readMock.mockReturnValue(null);
        const { result, rerender, setters } = render("menu", true, REAL, "c1");
        rerender({
          page: "menu",
          ready: true,
          eq: '[["oven"],[],""]',
          key: "c2",
        });
        expect(setters.setRecipes).toHaveBeenCalledWith([]);
        expect(result.current.equipmentChanged).toBe(true);
      });
    });

    describe("підказка і разовий вибір (С1, повтор)", () => {
      type P = {
        key: string;
        list: string;
        pref: string;
        tried: boolean;
        n?: number;
      };
      function setup() {
        readMock.mockReturnValue(null);
        const setters = {
          setRecipes: vi.fn(),
          setRecipesRaw: vi.fn(),
          setRecipesTried: vi.fn(),
        };
        const hook = renderHook(
          (p: P) =>
            useNutritionRecipeCache({
              activePage: "menu" as NutritionPage,
              menuSubTab: "recipes" as MenuSubTab,
              recipeCacheKey: p.key,
              equipmentKey: p.list,
              preferredKey: p.pref,
              recipesTried: p.tried,
              recipesCount: p.n ?? 2,
              ...setters,
            }),
          {
            initialProps: {
              key: "k0",
              list: "a",
              pref: "",
              tried: false,
            } as P,
          },
        );
        return hook;
      }

      it("список -> генерація -> лише разовий вибір: підказки немає", () => {
        const { result, rerender } = setup();
        rerender({ key: "k1", list: "b", pref: "", tried: false });
        expect(result.current.equipmentChanged).toBe(true);
        // генерація завершилась: добірка під нову техніку з'явилась
        rerender({ key: "k1", list: "b", pref: "", tried: true });
        expect(result.current.equipmentChanged).toBe(false);
        // змінюємо лише разовий вибір: очищення без підказки
        rerender({ key: "k2", list: "b", pref: "grill", tried: false });
        expect(result.current.equipmentChanged).toBe(false);
        // і його скидання теж
        rerender({ key: "k1", list: "b", pref: "", tried: false });
        expect(result.current.equipmentChanged).toBe(false);
      });

      it("контроль: лише разовий вибір без зміни списку підказки не дає", () => {
        const { result, rerender } = setup();
        rerender({ key: "k2", list: "a", pref: "grill", tried: false });
        expect(result.current.equipmentChanged).toBe(false);
      });

      it("список -> без генерації -> разовий вибір: підказка лишається", () => {
        const { result, rerender } = setup();
        rerender({ key: "k1", list: "b", pref: "", tried: false });
        expect(result.current.equipmentChanged).toBe(true);
        rerender({ key: "k2", list: "b", pref: "grill", tried: false });
        expect(result.current.equipmentChanged).toBe(true);
        rerender({ key: "k1", list: "b", pref: "", tried: false });
        expect(result.current.equipmentChanged).toBe(true);
      });

      it("список -> повернення добірки з кешу: підказка знята", () => {
        const { result, rerender } = setup();
        rerender({ key: "k1", list: "b", pref: "", tried: false });
        expect(result.current.equipmentChanged).toBe(true);
        readMock.mockReturnValue({
          recipes: [{ id: "x", title: "Курка" }],
          recipesRaw: "",
        });
        rerender({ key: "k0", list: "a", pref: "", tried: false });
        expect(result.current.equipmentChanged).toBe(false);
      });
    });

    describe("разовий вибір (С1)", () => {
      it("зміна лише разового вибору очищає добірку без підказки, і скидання теж", () => {
        readMock.mockReturnValue(null);
        const setters = {
          setRecipes: vi.fn(),
          setRecipesRaw: vi.fn(),
          setRecipesTried: vi.fn(),
        };
        const { result, rerender } = renderHook(
          (p: { key: string; pref: string }) =>
            useNutritionRecipeCache({
              activePage: "menu" as NutritionPage,
              menuSubTab: "recipes" as MenuSubTab,
              recipeCacheKey: p.key,
              equipmentKey: "list",
              preferredKey: p.pref,
              ...setters,
            }),
          { initialProps: { key: "cA", pref: "" } },
        );
        rerender({ key: "cA2", pref: "oven" });
        expect(setters.setRecipes).toHaveBeenCalledWith([]);
        expect(result.current.equipmentChanged).toBe(false);
        setters.setRecipes.mockClear();
        rerender({ key: "cA", pref: "" });
        expect(setters.setRecipes).toHaveBeenCalledWith([]);
        expect(result.current.equipmentChanged).toBe(false);
      });
    });
  });
});
