// @vitest-environment jsdom
/**
 * Last validated: 2026-06-23
 * Status: Active
 * Unit tests for the `useShoppingList` hook.
 */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

let firstPullPending = false;
vi.mock("./usePantryFirstPullPending", () => ({
  usePantryFirstPullPending: () => firstPullPending,
}));
const persistShoppingList = vi.fn((_l: unknown) => true);
vi.mock("../lib/shoppingListStorage", async () => {
  const actual = await vi.importActual<
    typeof import("../lib/shoppingListStorage")
  >("../lib/shoppingListStorage");
  return {
    ...actual,
    persistShoppingList: (l: unknown) => persistShoppingList(l),
  };
});

import { useShoppingList } from "./useShoppingList";
import { pickShoppingEntries } from "../lib/shoppingListRestore";

const CATEGORIES = [
  {
    name: "Молочка",
    items: [
      { id: "i1", name: "Молоко", quantity: "", note: "", checked: false },
      { id: "i2", name: "Сир", quantity: "", note: "", checked: false },
    ],
  },
];

beforeEach(() => {
  localStorage.clear();
  firstPullPending = false;
  persistShoppingList.mockReset().mockReturnValue(true);
});

describe("useShoppingList", () => {
  it("starts empty and accepts a generated list", () => {
    const { result } = renderHook(() => useShoppingList());
    expect(result.current.shoppingList.categories).toEqual([]);
    expect(persistShoppingList).not.toHaveBeenCalled();

    act(() => {
      result.current.setGeneratedList(CATEGORIES);
    });
    expect(result.current.shoppingList.categories).toHaveLength(1);
    expect(result.current.checkedItems).toEqual([]);
  });

  it("normalizes a null generated list to empty categories", () => {
    const { result } = renderHook(() => useShoppingList());
    act(() => {
      result.current.setGeneratedList(null);
    });
    expect(result.current.shoppingList.categories).toEqual([]);
  });

  it("toggles an item and surfaces it in checkedItems", () => {
    const { result } = renderHook(() => useShoppingList());
    act(() => {
      result.current.setGeneratedList(CATEGORIES);
    });
    act(() => result.current.toggle("Молочка", "i1"));
    expect(result.current.checkedItems.map((x) => x.id)).toContain("i1");
  });

  it("зберігає дві послідовні відмітки з одного рендера", () => {
    const { result } = renderHook(() => useShoppingList());
    act(() => {
      result.current.setGeneratedList(CATEGORIES);
    });
    persistShoppingList.mockClear();

    act(() => {
      result.current.toggle("Молочка", "i1");
      result.current.toggle("Молочка", "i2");
    });

    expect(result.current.checkedItems.map((item) => item.id)).toEqual([
      "i1",
      "i2",
    ]);
    expect(persistShoppingList).toHaveBeenCalledTimes(2);
  });

  it("clears checked items", () => {
    const { result } = renderHook(() => useShoppingList());
    act(() => {
      result.current.setGeneratedList(CATEGORIES);
    });
    act(() => result.current.toggle("Молочка", "i1"));
    act(() => result.current.clearChecked());
    expect(result.current.checkedItems).toEqual([]);
    // unchecked item survives
    expect(
      result.current.shoppingList.categories[0]?.items.some(
        (x) => x.id === "i2",
      ),
    ).toBe(true);
  });

  it("clears the whole list", () => {
    const { result } = renderHook(() => useShoppingList());
    act(() => {
      result.current.setGeneratedList(CATEGORIES);
    });
    act(() => result.current.clearAll());
    expect(result.current.shoppingList.categories).toEqual([]);
  });

  it("adds a manual item into the default category", () => {
    const { result } = renderHook(() => useShoppingList());
    act(() => {
      result.current.addItem({ name: "Хліб" });
    });
    const items = result.current.shoppingList.categories.flatMap(
      (c) => c.items,
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ name: "Хліб", source: "manual" });
  });

  it("ignores an empty/whitespace-only manual item name", () => {
    const { result } = renderHook(() => useShoppingList());
    act(() => {
      result.current.addItem({ name: "   " });
    });
    expect(result.current.shoppingList.categories).toEqual([]);
  });

  it("keeps a manually added item across AI list regeneration", () => {
    const { result } = renderHook(() => useShoppingList());
    const finishGeneration = result.current.setGeneratedList;
    act(() => {
      result.current.addItem({ name: "Ручний хліб" });
    });
    act(() => {
      finishGeneration(CATEGORIES);
    });

    const names = result.current.shoppingList.categories.flatMap((c) =>
      c.items.map((i) => i.name),
    );
    expect(names).toContain("Ручний хліб");
    expect(names).toContain("Молоко");
    expect(names).toContain("Сир");
  });

  it("a second regeneration still keeps the manual item, but replaces the prior AI batch", () => {
    const { result } = renderHook(() => useShoppingList());
    act(() => {
      result.current.addItem({ name: "Ручний хліб" });
    });
    act(() => {
      result.current.setGeneratedList(CATEGORIES);
    });
    act(() => {
      result.current.setGeneratedList([
        {
          name: "Овочі",
          items: [
            {
              id: "v1",
              name: "Морква",
              quantity: "",
              note: "",
              checked: false,
            },
          ],
        },
      ]);
    });

    const names = result.current.shoppingList.categories.flatMap((c) =>
      c.items.map((i) => i.name),
    );
    expect(names).toContain("Ручний хліб");
    expect(names).toContain("Морква");
    expect(names).not.toContain("Молоко");
    expect(names).not.toContain("Сир");
  });

  it("removeItems прибирає лише названі позиції й порожні категорії", () => {
    const { result } = renderHook(() => useShoppingList());
    act(() => {
      result.current.setGeneratedList(CATEGORIES);
    });
    act(() => result.current.removeItems(["i1"]));
    expect(
      result.current.shoppingList.categories[0]!.items.map((x) => x.id),
    ).toEqual(["i2"]);
    act(() => result.current.removeItems(["i2"]));
    expect(result.current.shoppingList.categories).toEqual([]);
  });

  it("restoreItems повертає лише прибрані позиції й не стирає нове", () => {
    const { result } = renderHook(() => useShoppingList());
    act(() => {
      result.current.setGeneratedList(CATEGORIES);
    });
    const removed = pickShoppingEntries(result.current.shoppingList);
    act(() => result.current.clearAll());
    expect(result.current.shoppingList.categories).toEqual([]);
    // Поки діє «Повернути», людина додала своє.
    act(() => {
      result.current.addItem({ name: "Хліб" });
    });
    act(() => result.current.restoreItems(removed));
    const names = result.current.shoppingList.categories.flatMap((c) =>
      c.items.map((i) => i.name),
    );
    expect(names.sort()).toEqual(["Молоко", "Сир", "Хліб"].sort());
    // Повторне повернення нічого не дублює.
    act(() => result.current.restoreItems(removed));
    expect(
      result.current.shoppingList.categories.flatMap((c) => c.items),
    ).toHaveLength(3);
  });

  it("до першого pull порожній список не приймає ручних позицій", () => {
    firstPullPending = true;
    const { result } = renderHook(() => useShoppingList());
    expect(result.current.syncing).toBe(true);
    act(() => {
      result.current.addItem({ name: "Хліб" });
    });
    expect(result.current.shoppingList.categories).toEqual([]);
  });

  it("запис, відкинутий гейтом, дає storageErr лише після дії людини", () => {
    persistShoppingList.mockReturnValue(false);
    const { result } = renderHook(() => useShoppingList());
    expect(result.current.storageErr).toBe("");
    let accepted: unknown;
    act(() => {
      accepted = result.current.addItem({ name: "Хліб" });
    });
    expect(accepted).toBe(false);
    expect(result.current.shoppingList.categories).toEqual([]);
    expect(result.current.storageErr).toMatch(/не збережено/);
    persistShoppingList.mockReturnValue(true);
    act(() => {
      accepted = result.current.addItem({ name: "Хліб" });
    });
    expect(accepted).toBe(true);
    expect(
      result.current.shoppingList.categories.flatMap((c) => c.items),
    ).toMatchObject([{ name: "Хліб" }]);
    expect(result.current.storageErr).toBe("");
  });
});
