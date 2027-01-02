/** @vitest-environment jsdom */
/**
 * Unit tests for NutritionOverlays.
 *
 * The component is a pure composition layer — it wires many heavy sub-sheets
 * (PantryManagerSheet, ItemEditSheet, BarcodeScanner, AddMealSheet, dialogs)
 * together through props. We stub every sub-component to a lightweight marker
 * and assert that the orchestration logic (open/close gating, guard conditions
 * for the delete-confirm dialog) works correctly.
 */
import { todayISODate } from "@sergeant/nutrition-domain";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import type { ReactNode } from "react";

// Stub all heavy sub-components.
vi.mock("./PantryManagerSheet", () => ({
  PantryManagerSheet: ({
    open,
    onClose,
  }: {
    open: boolean;
    onClose: () => void;
  }) =>
    open ? (
      <div data-testid="pantry-manager-sheet">
        <button onClick={onClose}>close-pantry</button>
      </div>
    ) : null,
}));

vi.mock("./ItemEditSheet", () => ({
  ItemEditSheet: ({
    itemEdit: { open, name },
    onClose,
    onRemove,
    onSave,
    onHalved,
    onAddToShopping,
  }: {
    itemEdit: { open: boolean; name?: string };
    onClose: () => void;
    onRemove: () => void;
    onSave: (...args: unknown[]) => void;
    onHalved: (left: string) => void;
    onAddToShopping?: (name: string) => boolean | void;
  }) =>
    open ? (
      <div data-testid="item-edit-sheet">
        <button onClick={onClose}>close-item-edit</button>
        <button onClick={onRemove}>remove-item</button>
        <button onClick={() => onSave(0, "Молоко", 1, "л", null)}>
          save-item
        </button>
        <button onClick={() => onHalved("500 г")}>halve-item</button>
        {onAddToShopping && name && (
          <button
            onClick={() => {
              if (onAddToShopping(name) !== false) onClose();
            }}
          >
            send-item-to-shopping
          </button>
        )}
      </div>
    ) : null,
}));

vi.mock("./BarcodeScanner", () => ({
  BarcodeScanner: ({
    onClose,
  }: {
    onDetected: (b: string) => void;
    onClose: () => void;
  }) => (
    <div data-testid="barcode-scanner">
      <button onClick={onClose}>close-scanner</button>
    </div>
  ),
}));

vi.mock("./AddMealSheet", () => ({
  AddMealSheet: ({
    open,
    onClose,
    onQuickAddMeal,
    onPhotoSave,
    recordDate,
    canSaveEdit,
  }: {
    recordDate?: string;
    canSaveEdit?: () => boolean;
    open: boolean;
    onClose: () => void;
    onQuickAddMeal?: (chip: { id: string }) => void;
    onPhotoSave?: (photo: unknown, file: null) => boolean;
  }) =>
    open ? (
      <div data-testid="add-meal-sheet" data-record-date={recordDate}>
        <button
          onClick={() =>
            onPhotoSave?.(
              {
                title: "Борщ",
                meals: [
                  {
                    id: "p1",
                    name: "Борщ",
                    mealType: "dinner",
                    macros: { kcal: 250 },
                  },
                ],
              },
              null,
            )
          }
        >
          photo-save
        </button>
        <button onClick={onClose}>close-add-meal</button>
        <button onClick={() => canSaveEdit?.()}>save-edit</button>
        <button onClick={() => onQuickAddMeal?.({ id: "recent-1" })}>
          quick-chip
        </button>
      </div>
    ) : null,
}));

vi.mock("@shared/components/ui/ConfirmDialog", () => ({
  ConfirmDialog: ({
    open,
    title,
    onConfirm,
    onCancel,
    children,
  }: {
    open: boolean;
    title: string;
    description?: ReactNode;
    confirmLabel?: string;
    danger?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
    children?: ReactNode;
  }) =>
    open ? (
      <div data-testid="confirm-dialog" data-title={title}>
        <button onClick={onConfirm}>confirm</button>
        <button onClick={onCancel}>cancel</button>
        {children}
      </div>
    ) : null,
}));

import { NutritionOverlays } from "./NutritionOverlays";

// ---------------------------------------------------------------------------
// Minimal fixtures
// ---------------------------------------------------------------------------

function makePantry(overrides: Record<string, unknown> = {}) {
  return {
    pantryManagerOpen: false,
    setPantryManagerOpen: vi.fn(),
    pantries: [{ id: "home", name: "Комора", items: [] }],
    redistributePlan: [],
    applyRedistribute: vi.fn(),
    pantryForm: { mode: "idle" as const, name: "", err: "", targetId: null },
    setPantryForm: vi.fn(),
    onSavePantryForm: vi.fn(),
    beginCreatePantry: vi.fn(),
    beginRenamePantry: vi.fn(),
    beginDeletePantry: vi.fn(),
    confirmDeleteOpen: false,
    setConfirmDeleteOpen: vi.fn(),
    onConfirmDeletePantry: vi.fn(),
    itemEdit: { open: false, item: null, idx: -1 },
    setItemEdit: vi.fn(),
    onSaveItemEdit: vi.fn(),
    effectiveItems: [],
    consumePantryItem: vi.fn(),
    variantChoice: null,
    resolveVariantChoice: vi.fn(),
    ...overrides,
  } as never;
}

function makeLog(overrides: Record<string, unknown> = {}) {
  return {
    addMealSheetOpen: false,
    getActiveDate: todayISODate,
    setAddMealSheetOpen: vi.fn(),
    ...overrides,
  } as never;
}

function baseProps(overrides: Record<string, unknown> = {}) {
  return {
    pantry: makePantry(),
    log: makeLog(),
    busy: false,
    pantryScannerOpen: false,
    setPantryScannerOpen: vi.fn(),
    handlePantryBarcodeDetected: vi.fn(),
    editingMeal: null,
    setEditingMeal: vi.fn(),
    wrappedSaveMeal: vi.fn(),
    prefs: { mealTemplates: [] } as never,
    setPrefs: vi.fn(),
    onRemoveMeal: vi.fn(),
    toast: { show: vi.fn(), dismiss: vi.fn() } as never,
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("NutritionOverlays", () => {
  it.each([false, true, undefined])(
    "передає результат додавання в покупки з аркуша (%s)",
    (accepted) => {
      const onAddToShopping = vi.fn(() => accepted);
      const setItemEdit = vi.fn();
      const success = vi.fn();
      render(
        <NutritionOverlays
          {...baseProps({
            onAddToShopping,
            toast: { success } as never,
            pantry: makePantry({
              itemEdit: { open: true, name: "Молоко" },
              setItemEdit,
            }),
          })}
        />,
      );

      fireEvent.click(screen.getByText("send-item-to-shopping"));

      expect(onAddToShopping).toHaveBeenCalledWith("Молоко");
      if (accepted === false) {
        expect(setItemEdit).not.toHaveBeenCalled();
        expect(success).not.toHaveBeenCalled();
      } else {
        expect(setItemEdit).toHaveBeenCalledTimes(1);
        expect(success).toHaveBeenCalledWith("«Молоко» у списку покупок");
      }
    },
  );

  it("renders without crashing when all sheets are closed", () => {
    const { container } = render(<NutritionOverlays {...baseProps()} />);
    // Fragment root → no single container element
    expect(container).toBeTruthy();
    expect(
      screen.queryByTestId("pantry-manager-sheet"),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("barcode-scanner")).not.toBeInTheDocument();
    expect(screen.queryByTestId("add-meal-sheet")).not.toBeInTheDocument();
  });

  it("shows PantryManagerSheet when pantry.pantryManagerOpen is true", () => {
    render(
      <NutritionOverlays
        {...baseProps({ pantry: makePantry({ pantryManagerOpen: true }) })}
      />,
    );
    expect(screen.getByTestId("pantry-manager-sheet")).toBeInTheDocument();
  });

  it("calls setPantryManagerOpen(false) when PantryManagerSheet close is triggered", () => {
    const setPantryManagerOpen = vi.fn();
    render(
      <NutritionOverlays
        {...baseProps({
          pantry: makePantry({
            pantryManagerOpen: true,
            setPantryManagerOpen,
          }),
        })}
      />,
    );
    fireEvent.click(screen.getByText("close-pantry"));
    expect(setPantryManagerOpen).toHaveBeenCalledWith(false);
  });

  it("видаляє з аркуша позицію за id, а скасування повертає її", () => {
    const removeItemAt = vi.fn();
    const restoreRow = vi.fn();
    const show = vi.fn();
    // Pull підсунув «Сир» першим: індекс 0 з відкриття аркуша вже чужий.
    const milk = { id: "i-milk", name: "Молоко", pantryId: "home" };
    render(
      <NutritionOverlays
        {...baseProps({
          toast: { show, dismiss: vi.fn() } as never,
          pantry: makePantry({
            itemEdit: { open: true, idx: 0, itemId: "i-milk" },
            pantryItems: [
              { id: "i-cheese", name: "Сир", pantryId: "home" },
              milk,
            ],
            removeItemAt,
            restoreRow,
          }),
        })}
      />,
    );
    fireEvent.click(screen.getByText("remove-item"));
    expect(removeItemAt).toHaveBeenCalledWith(1);
    const undo = show.mock.calls[0]![3] as { onClick: () => void };
    undo.onClick();
    expect(restoreRow).toHaveBeenCalledWith(milk, { revive: true });
  });

  it("збереження продукту, якого вже немає, пояснює це", () => {
    const warning = vi.fn();
    const props = (pantryItems: { id: string; name: string }[]) =>
      baseProps({
        toast: { warning, show: vi.fn(), dismiss: vi.fn() } as never,
        pantry: makePantry({
          itemEdit: { open: true, idx: 0, itemId: "i-milk", name: "Молоко" },
          pantryItems,
        }),
      });
    const { rerender } = render(
      <NutritionOverlays {...props([{ id: "i-milk", name: "Молоко" }])} />,
    );
    fireEvent.click(screen.getByText("save-item"));
    expect(warning).not.toHaveBeenCalled();
    // На тому самому індексі вже інший продукт.
    const show = vi.fn();
    rerender(
      <NutritionOverlays
        {...props([{ id: "i-cheese", name: "Сир" }])}
        toast={{ warning, show, dismiss: vi.fn() } as never}
      />,
    );
    fireEvent.click(screen.getByText("save-item"));
    fireEvent.click(screen.getByText("halve-item"));
    expect(show).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledWith(
      "Зміни не збережено. У коморі вже немає продукту «Молоко». За потреби додай його знову.",
    );
  });

  it("скасування половини повертає рядок цілком, не через аркуш правки", () => {
    const restoreRow = vi.fn();
    const onSaveItemEdit = vi.fn();
    const show = vi.fn();
    const milk = { id: "i-milk", name: "Молоко", qty: 1000, pantryId: "home" };
    render(
      <NutritionOverlays
        {...baseProps({
          toast: { show, dismiss: vi.fn() } as never,
          pantry: makePantry({
            itemEdit: { open: true, idx: 0, itemId: "i-milk" },
            pantryItems: [milk],
            restoreRow,
            onSaveItemEdit,
          }),
        })}
      />,
    );
    fireEvent.click(screen.getByText("halve-item"));
    const undo = show.mock.calls[0]![3] as { onClick: () => void };
    undo.onClick();
    expect(restoreRow).toHaveBeenCalledWith(milk);
    expect(onSaveItemEdit).not.toHaveBeenCalled();
  });

  it("shows BarcodeScanner only when pantryScannerOpen is true", () => {
    render(<NutritionOverlays {...baseProps({ pantryScannerOpen: true })} />);
    expect(screen.getByTestId("barcode-scanner")).toBeInTheDocument();
  });

  it("calls setPantryScannerOpen(false) when BarcodeScanner close is triggered", () => {
    const setPantryScannerOpen = vi.fn();
    render(
      <NutritionOverlays
        {...baseProps({ pantryScannerOpen: true, setPantryScannerOpen })}
      />,
    );
    fireEvent.click(screen.getByText("close-scanner"));
    expect(setPantryScannerOpen).toHaveBeenCalledWith(false);
  });

  it.each([
    { activeDate: todayISODate(), caption: null },
    { activeDate: "2025-12-31", caption: "2025-12-31" },
  ])(
    "бере дату підпису з дня запису $activeDate, навіть якщо екран застарів",
    ({ activeDate, caption }) => {
      const log = makeLog({
        addMealSheetOpen: true,
        selectedDate: "2025-12-31",
        getActiveDate: () => activeDate,
      });
      render(<NutritionOverlays {...baseProps({ log })} />);
      expect(
        screen.getByTestId("add-meal-sheet").getAttribute("data-record-date"),
      ).toBe(caption);
    },
  );

  it("shows AddMealSheet when log.addMealSheetOpen is true", () => {
    render(
      <NutritionOverlays
        {...baseProps({ log: makeLog({ addMealSheetOpen: true }) })}
      />,
    );
    expect(screen.getByTestId("add-meal-sheet")).toBeInTheDocument();
  });

  // Аркуш, відкритий із сегмента «Вечеря», мусить і чип «Нещодавні»
  // записати вечерею: раніше тип ішов із годинника, і о 13:00 чип падав в
  // «Обід».
  it("передає чипу тип прийому, з яким відкрито аркуш", () => {
    const onQuickAddMeal = vi.fn();
    render(
      <NutritionOverlays
        {...baseProps({
          log: makeLog({
            addMealSheetOpen: true,
            nutritionLog: {},
            getActiveDate: () => "2026-11-17",
          }),
          addMealInitialMealType: "dinner",
          onQuickAddMeal,
        })}
      />,
    );
    fireEvent.click(screen.getByText("quick-chip"));
    expect(onQuickAddMeal).toHaveBeenCalledWith({ id: "recent-1" }, "dinner");
  });

  it("без обраного сегмента лишає тип чипу на годинник", () => {
    const onQuickAddMeal = vi.fn();
    render(
      <NutritionOverlays
        {...baseProps({
          log: makeLog({ addMealSheetOpen: true }),
          onQuickAddMeal,
        })}
      />,
    );
    fireEvent.click(screen.getByText("quick-chip"));
    expect(onQuickAddMeal).toHaveBeenCalledWith({ id: "recent-1" }, undefined);
  });

  it("правка страви, яку прибрали або перенесли, закривається з поясненням", () => {
    const warning = vi.fn();
    const setEditingMeal = vi.fn();
    const setAddMealSheetOpen = vi.fn();
    const ui = (day: string) => (
      <NutritionOverlays
        {...baseProps({
          toast: { warning, show: vi.fn(), dismiss: vi.fn() } as never,
          log: makeLog({
            addMealSheetOpen: true,
            setAddMealSheetOpen,
            nutritionLog: { [day]: { meals: [{ id: "m1" }] } },
          }),
          editingMeal: { id: "m1", name: "Каша", date: "2026-01-01" },
          setEditingMeal,
        })}
      />
    );
    const { rerender } = render(ui("2026-01-01"));
    fireEvent.click(screen.getByText("save-edit"));
    expect(warning).not.toHaveBeenCalled();

    // Та сама страва вже в іншому дні.
    rerender(ui("2026-01-02"));
    fireEvent.click(screen.getByText("save-edit"));
    expect(warning).toHaveBeenCalledWith(
      "Зміни не збережено. Страву прибрали або перенесли. Перевір журнал.",
    );
    expect(setAddMealSheetOpen).toHaveBeenCalledWith(false);
    expect(setEditingMeal).toHaveBeenCalledWith(null);
  });

  it("clears meal-editing state when AddMealSheet closes", () => {
    const setAddMealSheetOpen = vi.fn();
    const setEditingMeal = vi.fn();

    render(
      <NutritionOverlays
        {...baseProps({
          log: makeLog({
            addMealSheetOpen: true,
            setAddMealSheetOpen,
          }),
          setEditingMeal,
        })}
      />,
    );
    fireEvent.click(screen.getByText("close-add-meal"));

    expect(setAddMealSheetOpen).toHaveBeenCalledWith(false);
    expect(setEditingMeal).toHaveBeenCalledWith(null);
  });

  it("closes ItemEditSheet by marking the edit state closed", () => {
    const setItemEdit = vi.fn();

    render(
      <NutritionOverlays
        {...baseProps({
          pantry: makePantry({
            itemEdit: { open: true, item: { name: "Рис" }, idx: 0 },
            setItemEdit,
          }),
        })}
      />,
    );
    fireEvent.click(screen.getByText("close-item-edit"));

    const updater = setItemEdit.mock.calls[0]?.[0] as (
      state: Record<string, unknown>,
    ) => Record<string, unknown>;
    expect(updater({ open: true, item: { name: "Рис" } })).toEqual({
      open: false,
      item: { name: "Рис" },
    });
  });

  it("shows delete ConfirmDialog when pantry.confirmDeleteOpen is true", () => {
    render(
      <NutritionOverlays
        {...baseProps({
          pantry: makePantry({ confirmDeleteOpen: true }),
        })}
      />,
    );
    const dialogs = screen.getAllByTestId("confirm-dialog");
    const deleteDialog = dialogs.find(
      (el) => el.getAttribute("data-title") === "Видалити місце?",
    );
    expect(deleteDialog).toBeTruthy();
  });

  it("closes delete confirmation when cancelled", () => {
    const setConfirmDeleteOpen = vi.fn();
    render(
      <NutritionOverlays
        {...baseProps({
          pantry: makePantry({ confirmDeleteOpen: true, setConfirmDeleteOpen }),
        })}
      />,
    );
    const deleteDialog = screen
      .getAllByTestId("confirm-dialog")
      .find((el) => el.getAttribute("data-title") === "Видалити місце?")!;
    fireEvent.click(
      Array.from(deleteDialog.querySelectorAll("button")).find(
        (button) => button.textContent === "cancel",
      )!,
    );

    expect(setConfirmDeleteOpen).toHaveBeenCalledWith(false);
  });

  // Гейт «які місця можна видалити» переїхав у хук (`beginDeletePantry` не
  // відкриває діалог для відомого місця) — тут лишається саме підтвердження.
  it("calls onConfirmDeletePantry on confirm", () => {
    const onConfirmDeletePantry = vi.fn();
    render(
      <NutritionOverlays
        {...baseProps({
          pantry: makePantry({
            confirmDeleteOpen: true,
            onConfirmDeletePantry,
          }),
        })}
      />,
    );
    const deleteDialog = screen
      .getAllByTestId("confirm-dialog")
      .find((el) => el.getAttribute("data-title") === "Видалити місце?")!;
    fireEvent.click(deleteDialog.querySelector("button")!);
    expect(onConfirmDeletePantry).toHaveBeenCalledTimes(1);
  });

  it("Х-2: фото-запис пише в журнал, «Змінити» в тості відкриває прийом", () => {
    const handleAddMeal = vi.fn(() => todayISODate());
    const success = vi.fn();
    const onOpenMealTypeSheet = vi.fn();
    render(
      <NutritionOverlays
        {...baseProps({
          log: makeLog({
            addMealSheetOpen: true,
            nutritionLog: {},
            handleAddMeal,
            handleRemoveMeal: vi.fn(),
          }),
          toast: { show: vi.fn(), success, error: vi.fn() },
          onOpenMealTypeSheet,
        })}
      />,
    );
    fireEvent.click(screen.getByText("photo-save"));
    expect(handleAddMeal).toHaveBeenCalledWith(
      expect.objectContaining({ id: "p1" }),
    );
    const [msg, , action] = success.mock.calls[0] as [
      string,
      unknown,
      { label: string; onClick: () => void },
    ];
    expect(msg).toBe("Записав у вечерю: Борщ, 250 ккал.");
    action.onClick();
    expect(onOpenMealTypeSheet).toHaveBeenCalledWith("dinner");
  });
});
