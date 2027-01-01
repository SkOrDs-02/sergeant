// @vitest-environment jsdom
/**
 * Last validated: 2026-06-23
 * Status: Active
 * Unit tests for `PantryCard` (add modes + inventory list).
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/foodCategories", () => ({
  groupItemsByCategory: (items: Array<{ name?: string }>) =>
    items.length === 0
      ? []
      : [
          {
            cat: { id: "other", emoji: "🛒", label: "Інше" },
            items: items.map((item, idx) => ({ item, idx })),
          },
        ],
}));

// `PantrySourceTabs` pulls `useSilpoSyncState` (React Query) — out of scope
// for PantryCard's own tests (no QueryClientProvider here); its own
// coverage lives in PantrySourceTabs.test.tsx. Stub keeps the mode-switch
// and scan-affordance wiring this file already covers.
vi.mock("./PantrySourceTabs", () => ({
  PantrySourceTabs: ({
    onModeChange,
    onScanBarcode,
  }: {
    onModeChange: (mode: "single" | "list") => void;
    onScanBarcode?: () => void;
  }) => (
    <div data-testid="pantry-source-tabs">
      <button type="button" onClick={() => onModeChange("single")}>
        По одному
      </button>
      <button type="button" onClick={() => onModeChange("list")}>
        Списком
      </button>
      {typeof onScanBarcode === "function" && (
        <button
          type="button"
          aria-label="Сканувати штрих-код"
          onClick={onScanBarcode}
        >
          Скан
        </button>
      )}
    </div>
  ),
}));

const pullPending = vi.hoisted(() => ({ value: false }));
vi.mock("../hooks/usePantryFirstPullPending", () => ({
  usePantryFirstPullPending: () => pullPending.value,
}));

import { PantryCard } from "./PantryCard";

const Card = PantryCard as unknown as (
  p: Record<string, unknown>,
) => ReactElement;

function baseProps(overrides: Record<string, unknown> = {}) {
  return {
    busy: false,
    parsePantry: vi.fn(),
    newItemName: "",
    setNewItemName: vi.fn(),
    upsertItem: vi.fn(),
    pantryText: "",
    setPantryText: vi.fn(),
    effectiveItems: [],
    editItemAt: vi.fn(),
    pantryItemsLength: 0,
    ...overrides,
  };
}

afterEach(() => {
  vi.clearAllMocks();
  pullPending.value = false;
});

describe("PantryCard перший pull (rel-10)", () => {
  it("порожня комора до першого pull: «синхронізую» замість форми й порожнього стану", () => {
    pullPending.value = true;
    render(<Card {...baseProps()} />);
    expect(screen.getByText("Оновлюю продукти…")).toBeTruthy();
    expect(screen.queryByPlaceholderText("Продукт")).toBeNull();
    expect(screen.queryByText("У коморі ще немає продуктів")).toBeNull();
  });

  it("непорожню комору не ховає, навіть поки pull іде", () => {
    pullPending.value = true;
    render(
      <Card
        {...baseProps({
          pantryItemsLength: 1,
          effectiveItems: [{ name: "Рис", qty: 1, unit: "кг" }],
        })}
      />,
    );
    expect(screen.queryByText("Оновлюю продукти…")).toBeNull();
  });

  it("після завершення pull порожня комора показує форму додавання", () => {
    render(<Card {...baseProps()} />);
    expect(screen.queryByText("Оновлюю продукти…")).toBeNull();
    expect(screen.getByPlaceholderText("Продукт")).toBeTruthy();
  });
});

describe("PantryCard add modes", () => {
  it("adds a single item on button click", () => {
    const upsertItem = vi.fn();
    const setNewItemName = vi.fn();
    render(
      <Card
        {...baseProps({
          newItemName: "Лосось 300г",
          upsertItem,
          setNewItemName,
        })}
      />,
    );
    fireEvent.click(screen.getByText("Додати"));
    expect(upsertItem).toHaveBeenCalledWith("Лосось 300г");
    expect(setNewItemName).toHaveBeenCalledWith("");
  });

  it("голе «200 г»: поле не очищується, показується підказка", () => {
    const upsertItem = vi.fn(() => false);
    const setNewItemName = vi.fn();
    render(
      <Card
        {...baseProps({ newItemName: "200 г", upsertItem, setNewItemName })}
      />,
    );
    fireEvent.click(screen.getByText("Додати"));
    expect(upsertItem).toHaveBeenCalledWith("200 г");
    expect(setNewItemName).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toMatch(
      /Не зрозумів, що це за продукт/,
    );
  });

  it("adds a single item on Enter", () => {
    const upsertItem = vi.fn();
    render(<Card {...baseProps({ newItemName: "Рис", upsertItem })} />);
    fireEvent.keyDown(screen.getByPlaceholderText("Продукт"), {
      key: "Enter",
    });
    expect(upsertItem).toHaveBeenCalledWith("Рис");
  });

  it("routes single-item input changes through setNewItemName", () => {
    const setNewItemName = vi.fn();
    render(<Card {...baseProps({ setNewItemName })} />);
    fireEvent.change(screen.getByPlaceholderText("Продукт"), {
      target: { value: "Авокадо" },
    });
    expect(setNewItemName).toHaveBeenCalledWith("Авокадо");
  });

  it("switches to list mode and parses pantry text", () => {
    const parsePantry = vi.fn();
    render(
      <Card
        {...baseProps({
          pantryText: "2 яйця, курка 500г",
          parsePantry,
        })}
      />,
    );
    fireEvent.click(screen.getByText("Списком"));
    fireEvent.click(screen.getByText("Розібрати"));
    expect(parsePantry).toHaveBeenCalled();
  });

  it("routes list-mode text edits through setPantryText", () => {
    const setPantryText = vi.fn();
    render(<Card {...baseProps({ setPantryText })} />);
    fireEvent.click(screen.getByText("Списком"));
    fireEvent.change(screen.getByPlaceholderText("Список продуктів"), {
      target: { value: "банани, молоко" },
    });
    expect(setPantryText).toHaveBeenCalledWith("банани, молоко");
  });

  it("дає полю режиму «Списком» доступну назву, а не лише плейсхолдер", () => {
    // Регресія WF-15 (аудит 2026-09-16): сирий `<textarea>` без мітки —
    // плейсхолдер зникає з першим символом, тож поле лишалось безіменним.
    // Сусідній `Input` режиму «По одному» мітку вже мав.
    render(<Card {...baseProps()} />);
    fireEvent.click(screen.getByText("Списком"));
    const field = screen.getByLabelText("Список продуктів");
    expect(field.tagName).toBe("TEXTAREA");
  });

  it("renders the barcode scan affordance when handler provided", () => {
    const onScanBarcode = vi.fn();
    render(<Card {...baseProps({ onScanBarcode })} />);
    fireEvent.click(screen.getByLabelText("Сканувати штрих-код"));
    expect(onScanBarcode).toHaveBeenCalled();
  });
});

// Фідбек власника 2026-11-19: з відкритою клавіатурою аркуш комори стрибав,
// а перший тап по кнопці губився. Причина — `focusout` на `mousedown`
// скидав відступ під клавіатуру ще до `click` (`keepFieldFocus.ts`).
describe("PantryCard: тап при відкритій клавіатурі", () => {
  it("«Додати» не забирає фокус із поля (mousedown скасовано)", () => {
    render(<Card {...baseProps({ newItemName: "Кефір" })} />);
    // `fireEvent` повертає false, коли обробник викликав `preventDefault`.
    expect(fireEvent.mouseDown(screen.getByText("Додати"))).toBe(false);
  });

  it("«Розібрати» теж не забирає фокус на mousedown, а клавіатуру ховає вже в click", () => {
    const parsePantry = vi.fn();
    render(<Card {...baseProps({ pantryText: "2 яйця", parsePantry })} />);
    fireEvent.click(screen.getByText("Списком"));
    const field = screen.getByLabelText("Список продуктів");
    field.focus();
    expect(fireEvent.mouseDown(screen.getByText("Розібрати"))).toBe(false);
    expect(document.activeElement).toBe(field);
    fireEvent.click(screen.getByText("Розібрати"));
    expect(parsePantry).toHaveBeenCalled();
    expect(document.activeElement).not.toBe(field);
  });

  it("перемикання режиму, поки друкуєш, переносить фокус у нове поле", () => {
    render(<Card {...baseProps()} />);
    screen.getByPlaceholderText("Продукт").focus();
    fireEvent.click(screen.getByText("Списком"));
    expect(document.activeElement).toBe(
      screen.getByLabelText("Список продуктів"),
    );
    fireEvent.click(screen.getByText("По одному"));
    expect(document.activeElement).toBe(
      screen.getByLabelText("Назва продукту"),
    );
  });

  it("без фокуса в полі інлайн-форма фокус не захоплює", () => {
    render(<Card {...baseProps()} />);
    fireEvent.click(screen.getByText("Списком"));
    expect(document.activeElement).toBe(document.body);
  });
});

describe("PantryCard inventory", () => {
  it("renders an empty state instead of hiding the inventory card", () => {
    render(<Card {...baseProps()} />);
    expect(screen.queryByRole("heading", { name: /^\d+ продукт/ })).toBeNull();
    expect(screen.getByText("У коморі ще немає продуктів")).toBeInTheDocument();
  });

  it("рядок веде в аркуш редагування, видалення в рядку немає", () => {
    const editItemAt = vi.fn();
    render(
      <Card
        {...baseProps({
          effectiveItems: [{ name: "Молоко", qty: 1, unit: "л" }],
          pantryItemsLength: 1,
          editItemAt,
        })}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "1 продукт" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Редагувати Молоко"));
    expect(editItemAt).toHaveBeenCalledWith(0);
    expect(screen.queryByRole("button", { name: /Прибрати/ })).toBeNull();
  });

  it("довгі назви з різними закінченнями видно повністю в окремих рядках", () => {
    const editItemAt = vi.fn();
    const effectiveItems = ["900 г", "450 г"].map((pack) => ({
      name: "Молоко Яготинське добірне пастеризоване " + pack,
      qty: 1,
      unit: "шт",
    }));
    render(
      <Card
        {...baseProps({ effectiveItems, pantryItemsLength: 2, editItemAt })}
      />,
    );
    effectiveItems.forEach(({ name }, i) => {
      const text = screen.getByText(name);
      expect(text.closest(".truncate")).toBeNull();
      const row = screen.getByRole("button", { name: "Редагувати " + name });
      expect(row).toContainElement(text);
      fireEvent.click(text);
      expect(editItemAt).toHaveBeenLastCalledWith(i);
    });
  });

  it("довгий список видно одразу, пошук звужує його й адресує ту саму позицію", () => {
    const editItemAt = vi.fn();
    const effectiveItems = Array.from({ length: 13 }, (_, idx) => ({
      name: `Продукт ${idx + 1}`,
    }));
    render(
      <Card
        {...baseProps({ effectiveItems, pantryItemsLength: 13, editItemAt })}
      />,
    );
    expect(screen.getAllByLabelText(/^Редагувати/)).toHaveLength(13);

    fireEvent.click(screen.getByRole("button", { name: "Шукати в коморі" }));
    const field = screen.getByRole("searchbox", { name: "Пошук у коморі" });
    fireEvent.change(field, { target: { value: "продукт 13" } });
    expect(screen.getByRole("heading", { name: "1 з 13" })).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Редагувати Продукт 13"));
    expect(editItemAt).toHaveBeenCalledWith(12);

    fireEvent.change(field, { target: { value: "ананас" } });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Такого продукту в коморі немає",
    );
    fireEvent.click(screen.getByRole("button", { name: "Закрити пошук" }));
    expect(screen.getAllByLabelText(/^Редагувати/)).toHaveLength(13);
  });

  // Звіт власника 2026-08-31: дві банки Red Bull 0,25 л із чека показувались
  // у розкладі позиції як одна «500 мл» — пляшка, якої він не купував.
  // `qty` варіанта лишається добутком (інваріант суми), тож розмір фасування
  // деривується з `packCount`.
  it("shows a multi-pack purchase as «2 × 250 мл», not a phantom 500 ml bottle", () => {
    const sources = [
      {
        name: "Напій енергетичний Red Bull",
        qty: 250,
        unit: "мл",
        addedAt: "2026-08-30",
        packCount: null,
      },
      {
        name: "Напій енергетичний Red Bull",
        qty: 500,
        unit: "мл",
        addedAt: "2026-08-31",
        packCount: 2,
      },
    ];
    render(
      <Card
        {...baseProps({
          effectiveItems: [
            {
              name: "Напій енергетичний Red Bull",
              qty: 750,
              unit: "мл",
              sources,
            },
          ],
          pantryItemsLength: 1,
        })}
      />,
    );
    // Розкриваємо розклад варіантів позиції.
    fireEvent.click(screen.getByRole("button", { name: "Показати покупки" }));
    expect(screen.getByText("2 × 250 мл")).toBeInTheDocument();
    // Одинична покупка лишається просто «250 мл» — «1 ×» було б шумом.
    expect(screen.getByText("250 мл")).toBeInTheDocument();
    expect(screen.queryByText("500 мл")).not.toBeInTheDocument();
  });

  it("renders fallback labels for unnamed inventory items", () => {
    render(
      <Card
        {...baseProps({
          effectiveItems: [{ qty: 3 }],
          pantryItemsLength: 1,
        })}
      />,
    );
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
  });
});

describe("PantryCard: список першим, додавання в аркуші", () => {
  const filled = () =>
    baseProps({
      effectiveItems: [{ name: "Молоко", qty: 1, unit: "л" }],
      pantryItemsLength: 1,
    });

  it("під час читання локальної комори не ховає розпочатий ввід", () => {
    const upsertItem = vi.fn();
    function Fixture({ loaded }: { loaded: boolean }) {
      const [name, setName] = useState("");
      return (
        <Card
          {...(loaded ? filled() : baseProps())}
          newItemName={name}
          setNewItemName={setName}
          upsertItem={upsertItem}
        />
      );
    }
    const { rerender } = render(<Fixture loaded={false} />);
    const field = screen.getByPlaceholderText("Продукт");
    field.focus();
    fireEvent.change(field, { target: { value: "Вода" } });
    rerender(<Fixture loaded />);
    expect(screen.getByText("Молоко")).toBeVisible();
    expect(field).toHaveFocus();
    expect(field).toHaveValue("Вода");
    fireEvent.click(screen.getByRole("button", { name: "Додати" }));
    expect(upsertItem).toHaveBeenCalledExactlyOnceWith("Вода");
    expect(screen.queryByPlaceholderText("Продукт")).not.toBeInTheDocument();
  });

  it("наповнена комора не показує форму інлайн, а «Додати» відкриває аркуш із фокусом у полі", () => {
    render(<Card {...filled()} />);
    expect(screen.queryByPlaceholderText("Продукт")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Додати продукти" }));

    const dialog = screen.getByRole("dialog", { name: "Додати продукти" });
    const field = screen.getByPlaceholderText("Продукт");
    expect(dialog).toContainElement(field);
    expect(field).toHaveFocus();
    // Список стоїть у DOM раніше за форму. Роль тут не годиться: відкритий
    // аркуш робить фон інертним, і кнопка списку ховається від `getByRole`.
    const list = screen.getByText("1 продукт");
    expect(
      list.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("аркуш лишається відкритим після додавання, щоб ввести наступний продукт", () => {
    const upsertItem = vi.fn();
    render(<Card {...filled()} newItemName="Рис" upsertItem={upsertItem} />);
    fireEvent.click(screen.getByRole("button", { name: "Додати продукти" }));
    fireEvent.click(screen.getByRole("button", { name: "Додати" }));
    expect(upsertItem).toHaveBeenCalledWith("Рис");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("порожня комора показує форму інлайн і не має кнопки аркуша", () => {
    render(<Card {...baseProps()} />);
    expect(screen.getByPlaceholderText("Продукт")).not.toHaveFocus();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Додати продукти" }),
    ).not.toBeInTheDocument();
  });

  it("неоднозначна позиція повертає форму інлайн, поки аркуш закритий", () => {
    render(
      <Card
        {...filled()}
        ambiguousPantryItems={[{ name: "яйця", qty: 10, unit: null }]}
        resolveAmbiguousPantryItem={vi.fn()}
        dismissAmbiguousPantryItem={vi.fn()}
      />,
    );
    expect(screen.getByPlaceholderText("Продукт")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("PantryCard: режим «Списком» на порожній коморі (ux-12)", () => {
  // Повторює контракт `useNutritionPantries`: коли збережених позицій немає,
  // `effectiveItems` - це живий парс чернетки textarea.
  function EmptyPantryWithDraft() {
    const [pantryText, setPantryText] = useState("");
    const effectiveItems = pantryText
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean)
      .map((name) => ({ name }));
    return (
      <Card
        {...baseProps({
          pantryText,
          setPantryText,
          effectiveItems,
          pantryItemsLength: 0,
        })}
      />
    );
  }

  it("перша літера не розмонтовує форму, не губить фокус і не створює фантомну позицію", () => {
    render(<EmptyPantryWithDraft />);
    fireEvent.click(screen.getByText("Списком"));
    const field = screen.getByLabelText("Список продуктів");
    field.focus();
    expect(field).toHaveFocus();

    fireEvent.change(field, { target: { value: "я" } });

    const after = screen.getByLabelText("Список продуктів");
    expect(after).toBe(field);
    expect(after).toBeInTheDocument();
    expect(after).toHaveFocus();
    expect(after).toHaveValue("я");
    expect(screen.getByText("Розібрати")).toBeInTheDocument();
    // Фантомної позиції «я» у списку немає: лишається порожній стан комори.
    expect(screen.queryByLabelText("Редагувати я")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /^\d+ продукт/ })).toBeNull();
    expect(screen.getByText("У коморі ще немає продуктів")).toBeInTheDocument();
  });

  it("далі набір триває: наступні символи теж лягають у те саме поле", () => {
    render(<EmptyPantryWithDraft />);
    fireEvent.click(screen.getByText("Списком"));
    const field = screen.getByLabelText("Список продуктів");
    fireEvent.change(field, { target: { value: "я" } });
    fireEvent.change(field, { target: { value: "яйця, молоко" } });
    expect(screen.getByLabelText("Список продуктів")).toHaveValue(
      "яйця, молоко",
    );
    expect(screen.queryByLabelText("Редагувати яйця")).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Редагувати молоко"),
    ).not.toBeInTheDocument();
  });

  it("не відкриває аркуш, поки в коморі немає збережених позицій", () => {
    render(
      <Card
        {...baseProps({
          pantryText: "я",
          effectiveItems: [{ name: "я" }],
          pantryItemsLength: 0,
        })}
      />,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Додати продукти" }),
    ).not.toBeInTheDocument();
  });
});
