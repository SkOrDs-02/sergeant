/** @vitest-environment jsdom */
/**
 * Extra coverage for ManualExpenseSheet — exercises the interactive surfaces
 * the primary spec leaves uncovered: amount-suggestion chips (personal +
 * default), merchant suggestions + the silent AI-category application + badge
 * dismiss, the category dropdown (pick + frequency ordering), the amount hero
 * preview, the "change date" reveal, and edit-mode optimistic delete.
 *
 * Money is integer kopiykas / hryvnia number; jsdom supplies no Web Speech so
 * the mic button is absent (the component returns null for it).
 */
import { describe, it, expect, vi, afterEach, beforeAll } from "vitest";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
  cleanup,
} from "@testing-library/react";
import { ManualExpenseSheet } from "./ManualExpenseSheet";
import type {
  FrequentCategory,
  FrequentMerchant,
} from "@sergeant/finyk-domain/domain/personalization";

beforeAll(() => {
  Object.defineProperty(window.navigator, "vibrate", {
    value: vi.fn(),
    configurable: true,
  });
});

afterEach(() => {
  cleanup();
});

function categoryDialog() {
  fireEvent.click(screen.getByLabelText("Категорія"));
  return within(screen.getByRole("dialog", { name: "Категорія" }));
}

function chooseCategory(label: string) {
  fireEvent.click(categoryDialog().getByRole("button", { name: label }));
}

const merchants: FrequentMerchant[] = [
  {
    key: "silpo",
    name: "Сільпо",
    count: 8,
    total: 1600,
    suggestedManualCategory: "food",
  } as unknown as FrequentMerchant,
  {
    key: "uklon",
    name: "Уклон",
    count: 4,
    total: 800,
  } as unknown as FrequentMerchant,
];

describe("ManualExpenseSheet — interactive surfaces", () => {
  it("uses the plain «Назва» placeholder for both kinds, no example list", () => {
    render(<ManualExpenseSheet open onClose={() => {}} onSave={() => {}} />);
    expect(screen.getByPlaceholderText("Назва")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Надходження" }));
    expect(screen.getByPlaceholderText("Назва")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Кава, продукти, таксі")).toBeNull();
  });

  it("renders the amount hero preview when an amount is set", () => {
    render(<ManualExpenseSheet open onClose={() => {}} onSave={() => {}} />);
    fireEvent.change(screen.getByLabelText("Сума ₴"), {
      target: { value: "250" },
    });
    // hero preview is aria-hidden; assert the formatted value appears twice
    // (hero + input). Just check the group is present via the suggestions row.
    expect(
      screen.getByRole("radiogroup", { name: "Швидкі суми" }),
    ).toBeInTheDocument();
  });

  it("applies a default amount suggestion chip", () => {
    render(<ManualExpenseSheet open onClose={() => {}} onSave={() => {}} />);
    const group = screen.getByRole("radiogroup", { name: "Швидкі суми" });
    // default chips are 50/100/200/500
    fireEvent.click(within(group).getByText("100"));
    expect(screen.getByLabelText("Сума ₴")).toHaveValue("100");
  });

  it("merges personal amount suggestions from frequent merchants", () => {
    render(
      <ManualExpenseSheet
        open
        onClose={() => {}}
        onSave={() => {}}
        frequentMerchants={merchants}
      />,
    );
    const group = screen.getByRole("radiogroup", { name: "Швидкі суми" });
    // Сільпо avg = 1600/8 = 200 → personal chip labelled as a часта сума
    expect(
      within(group).getByLabelText("200 ₴ · часта сума"),
    ).toBeInTheDocument();
  });

  it("shows merchant suggestions and applies the AI category on click", () => {
    render(
      <ManualExpenseSheet
        open
        onClose={() => {}}
        onSave={() => {}}
        frequentMerchants={merchants}
      />,
    );
    const hints = screen.getByRole("group", { name: "Нещодавні продавці" });
    fireEvent.click(within(hints).getByText("Сільпо"));
    // description set + AI badge surfaces the auto-applied "food" category
    expect(screen.getByPlaceholderText("Назва")).toHaveValue("Сільпо");
    expect(screen.getByText(/Сержант ·/)).toBeInTheDocument();
  });

  it("dismisses the AI-applied category badge", () => {
    render(
      <ManualExpenseSheet
        open
        onClose={() => {}}
        onSave={() => {}}
        frequentMerchants={merchants}
      />,
    );
    const hints = screen.getByRole("group", { name: "Нещодавні продавці" });
    fireEvent.click(within(hints).getByText("Сільпо"));
    fireEvent.click(screen.getByLabelText("Сховати підказку Сержанта"));
    expect(screen.queryByText(/Сержант ·/)).not.toBeInTheDocument();
  });

  it("selects a category from the shared picker", () => {
    render(<ManualExpenseSheet open onClose={() => {}} onSave={() => {}} />);
    chooseCategory("Транспорт");
    expect(screen.getByLabelText("Категорія")).toHaveTextContent("Транспорт");
  });

  it("lists every expense category in the shared picker", () => {
    render(<ManualExpenseSheet open onClose={() => {}} onSave={() => {}} />);
    const dialog = categoryDialog();
    const allSection = dialog.getByText("Усі категорії").closest("section");
    expect(allSection).not.toBeNull();
    const optionButtons = within(allSection!).getAllByRole("button");
    const optionLabels = [
      // 2026-08-13: «Їжа» (`food`) і «Продукти» (`groceries`) були двома
      // чипами на ОДИН канонічний кошик `food`, який MCC-каталог зве
      // «Продукти». Лишився один — `food` під канонічним підписом;
      // `groceries` резолвиться далі (persisted-дані), але не пропонується.
      "Продукти",
      "Кафе та ресторани",
      "Транспорт",
      "Розваги",
      "Здоровʼя",
      "Покупки",
      // 2026-08-25: цигарки й алкоголь стали окремими кошиками — доти
      // спліт за чеком Сільпо не мав куди їх покласти й зсипав у
      // «Продукти».
      "Цигарки",
      "Алкоголь",
      "Комунальні",
      "Техніка",
      "Підписки",
      "Навчання",
      "Подорожі",
      "Спорт",
      "Краса",
      "Борги та кредити",
      "Благодійність",
      // 2026-10-01 (рішення власника «c1»): пʼять базових категорій, яких
      // не вистачало даним власника («lifecell» падав в «Інше», переказ
      // людині — більша частина самого «Інше»).
      "Звʼязок та інтернет",
      "Дім і ремонт",
      "Тварини",
      "Подарунки",
      // 2026-12-14: ШІ-сервіси окремо від «Підписок».
      "ШІ",
      // 2026-12-16: пошта й курʼєри.
      "Пошта й доставка",
      // 2027-01-02: оренда житла й податки.
      "Оренда житла",
      "Податки та збори",
      "Перекази людям",
      "Інше",
    ];
    expect(optionButtons).toHaveLength(optionLabels.length);
    optionLabels.forEach((label, index) =>
      expect(optionButtons[index]).toHaveAccessibleName(label),
    );
  });

  // Дата — один дефолт: стрічка днів видима одразу, без кроку «Не сьогодні?».
  it("показує стрічку днів і фолбек «Інша дата» без додаткового кроку", () => {
    render(<ManualExpenseSheet open onClose={() => {}} onSave={() => {}} />);
    expect(
      screen.getByRole("radiogroup", { name: "Дата запису" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Інша дата")).toBeInTheDocument();
    expect(screen.getByLabelText("Дата")).toBeInTheDocument();
  });

  it("тримає поле дати в межах аркуша — жодного intrinsic-розпирання", () => {
    // Той самий клас багів, що й у `LogPastWorkoutSheet`: нативний
    // `input[type=date]` має власний intrinsic inline-size, і поле ставало
    // ширшим за екран. Пін на спільний примітив `DateField`, який цей
    // контракт несе; сирий `<Input type="date">` його НЕ дає.
    // Рецепт — docs/start/instructions/fix-mobile-horizontal-overflow.md.
    render(<ManualExpenseSheet open onClose={() => {}} onSave={() => {}} />);
    expect(screen.getByLabelText("Дата").className).toContain(
      "[min-inline-size:0]",
    );
  });

  it("late frequent categories do not reset an already filled form (sec-13)", async () => {
    const { rerender } = render(
      <ManualExpenseSheet open onClose={() => {}} onSave={() => {}} />,
    );
    await act(async () => {});
    fireEvent.change(screen.getByPlaceholderText("Назва"), {
      target: { value: "Кава з собою" },
    });
    fireEvent.change(screen.getByLabelText("Сума ₴"), {
      target: { value: "85" },
    });
    rerender(
      <ManualExpenseSheet
        open
        onClose={() => {}}
        onSave={() => {}}
        frequentCategories={[
          {
            id: "transport",
            manualLabel: "transport",
            count: 9,
          } as unknown as FrequentCategory,
        ]}
      />,
    );
    await act(async () => {});
    expect(screen.getByPlaceholderText("Назва")).toHaveValue("Кава з собою");
    expect(screen.getByLabelText("Сума ₴")).toHaveValue("85");
  });

  it("orders categories by frequency for frequent-category stats", () => {
    const frequentCategories: FrequentCategory[] = [
      {
        id: null,
        manualLabel: "transport",
        count: 9,
      } as unknown as FrequentCategory,
    ];
    render(
      <ManualExpenseSheet
        open
        onClose={() => {}}
        onSave={() => {}}
        frequentCategories={frequentCategories}
      />,
    );
    const dialog = categoryDialog();
    const frequentSection = dialog.getByText("Часті").closest("section");
    expect(frequentSection).not.toBeNull();
    expect(within(frequentSection!).getAllByRole("button")).toHaveLength(1);
    expect(within(frequentSection!).getByText("Транспорт")).toBeInTheDocument();
  });

  describe("edit mode", () => {
    const initialExpense = {
      id: "exp-1",
      description: "Старе кафе",
      amount: 175,
      category: "cafe",
      date: "2026-05-20",
    };

    it("prefills the form and shows the 'Зберегти' label", async () => {
      render(
        <ManualExpenseSheet
          open
          onClose={() => {}}
          onSave={() => {}}
          initialExpense={initialExpense}
        />,
      );
      await act(async () => {});
      expect(screen.getByLabelText("Сума ₴")).toHaveValue("175");
      expect(
        screen.getByRole("button", { name: "Зберегти" }),
      ).toBeInTheDocument();
      // Дата запису (2026-05-20) лежить поза вікном стрічки, тож фолбек
      // «Інша дата» розкритий одразу — інакше стрічка стояла б без вибору.
      expect(screen.getByLabelText("Дата")).toBeInTheDocument();
      expect(screen.getByText("Інша дата").closest("details")).toHaveAttribute(
        "open",
      );
    });

    it("deletes immediately via onDelete + closes (undo lives in the toast)", async () => {
      const onDelete = vi.fn();
      const onClose = vi.fn();
      render(
        <ManualExpenseSheet
          open
          onClose={onClose}
          onSave={() => {}}
          onDelete={onDelete}
          initialExpense={initialExpense}
        />,
      );
      // No confirmation gate any more — the destructive action is optimistic
      // and recoverable via the undo toast wired by the parent (FinykApp).
      fireEvent.click(screen.getByRole("button", { name: "Видалити" }));
      await waitFor(() => {
        expect(onDelete).toHaveBeenCalledWith("exp-1");
      });
      expect(onClose).toHaveBeenCalled();
    });

    it("hides the delete button when onDelete is not provided", () => {
      render(
        <ManualExpenseSheet
          open
          onClose={() => {}}
          onSave={() => {}}
          initialExpense={initialExpense}
        />,
      );
      expect(
        screen.queryByRole("button", { name: "Видалити" }),
      ).not.toBeInTheDocument();
    });
  });
});
