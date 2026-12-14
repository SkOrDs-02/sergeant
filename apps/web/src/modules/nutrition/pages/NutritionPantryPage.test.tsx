// @vitest-environment jsdom
// Last validated: 2026-09-26
// Status: Active
//
// audit-08 F12 — NutritionPantryPage page-level test coverage.
//
// NutritionPantryPage is a props-driven wrapper that:
//   • renders a SubTabs segmented-control switching between "items" and "shopping"
//   • shows PantryCard when pantrySubTab === "items"
//   • shows ShoppingListCard when pantrySubTab === "shopping"
//   • wires undo-toast on removeItemAtOrByName
//   • exposes scan-status text when pantryScanStatus is non-empty
//   • opens the scanner on onScanBarcode
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { describe, expect, it, vi, afterEach, beforeEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { useNutritionPantries } from "../hooks/useNutritionPantries";
import type { useShoppingList } from "../hooks/useShoppingList";
import type { useToast } from "@shared/hooks/useToast";
import { NutritionPantryPage } from "./NutritionPantryPage";

// ---------------------------------------------------------------------------
// Mock heavy children — we are testing the page's wiring, not child internals.
// ---------------------------------------------------------------------------
vi.mock("../components/PantryCard", () => ({
  PantryCard: ({
    removeItemAtOrByName,
    onScanBarcode,
    placeSelector,
  }: {
    removeItemAtOrByName: (idx: number, name?: string) => void;
    onScanBarcode: () => void;
    placeSelector?: ReactNode;
  }) => (
    <div data-testid="pantry-card">
      {placeSelector}
      <button onClick={() => removeItemAtOrByName(0, "Молоко")}>
        Видалити Молоко
      </button>
      <button onClick={onScanBarcode}>Сканувати штрих-код</button>
    </div>
  ),
}));

const { shoppingCardProps, useSavedRecipesMock } = vi.hoisted(() => ({
  shoppingCardProps: {
    current: undefined as Record<string, unknown> | undefined,
  },
  useSavedRecipesMock: vi.fn(),
}));

vi.mock("../components/ShoppingListCard", () => ({
  ShoppingListCard: (props: Record<string, unknown>) => {
    shoppingCardProps.current = props;
    return <div data-testid="shopping-list-card">Shopping</div>;
  },
}));

// Збережені рецепти читаються з IndexedDB - у тесті сторінки це зайве.
vi.mock("../hooks/useSavedRecipes", () => ({
  useSavedRecipes: (enabled: boolean) => useSavedRecipesMock(enabled),
}));

// SubTabs is small enough to keep real — it only renders buttons.

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function makePantry(
  override?: Partial<ReturnType<typeof useNutritionPantries>>,
): ReturnType<typeof useNutritionPantries> {
  return {
    pantries: [{ id: "home", name: "Дім", items: [], text: "" }],
    activePantryId: "home",
    setActivePantryId: vi.fn(),
    activePantry: { id: "home", name: "Дім", items: [], text: "" },
    pantryText: "",
    pantryItems: [{ name: "Молоко", qty: 1, unit: "л", notes: null }],
    newItemName: "",
    setNewItemName: vi.fn(),
    pantryManagerOpen: false,
    setPantryManagerOpen: vi.fn(),
    placeFilter: null,
    setPlaceFilter: vi.fn(),
    pantryForm: { mode: "idle", name: "", err: "" },
    setPantryForm: vi.fn(),
    confirmDeleteOpen: false,
    setConfirmDeleteOpen: vi.fn(),
    itemEdit: { open: false, idx: -1, name: "", qty: "", unit: "", err: "" },
    setItemEdit: vi.fn(),
    upsertItem: vi.fn(),
    removeItem: vi.fn(),
    editItemAt: vi.fn(),
    removeItemAt: vi.fn(),
    beginRenamePantry: vi.fn(),
    beginCreatePantry: vi.fn(),
    beginDeletePantry: vi.fn(),
    onSavePantryForm: vi.fn(),
    onConfirmDeletePantry: vi.fn(),
    onSaveItemEdit: vi.fn(),
    setPantryText: vi.fn(),
    effectiveItems: [{ name: "Молоко", qty: 1, unit: "л", notes: null }],
    pantrySummary: "Молоко",
    parsePantry: vi.fn(),
    pantryStorageErr: "",
    consumePantryItem: vi.fn(),
    variantChoice: null,
    resolveVariantChoice: vi.fn(),
    ...override,
  } as ReturnType<typeof useNutritionPantries>;
}

function makeShopping(
  override?: Partial<ReturnType<typeof useShoppingList>>,
): ReturnType<typeof useShoppingList> {
  return {
    shoppingList: { categories: [] },
    toggle: vi.fn(),
    clearChecked: vi.fn(),
    clearAll: vi.fn(),
    setGeneratedList: vi.fn(),
    addItem: vi.fn(),
    checkedItems: [],
    removeItems: vi.fn(),
    restoreItems: vi.fn(),
    syncing: false,
    storageErr: "",
    ...override,
  } as ReturnType<typeof useShoppingList>;
}

function makeToast(): ReturnType<typeof useToast> {
  return {
    show: vi.fn(() => 1),
    success: vi.fn(() => 1),
    error: vi.fn(() => 1),
    info: vi.fn(() => 1),
    warning: vi.fn(() => 1),
    dismiss: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    toasts: [],
    afterGone: vi.fn(),
  } as ReturnType<typeof useToast>;
}

function renderPantryPage(
  overrides: {
    pantry?: Partial<ReturnType<typeof useNutritionPantries>>;
    pantrySubTab?: "items" | "shopping";
    pantryScanStatus?: string;
    toast?: ReturnType<typeof useToast>;
    setPantrySubTab?: (id: "items" | "shopping") => void;
    setPantryScanStatus?: Dispatch<SetStateAction<string>>;
    setPantryScannerOpen?: Dispatch<SetStateAction<boolean>>;
    pantryBarcodeNotice?: {
      kind: "not-found" | "unavailable";
      code: string;
    } | null;
    onRetryPantryBarcode?: () => void;
    onDismissPantryBarcodeNotice?: () => void;
    shopping?: Partial<ReturnType<typeof useShoppingList>>;
  } = {},
) {
  const pantry = makePantry(overrides.pantry);
  const shopping = makeShopping(overrides.shopping);
  const toast = overrides.toast ?? makeToast();
  const setPantrySubTab = overrides.setPantrySubTab ?? vi.fn();
  const setPantryScanStatus: Dispatch<SetStateAction<string>> =
    overrides.setPantryScanStatus ??
    (vi.fn<(v: SetStateAction<string>) => void>() as Dispatch<
      SetStateAction<string>
    >);
  const setPantryScannerOpen: Dispatch<SetStateAction<boolean>> =
    overrides.setPantryScannerOpen ??
    (vi.fn<(v: SetStateAction<boolean>) => void>() as Dispatch<
      SetStateAction<boolean>
    >);

  render(
    <NutritionPantryPage
      pantry={pantry}
      shopping={shopping}
      recipes={[]}
      weekPlan={null}
      shoppingBusy={false}
      busy={false}
      pantrySubTab={overrides.pantrySubTab ?? "items"}
      setPantrySubTab={setPantrySubTab}
      pantryScanStatus={overrides.pantryScanStatus ?? ""}
      setPantryScanStatus={setPantryScanStatus}
      setPantryScannerOpen={setPantryScannerOpen}
      pantryBarcodeNotice={overrides.pantryBarcodeNotice ?? null}
      onRetryPantryBarcode={overrides.onRetryPantryBarcode ?? vi.fn()}
      onDismissPantryBarcodeNotice={
        overrides.onDismissPantryBarcodeNotice ?? vi.fn()
      }
      toast={toast}
      generateShoppingList={vi.fn()}
      shoppingToPantry={{
        readyCount: 0,
        addCheckedToPantry: vi.fn(),
        ambiguousItems: [],
        ambiguousShopIds: new Set(),
        resolveAmbiguous: vi.fn(),
        dismissAmbiguous: vi.fn(),
      }}
    />,
  );

  return {
    pantry,
    shopping,
    toast,
    setPantrySubTab,
    setPantryScanStatus,
    setPantryScannerOpen,
  };
}

beforeEach(() => {
  shoppingCardProps.current = undefined;
  useSavedRecipesMock.mockReset();
  useSavedRecipesMock.mockReturnValue({ saved: [], busy: false, error: false });
});

afterEach(() => cleanup());

describe("NutritionPantryPage", () => {
  it("збережені рецепти читаються лише на вкладці «Покупки»", () => {
    renderPantryPage({ pantrySubTab: "items" });
    expect(useSavedRecipesMock).toHaveBeenLastCalledWith(false);
    cleanup();
    renderPantryPage({ pantrySubTab: "shopping" });
    expect(useSavedRecipesMock).toHaveBeenLastCalledWith(true);
  });

  it("віддає ShoppingListCard збережені рецепти й стан їх читання", () => {
    const savedRecipes = [{ id: "s1", title: "Борщ" }];
    useSavedRecipesMock.mockReturnValue({
      saved: savedRecipes,
      busy: true,
      error: true,
    });
    renderPantryPage({ pantrySubTab: "shopping" });
    expect(shoppingCardProps.current).toMatchObject({
      savedRecipes,
      savedRecipesBusy: true,
      savedRecipesError: true,
    });
  });

  it("«Видалити позначені» і «Очистити» дають тост із поверненням списку зі знімка", () => {
    const list = {
      categories: [
        {
          name: "Молочні",
          items: [
            { id: "a", name: "Сир", quantity: "", note: "", checked: true },
            { id: "b", name: "Хліб", quantity: "", note: "", checked: false },
          ],
        },
      ],
    };
    const toast = makeToast();
    const { shopping } = renderPantryPage({
      pantrySubTab: "shopping",
      toast,
      shopping: {
        shoppingList: list,
        checkedItems: [list.categories[0]!.items[0]!],
      },
    });
    const props = shoppingCardProps.current as {
      onClearChecked: () => void;
      onClearAll: () => void;
    };

    props.onClearChecked();
    expect(shopping.clearChecked).toHaveBeenCalledTimes(1);
    const undoAction = (toast.show as ReturnType<typeof vi.fn>).mock
      .calls[0]?.[3] as { onClick: () => void } | undefined;
    expect(undoAction).toBeTruthy();
    undoAction!.onClick();
    expect(shopping.restoreItems).toHaveBeenCalledWith([
      { categoryName: "Молочні", item: list.categories[0]!.items[0] },
    ]);

    props.onClearAll();
    expect(shopping.clearAll).toHaveBeenCalledTimes(1);
    const undoAll = (toast.show as ReturnType<typeof vi.fn>).mock
      .calls[1]?.[3] as { onClick: () => void } | undefined;
    undoAll!.onClick();
    expect(shopping.restoreItems).toHaveBeenLastCalledWith([
      { categoryName: "Молочні", item: list.categories[0]!.items[0] },
      { categoryName: "Молочні", item: list.categories[0]!.items[1] },
    ]);
  });

  it("renders without crashing — shows SubTabs with Комора and Покупки", () => {
    renderPantryPage();
    expect(screen.getByRole("tab", { name: "Комора" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Покупки" })).toBeTruthy();
  });

  it("shows PantryCard when pantrySubTab is 'items'", () => {
    renderPantryPage({ pantrySubTab: "items" });
    expect(screen.getByLabelText("Місце зберігання")).toBeTruthy();
    expect(screen.getByTestId("pantry-card")).toBeTruthy();
    expect(screen.queryByTestId("shopping-list-card")).toBeNull();
  });

  it("наповнена комора несе вибір місця в шапці списку, без окремої картки", () => {
    renderPantryPage({ pantrySubTab: "items" });
    expect(screen.getByTestId("pantry-card")).toContainElement(
      screen.getByLabelText("Місце зберігання"),
    );
    expect(screen.queryByText("Місце перегляду")).toBeNull();
  });

  it("порожня комора лишає вибір місця окремою карткою над формою", () => {
    renderPantryPage({ pantrySubTab: "items", pantry: { pantryItems: [] } });
    // Компактний варіант у шапці списку порожня `PantryCard` не рендерить
    // (тут вона замокана), тож перевіряється лише окрема картка.
    expect(screen.getAllByLabelText("Місце зберігання").length).toBeGreaterThan(
      0,
    );
    expect(screen.queryByText("Місце перегляду")).toBeNull();
  });

  it("shows ShoppingListCard when pantrySubTab is 'shopping'", () => {
    renderPantryPage({ pantrySubTab: "shopping" });
    expect(screen.getByTestId("shopping-list-card")).toBeTruthy();
    expect(screen.queryByTestId("pantry-card")).toBeNull();
  });

  it("clicking a SubTab calls setPantrySubTab with the correct id", async () => {
    const setPantrySubTab = vi.fn();
    renderPantryPage({ pantrySubTab: "items", setPantrySubTab });

    await userEvent.click(screen.getByRole("tab", { name: "Покупки" }));
    expect(setPantrySubTab).toHaveBeenCalledWith("shopping");
  });

  it("removeItemAtOrByName on an existing item calls pantry.removeItemAt and fires an undo toast", async () => {
    const removeItemAt = vi.fn();
    const upsertItem = vi.fn();
    const toast = makeToast();

    renderPantryPage({
      pantry: { removeItemAt, upsertItem },
      toast,
    });

    await userEvent.click(
      screen.getByRole("button", { name: /Видалити Молоко/ }),
    );

    expect(removeItemAt).toHaveBeenCalledTimes(1);
    expect(toast.show).toHaveBeenCalledTimes(1);
  });

  it("undo inside the toast calls pantry.upsertItem with the removed item", async () => {
    const removeItemAt = vi.fn();
    const upsertItem = vi.fn();
    const toast = makeToast();
    let capturedOnUndo: (() => void) | undefined;

    (toast.show as ReturnType<typeof vi.fn>).mockImplementation(
      (_msg, _type, _dur, action?: { label: string; onClick: () => void }) => {
        capturedOnUndo = action?.onClick;
        return 1;
      },
    );

    renderPantryPage({
      pantry: { removeItemAt, upsertItem },
      toast,
    });

    await userEvent.click(
      screen.getByRole("button", { name: /Видалити Молоко/ }),
    );

    expect(capturedOnUndo).toBeDefined();
    capturedOnUndo!();
    expect(upsertItem).toHaveBeenCalledTimes(1);
  });

  it("scan-status text is rendered when pantryScanStatus is non-empty", () => {
    renderPantryPage({ pantryScanStatus: "Знайдено: Молоко 1 л" });
    expect(screen.getByText("Знайдено: Молоко 1 л")).toBeTruthy();
  });

  it("scan-status text is absent when pantryScanStatus is empty", () => {
    renderPantryPage({ pantryScanStatus: "" });
    expect(screen.queryByText(/Знайдено/)).toBeNull();
  });

  it("renders the not-found notice card (not plain text) and its dismiss calls onDismissPantryBarcodeNotice", async () => {
    const onDismissPantryBarcodeNotice = vi.fn();
    renderPantryPage({
      pantryBarcodeNotice: { kind: "not-found", code: "482000" },
      onDismissPantryBarcodeNotice,
    });
    expect(screen.getByText("Продукт не знайдено")).toBeTruthy();

    await userEvent.click(
      screen.getByRole("button", { name: "Ввести вручну" }),
    );
    expect(onDismissPantryBarcodeNotice).toHaveBeenCalledTimes(1);
  });

  it("renders the unavailable notice card (503) — distinct copy — and retry calls onRetryPantryBarcode", async () => {
    const onRetryPantryBarcode = vi.fn();
    renderPantryPage({
      pantryBarcodeNotice: { kind: "unavailable", code: "482000" },
      onRetryPantryBarcode,
    });
    expect(screen.getByText("Джерела тимчасово не відповідають")).toBeTruthy();
    expect(screen.queryByText("Продукт не знайдено")).toBeNull();

    await userEvent.click(
      screen.getByRole("button", { name: "Спробувати ще раз" }),
    );
    expect(onRetryPantryBarcode).toHaveBeenCalledTimes(1);
  });

  it("clicking 'Сканувати штрих-код' clears scan-status and opens the scanner", async () => {
    const setPantryScanStatus = vi.fn<(v: SetStateAction<string>) => void>();
    const setPantryScannerOpen = vi.fn<(v: SetStateAction<boolean>) => void>();

    renderPantryPage({
      setPantryScanStatus: setPantryScanStatus as Dispatch<
        SetStateAction<string>
      >,
      setPantryScannerOpen: setPantryScannerOpen as Dispatch<
        SetStateAction<boolean>
      >,
    });

    await userEvent.click(
      screen.getByRole("button", { name: /Сканувати штрих-код/ }),
    );

    expect(setPantryScanStatus).toHaveBeenCalledWith("");
    expect(setPantryScannerOpen).toHaveBeenCalledWith(true);
  });

  it("when pantryItems is empty, removeItemAtOrByName falls through to pantry.removeItem by name", async () => {
    const removeItem = vi.fn();
    const removeItemAt = vi.fn();
    const toast = makeToast();

    // pantryItems empty → branch `else if (name) { pantry.removeItem(name) }`
    renderPantryPage({
      pantry: { pantryItems: [], removeItem, removeItemAt },
      toast,
    });

    await userEvent.click(
      screen.getByRole("button", { name: /Видалити Молоко/ }),
    );

    // removeItemAt should NOT be called (pantryItems.length === 0)
    expect(removeItemAt).not.toHaveBeenCalled();
    // removeItem should be called with the name from the stub
    expect(removeItem).toHaveBeenCalledWith("Молоко");
  });
});
