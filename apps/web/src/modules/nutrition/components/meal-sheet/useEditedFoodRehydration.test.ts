// @vitest-environment jsdom
/**
 * Last validated: 2026-09-03
 * Status: Active
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const getFoodById = vi.hoisted(() => vi.fn());
vi.mock("../../lib/foodDb/foodDb", () => ({ getFoodById }));

import { GENERIC_FOODS } from "@sergeant/shared/data/genericFoods";
import {
  per100FromMeal,
  useEditedFoodRehydration,
} from "./useEditedFoodRehydration";

const FOOD = {
  id: "f1",
  name: "Курка",
  brand: "Наша Ряба",
  defaultGrams: 100,
  per100: { kcal: 110, protein_g: 23, fat_g: 2, carbs_g: 0 },
};

afterEach(() => vi.clearAllMocks());

describe("useEditedFoodRehydration", () => {
  // Ядро фікса: без цього читання аркуш редагування не мав ні поля ваги,
  // ні перерахунку — `PickedFoodCard` рендериться лише під `pickedFood`.
  it("піднімає продукт редагованого прийому з бази", async () => {
    getFoodById.mockResolvedValue(FOOD);
    const setPickedFood = vi.fn();
    const { result } = renderHook(() =>
      useEditedFoodRehydration({
        open: true,
        meal: { id: "m1", foodId: "f1", macroSource: "productDb" },
        setPickedFood,
      }),
    );

    await waitFor(() => expect(result.current.rehydrated).toBe(true));
    expect(setPickedFood).toHaveBeenCalledWith(
      expect.objectContaining({ id: "f1", per100: FOOD.per100 }),
    );
  });

  // Аудит A72: продукт виправили з 330 на 350 ккал уже після запису. Зміна
  // ваги 200→150 г мала б дати 495 ккал від етикетки запису, а давала 525.
  it("бере per100 зі знімка запису, а не з виправленого пізніше продукту", async () => {
    getFoodById.mockResolvedValue({
      ...FOOD,
      per100: { kcal: 350, protein_g: 10, fat_g: 5, carbs_g: 60 },
    });
    const setPickedFood = vi.fn();
    const { result } = renderHook(() =>
      useEditedFoodRehydration({
        open: true,
        meal: {
          id: "m1",
          foodId: "f1",
          macroSource: "productDb",
          amount_g: 200,
          macros: { kcal: 660, protein_g: 20, fat_g: 10, carbs_g: 120 },
        },
        setPickedFood,
      }),
    );

    await waitFor(() => expect(result.current.rehydrated).toBe(true));
    expect(setPickedFood).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "f1",
        name: "Курка",
        per100: { kcal: 330, protein_g: 10, fat_g: 5, carbs_g: 60 },
      }),
    );
  });

  // Рішення власника 2026-11-30: запис Сержанта з чату (130 г, 320 ккал)
  // мав редагуватись за вагою, а відкривався як «Вручну».
  it("запис Сержанта з вагою отримує поле ваги з етикеткою з порції", async () => {
    const setPickedFood = vi.fn();
    const { result } = renderHook(() =>
      useEditedFoodRehydration({
        open: true,
        meal: {
          id: "m_chat",
          name: "Сирний коржик",
          foodId: null,
          macroSource: "chatAI",
          amount_g: 130,
          macros: { kcal: 320, protein_g: 22, fat_g: 15, carbs_g: 24 },
        },
        setPickedFood,
      }),
    );

    await waitFor(() => expect(result.current.rehydrated).toBe(true));
    expect(getFoodById).not.toHaveBeenCalled();
    expect(setPickedFood).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Сирний коржик",
        defaultGrams: 130,
        fromPortion: true,
        per100: {
          kcal: 246.15,
          protein_g: 16.92,
          fat_g: 11.54,
          carbs_g: 18.46,
        },
      }),
    );
  });

  it("ручний підсумок (`manual`) з вагою поля ваги не отримує", async () => {
    const setPickedFood = vi.fn();
    renderHook(() =>
      useEditedFoodRehydration({
        open: true,
        meal: {
          id: "m_manual",
          foodId: null,
          macroSource: "manual",
          amount_g: 130,
          macros: { kcal: 320 },
        },
        setPickedFood,
      }),
    );
    await Promise.resolve();
    expect(setPickedFood).not.toHaveBeenCalled();
  });

  it("нічого не читає при створенні нового прийому", () => {
    renderHook(() =>
      useEditedFoodRehydration({
        open: true,
        meal: null,
        setPickedFood: vi.fn(),
      }),
    );
    expect(getFoodById).not.toHaveBeenCalled();
  });

  it("не позначає відновленням продукт, якого вже немає в базі", async () => {
    getFoodById.mockResolvedValue(null);
    const setPickedFood = vi.fn();
    const { result } = renderHook(() =>
      useEditedFoodRehydration({
        open: true,
        meal: { id: "m1", foodId: "gone", macroSource: "productDb" },
        setPickedFood,
      }),
    );

    await waitFor(() => expect(getFoodById).toHaveBeenCalled());
    expect(setPickedFood).not.toHaveBeenCalled();
    expect(result.current.rehydrated).toBe(false);
  });

  // Далі будь-який вибір — дія людини, і глушити перерахунок під нього
  // означало б лишити її з макросами від попереднього продукту.
  it("`clear()` знімає позначку, коли людина йде обирати інший продукт", async () => {
    getFoodById.mockResolvedValue(FOOD);
    const { result } = renderHook(() =>
      useEditedFoodRehydration({
        open: true,
        meal: { id: "m1", foodId: "f1", macroSource: "productDb" },
        setPickedFood: vi.fn(),
      }),
    );

    await waitFor(() => expect(result.current.rehydrated).toBe(true));
    act(() => result.current.clear());
    expect(result.current.rehydrated).toBe(false);
  });

  it("закритий аркуш не вважається відновленим", () => {
    const { result } = renderHook(() =>
      useEditedFoodRehydration({
        open: false,
        meal: { id: "m1", foodId: "f1", macroSource: "productDb" },
        setPickedFood: vi.fn(),
      }),
    );
    expect(getFoodById).not.toHaveBeenCalled();
    expect(result.current.rehydrated).toBe(false);
  });

  // Ревʼю PR #1053. `cancelled` живе в замиканні ефекту, а `clear()` ефект не
  // перезапускає — тож без лічильника поколінь відповідь, яка приїхала ПІСЛЯ
  // того, як людина пішла по інший продукт, ставила старий продукт поверх її
  // нового вибору, і прийом зберігався з чужими макросами.
  it("відповідь, що прийшла після `clear()`, уже нічого не ставить", async () => {
    let release: (food: unknown) => void = () => {};
    getFoodById.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    const setPickedFood = vi.fn();
    const { result } = renderHook(() =>
      useEditedFoodRehydration({
        open: true,
        meal: { id: "m1", foodId: "f1", macroSource: "productDb" },
        setPickedFood,
      }),
    );

    await waitFor(() => expect(getFoodById).toHaveBeenCalled());
    act(() => result.current.clear());

    await act(async () => {
      release(FOOD);
      await Promise.resolve();
    });

    expect(setPickedFood).not.toHaveBeenCalled();
    expect(result.current.rehydrated).toBe(false);
  });

  // ux-13: на іншому пристрої локальної foodDb з `food_<uuid>` немає, і поле
  // ваги зникало. Прийом сам несе порцію, тож етикетка виводиться з неї.
  describe("продукту немає в локальній базі (інший пристрій)", () => {
    it("відновлює per100 з порції прийому productDb", async () => {
      getFoodById.mockResolvedValue(null);
      const setPickedFood = vi.fn();
      const { result } = renderHook(() =>
        useEditedFoodRehydration({
          open: true,
          meal: {
            id: "m1",
            name: "Яйце куряче",
            foodId: "food_x",
            macroSource: "productDb",
            amount_g: 120,
            macros: { kcal: 172, protein_g: 15, fat_g: 13, carbs_g: 1 },
          },
          setPickedFood,
        }),
      );

      await waitFor(() => expect(result.current.rehydrated).toBe(true));
      const picked = setPickedFood.mock.calls[0]![0];
      expect(picked).toMatchObject({ id: "food_x", name: "Яйце куряче" });
      expect(picked.per100.kcal).toBeCloseTo(143, 0);
      expect(picked.per100.protein_g).toBeCloseTo(12.5, 1);
    });

    it("не вигадує продукт для ручного прийому", async () => {
      getFoodById.mockResolvedValue(null);
      const setPickedFood = vi.fn();
      const { result } = renderHook(() =>
        useEditedFoodRehydration({
          open: true,
          meal: {
            id: "m1",
            name: "Суп",
            foodId: "food_x",
            macroSource: "manual",
            amount_g: 120,
            macros: { kcal: 172, protein_g: 15, fat_g: 13, carbs_g: 1 },
          },
          setPickedFood,
        }),
      );

      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(setPickedFood).not.toHaveBeenCalled();
      expect(result.current.rehydrated).toBe(false);
    });

    it("`gen_<slug>` відновлюється зі спільного корпусу GENERIC_FOODS", async () => {
      getFoodById.mockResolvedValue(null);
      const generic = GENERIC_FOODS[0]!;
      const setPickedFood = vi.fn();
      const { result } = renderHook(() =>
        useEditedFoodRehydration({
          open: true,
          // Без ваги: відновлення має спрацювати саме по id.
          meal: {
            id: "m1",
            foodId: `gen_${generic.slug}`,
            macroSource: "productDb",
          },
          setPickedFood,
        }),
      );

      await waitFor(() => expect(result.current.rehydrated).toBe(true));
      expect(setPickedFood).toHaveBeenCalledWith(
        expect.objectContaining({
          id: `gen_${generic.slug}`,
          name: generic.name,
          per100: generic.per100,
        }),
      );
    });

    // Ревʼю ux-13: ручна правка КБЖВ лишає `foodId`, але ставить `manual`.
    // Відновлений продукт відкрив би поле ваги, і його зміна затерла б ручні
    // цифри значенням з каталогу.
    it("`gen_<slug>` з macroSource manual не відновлюється", async () => {
      getFoodById.mockResolvedValue(null);
      const generic = GENERIC_FOODS[0]!;
      const setPickedFood = vi.fn();
      const { result } = renderHook(() =>
        useEditedFoodRehydration({
          open: true,
          meal: {
            id: "m1",
            name: generic.name,
            foodId: `gen_${generic.slug}`,
            macroSource: "manual",
            amount_g: 200,
            macros: { kcal: 999, protein_g: 1, fat_g: 1, carbs_g: 1 },
          },
          setPickedFood,
        }),
      );

      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(setPickedFood).not.toHaveBeenCalled();
      expect(result.current.rehydrated).toBe(false);
    });

    it("локальний продукт з macroSource manual не відновлюється", async () => {
      getFoodById.mockResolvedValue(FOOD);
      const setPickedFood = vi.fn();
      const { result } = renderHook(() =>
        useEditedFoodRehydration({
          open: true,
          meal: { id: "m1", foodId: "f1", macroSource: "manual" },
          setPickedFood,
        }),
      );

      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(setPickedFood).not.toHaveBeenCalled();
      expect(result.current.rehydrated).toBe(false);
    });

    // Відома межа ланки 3 (див. шапку хука): рядок `productDb`, збережений до
    // фіксу ux-13 з ручно виправленими КБЖВ, неможливо відрізнити від прийому
    // з бази. Етикета виводиться з ручних цифр, тож вага потім масштабує їх
    // пропорційно. Тест фіксує це поводження, щоб воно не змінилось мовчки.
    it("старий рядок productDb з ручними КБЖВ відновлюється з per100 з порції", async () => {
      getFoodById.mockResolvedValue(null);
      const setPickedFood = vi.fn();
      const { result } = renderHook(() =>
        useEditedFoodRehydration({
          open: true,
          meal: {
            id: "m1",
            name: "Гречка",
            foodId: "food_legacy",
            macroSource: "productDb",
            amount_g: 150,
            // 200 ккал на 150 г — ручна цифра, не добуток каталожного per100.
            macros: { kcal: 200, protein_g: 8, fat_g: 2, carbs_g: 40 },
          },
          setPickedFood,
        }),
      );

      await waitFor(() => expect(result.current.rehydrated).toBe(true));
      const picked = setPickedFood.mock.calls[0]![0];
      expect(picked.per100.kcal).toBeCloseTo(133.33, 1);
      expect(picked.defaultGrams).toBe(150);
    });

    it("`per100FromMeal` не вигадує нулі для невідомих нутрієнтів", () => {
      expect(
        per100FromMeal(200, {
          kcal: 220,
          protein_g: null,
          fat_g: undefined,
          carbs_g: 0,
        }),
      ).toEqual({ kcal: 110, protein_g: null, fat_g: null, carbs_g: 0 });
    });

    it("`per100FromMeal` відхиляє нульову вагу й порожні макроси", () => {
      expect(per100FromMeal(0, { kcal: 100 })).toBeNull();
      expect(per100FromMeal(null, { kcal: 100 })).toBeNull();
      expect(per100FromMeal(100, { kcal: null })).toBeNull();
      expect(per100FromMeal(100, null)).toBeNull();
    });
  });
});
