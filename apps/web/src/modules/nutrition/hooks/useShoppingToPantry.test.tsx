// @vitest-environment jsdom
/**
 * «Покласти куплене в комору»: структурні позиції, зі списку йде лише те, що
 * лягло, неоднозначне лишається і питається на вкладці «Покупки», тост з
 * поверненням.
 */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetAskedShoppingUnits,
  useShoppingToPantry,
} from "./useShoppingToPantry";
import { setShoppingPantryMathEnabled } from "../lib/shoppingPantryMathToggle";
import { nutritionStorage } from "../lib/nutritionStorageInstance";
import { NUTRITION_PANTRY_AMBIGUOUS_UNIT_MEMORY_KEY } from "../lib/pantryAmbiguousUnitMemory";

vi.mock("../lib/nutritionStorage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/nutritionStorage")>()),
  canTransferShoppingToPantry: () => true,
}));

const item = (id: string, name: string, quantity: string) => ({
  id,
  name,
  quantity,
  note: "",
  checked: true,
});

function setup(
  checked: ReturnType<typeof item>[],
  pantryItems: { name: string }[] = [],
  effectiveItems?: { name: string; qty: number | null; unit: string | null }[],
) {
  const lines = [{ itemName: "x" }];
  const pantry = {
    pantryItems,
    ...(effectiveItems ? { effectiveItems } : {}),
    upsertItemForAutoImport: vi.fn(() => lines),
    revertReplenish: vi.fn(),
    removeItem: vi.fn(),
  };
  const list = { categories: [{ name: "Інше", items: checked }] };
  const shopping = {
    shoppingList: list,
    checkedItems: checked,
    removeItems: vi.fn(),
    restoreItems: vi.fn(),
  };
  const toast = { show: vi.fn(() => 1) };
  const { result } = renderHook(() =>
    useShoppingToPantry({
      shopping: shopping as never,
      pantry: pantry as never,
      toast: toast as never,
    }),
  );
  return { result, pantry, shopping, toast, lines, list };
}

beforeEach(() => {
  localStorage.clear();
  resetAskedShoppingUnits();
});

describe("useShoppingToPantry", () => {
  it("передає розібрану кількість і прибирає зі списку лише покладене", () => {
    const { result, pantry, shopping } = setup([
      item("a", "Кефір", "1 л"),
      item("b", "Гречка", "2 кг"),
    ]);
    act(() => result.current.addCheckedToPantry());
    const sent = (
      pantry.upsertItemForAutoImport.mock.calls[0] as unknown[]
    )[0] as {
      name: string;
      qty: number;
      unit: string;
    }[];
    expect(sent.map((i) => [i.name, i.qty, i.unit])).toEqual([
      ["Кефір", 1, "л"],
      ["Гречка", 2, "кг"],
    ]);
    expect(shopping.removeItems).toHaveBeenCalledWith(["a", "b"]);
  });

  it("L1: у комору лягає показане «купити» (35 − 10 = 25), а не повна потреба", () => {
    const { result, pantry } = setup(
      [item("e", "Яйця", "35 шт")],
      [{ name: "яйця" }],
      [{ name: "яйця", qty: 10, unit: "шт" }],
    );
    act(() => result.current.addCheckedToPantry());
    const sent = (
      pantry.upsertItemForAutoImport.mock.calls[0] as unknown[]
    )[0] as { name: string; qty: number; unit: string }[];
    expect(sent.map((i) => [i.name, i.qty, i.unit])).toEqual([
      ["Яйця", 25, "шт"],
    ]);
  });

  it("L1: тумблер «Враховувати комору» вимкнено — кладемо сиру кількість", () => {
    localStorage.setItem(
      "nutrition_shopping_pantry_math_v1",
      JSON.stringify(false),
    );
    const { result, pantry } = setup(
      [item("e", "Яйця", "35 шт")],
      [{ name: "яйця" }],
      [{ name: "яйця", qty: 10, unit: "шт" }],
    );
    act(() => result.current.addCheckedToPantry());
    const sent = (
      pantry.upsertItemForAutoImport.mock.calls[0] as unknown[]
    )[0] as { qty: number }[];
    expect(sent[0]!.qty).toBe(35);
  });

  it("R1: тумблер вимкнено ПІСЛЯ позначення (реактивно) — кладемо ту кількість, що показує екран", () => {
    const { result, pantry } = setup(
      [item("e", "Яйця", "35 шт")],
      [{ name: "яйця" }],
      [{ name: "яйця", qty: 10, unit: "шт" }],
    );
    act(() => setShoppingPantryMathEnabled(false));
    act(() => result.current.addCheckedToPantry());
    const sent = (
      pantry.upsertItemForAutoImport.mock.calls[0] as unknown[]
    )[0] as { qty: number }[];
    expect(sent[0]!.qty).toBe(35);
    act(() => setShoppingPantryMathEnabled(true));
  });

  it("L2в: «Сир 9%» зливається з наявним «сир», а не створює другий рядок", () => {
    const { result, pantry } = setup(
      [item("s", "Сир 9%", "2850 г")],
      [{ name: "сир" }],
      [{ name: "сир", qty: 500, unit: "г" }],
    );
    act(() => result.current.addCheckedToPantry());
    const sent = (
      pantry.upsertItemForAutoImport.mock.calls[0] as unknown[]
    )[0] as { name: string; qty: number }[];
    expect(sent[0]!.name).toBe("сир");
    expect(sent[0]!.qty).toBe(2350);
  });

  it("«Нутелла 350» лишається в списку і питається тут же; відповідь кладе й прибирає", () => {
    const { result, pantry, shopping } = setup([
      item("a", "Кефір", "1 л"),
      item("n", "Нутелла", "350"),
    ]);
    act(() => result.current.addCheckedToPantry());
    // Лягло лише Кефір: Нутелла чекає відповіді.
    expect(shopping.removeItems).toHaveBeenCalledWith(["a"]);
    expect(result.current.ambiguousItems.map((i) => i.name)).toEqual([
      "Нутелла",
    ]);
    expect(result.current.ambiguousShopIds.has("n")).toBe(true);
    // Лічильник «Покласти N» не рахує того, що чекає відповіді.
    expect(result.current.readyCount).toBe(1);

    act(() => result.current.resolveAmbiguous(0, "г"));
    const second = (
      pantry.upsertItemForAutoImport.mock.calls[1] as unknown[]
    )[0] as {
      name: string;
      qty: number;
      unit: string;
    }[];
    expect(second[0]).toMatchObject({ name: "Нутелла", qty: 350, unit: "г" });
    expect(shopping.removeItems).toHaveBeenLastCalledWith(["n"]);
    expect(result.current.ambiguousItems).toEqual([]);
  });

  it("відкат, що нічого не зміг відняти (змінено вимір), показує чесний тост", () => {
    const { result, pantry, toast } = setup([item("a", "Молоко", "1 л")]);
    pantry.revertReplenish.mockReturnValue({ unreverted: 1 } as never);
    const warning = vi.fn();
    Object.assign(toast, { warning });
    act(() => result.current.addCheckedToPantry());
    const call = toast.show.mock.calls[0] as unknown as [
      string,
      string,
      number,
      { onClick: () => void },
    ];
    act(() => call[3].onClick());
    expect(warning).toHaveBeenCalledWith(
      "Не вдалося повернути: позицію змінено",
    );
  });

  it("відмова від питання лишає позицію в списку й нічого не пише", () => {
    const { result, pantry, shopping } = setup([item("n", "Нутелла", "350")]);
    act(() => result.current.addCheckedToPantry());
    expect(pantry.upsertItemForAutoImport).not.toHaveBeenCalled();
    act(() => result.current.dismissAmbiguous(0));
    expect(shopping.removeItems).not.toHaveBeenCalled();
    expect(result.current.ambiguousItems).toEqual([]);
  });

  it("тост «N позицій у коморі» з поверненням: відкат комори і списку", () => {
    const { result, pantry, shopping, toast, lines, list } = setup([
      item("a", "Кефір", "1 л"),
      item("s", "Сіль", ""),
    ]);
    act(() => result.current.addCheckedToPantry());
    const call = toast.show.mock.calls[0] as unknown as [
      string,
      string,
      number,
      { onClick: () => void },
    ];
    expect(call[0]).toBe("2 позиції у коморі");
    act(() => call[3].onClick());
    expect(pantry.revertReplenish).toHaveBeenCalledWith(lines);
    // Гола «Сіль» нової позиції не має лінії відкату: прибирається за назвою.
    expect(pantry.removeItem).toHaveBeenCalledWith("Сіль");
    expect(shopping.restoreItems).toHaveBeenCalledWith([
      { categoryName: "Інше", item: list.categories[0]!.items[0] },
      { categoryName: "Інше", item: list.categories[0]!.items[1] },
    ]);
  });

  it("запамʼятана відповідь не питає вдруге", () => {
    nutritionStorage.writeJSON(NUTRITION_PANTRY_AMBIGUOUS_UNIT_MEMORY_KEY, {
      нутелла: "г",
    });
    const { result, pantry } = setup([item("n", "Нутелла", "350")]);
    act(() => result.current.addCheckedToPantry());
    expect(result.current.ambiguousItems).toEqual([]);
    const sent = (
      pantry.upsertItemForAutoImport.mock.calls[0] as unknown[]
    )[0] as {
      unit: string;
    }[];
    expect(sent[0]).toMatchObject({ unit: "г" });
  });

  it("позицію зняли з позначки: питання зникає й не вискакує знову само", () => {
    const n = item("n", "Нутелла", "350");
    const pantry = {
      pantryItems: [],
      upsertItemForAutoImport: vi.fn(() => []),
      revertReplenish: vi.fn(),
      removeItem: vi.fn(),
    };
    let checked = [n];
    const shopping = {
      shoppingList: { categories: [{ name: "Інше", items: [n] }] },
      get checkedItems() {
        return checked;
      },
      removeItems: vi.fn(),
      restoreItems: vi.fn(),
    };
    const { result, rerender } = renderHook(() =>
      useShoppingToPantry({
        shopping: shopping as never,
        pantry: pantry as never,
        toast: { show: vi.fn(() => 1) } as never,
      }),
    );
    act(() => result.current.addCheckedToPantry());
    expect(result.current.ambiguousItems).toHaveLength(1);
    checked = [];
    rerender();
    expect(result.current.ambiguousItems).toEqual([]);
    checked = [n];
    rerender();
    expect(result.current.ambiguousItems).toEqual([]);
  });

  it("відповідь «г» кладе поточну кількість позиції, а не знімок питання", () => {
    const n = item("n", "Нутелла", "350");
    const pantry = {
      pantryItems: [],
      upsertItemForAutoImport: vi.fn(() => []),
      revertReplenish: vi.fn(),
      removeItem: vi.fn(),
    };
    let checked = [n];
    const shopping = {
      shoppingList: { categories: [{ name: "Інше", items: [n] }] },
      get checkedItems() {
        return checked;
      },
      removeItems: vi.fn(),
      restoreItems: vi.fn(),
    };
    const { result, rerender } = renderHook(() =>
      useShoppingToPantry({
        shopping: shopping as never,
        pantry: pantry as never,
        toast: { show: vi.fn(() => 1) } as never,
      }),
    );
    act(() => result.current.addCheckedToPantry());
    // Людина виправила кількість у списку, поки питання висіло.
    checked = [{ ...n, quantity: "400" }];
    rerender();
    act(() => result.current.resolveAmbiguous(0, "г"));
    const sent = (
      pantry.upsertItemForAutoImport.mock.calls[0] as unknown[]
    )[0] as {
      qty: number;
      unit: string;
    }[];
    expect(sent[0]).toMatchObject({ qty: 400, unit: "г" });
  });

  it("питання повертається після виходу з вкладки (розмонтування) без повторного «Покласти»", () => {
    const n = item("n", "Нутелла", "350");
    const pantry = {
      pantryItems: [],
      upsertItemForAutoImport: vi.fn(() => []),
      revertReplenish: vi.fn(),
      removeItem: vi.fn(),
    };
    const shopping = {
      shoppingList: { categories: [{ name: "Інше", items: [n] }] },
      checkedItems: [n],
      removeItems: vi.fn(),
      restoreItems: vi.fn(),
    };
    const mount = () =>
      renderHook(() =>
        useShoppingToPantry({
          shopping: shopping as never,
          pantry: pantry as never,
          toast: { show: vi.fn(() => 1) } as never,
        }),
      );
    const first = mount();
    act(() => first.result.current.addCheckedToPantry());
    expect(first.result.current.ambiguousItems).toHaveLength(1);
    first.unmount();

    const second = mount();
    expect(second.result.current.ambiguousItems.map((i) => i.name)).toEqual([
      "Нутелла",
    ]);
    expect(second.result.current.ambiguousShopIds.has("n")).toBe(true);
    expect(pantry.upsertItemForAutoImport).not.toHaveBeenCalled();
  });
});
