/** @vitest-environment jsdom */
import {
  describe,
  it,
  expect,
  vi,
  afterEach,
  beforeAll,
  beforeEach,
} from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { toKyivISODate } from "@sergeant/shared";
import {
  FORM_DRAFT_IDS,
  clearFormDraft,
  setFormDraftUser,
} from "@shared/lib/storage/formDrafts";
import { ManualExpenseSheet } from "./ManualExpenseSheet";
import {
  clearManualExpenseSessionDraft,
  peekManualExpenseSessionDraft,
} from "./useManualExpenseSessionDraft";

beforeAll(() => {
  Object.defineProperty(window.navigator, "vibrate", {
    value: vi.fn(),
    configurable: true,
  });
});
beforeEach(() => {
  clearManualExpenseSessionDraft();
  setFormDraftUser(null);
  clearFormDraft(FORM_DRAFT_IDS.finykManualExpense);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const noop = () => {};
const amountField = () => screen.getByLabelText("Сума ₴") as HTMLInputElement;

describe("«Дублювати»: prefill форми додавання", () => {
  it("заповнює суму, назву, тип, рахунок і теги; дата «сьогодні»; зберігає їх", async () => {
    // 00:30 за Києвом: UTC-рядок моменту несе попередню календарну дату, тож
    // порівнюємо київські дати, а не підрядок ISO.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-29T22:30:00Z"));
    const onSave = vi.fn();
    render(
      <ManualExpenseSheet
        open
        onClose={noop}
        onSave={onSave}
        initialCategory="salary"
        initialDescription="Аванс"
        initialAmount={1500}
        initialDate={toKyivISODate()}
        initialKind="income"
        initialAccount="cash"
        initialTags={["робота"]}
        cashOnHandExists
        onCreateCashOnHand={noop}
      />,
    );
    await waitFor(() => expect(amountField().value).toBe("1500"));
    expect(
      (screen.getByPlaceholderText("Назва") as HTMLInputElement).value,
    ).toBe("Аванс");
    fireEvent.click(screen.getByRole("button", { name: "Додати надходження" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0]?.[0]).toMatchObject({
      description: "Аванс",
      amount: 1500,
      kind: "income",
      account: "cash",
      tags: ["робота"],
      date: expect.any(String),
    });
    const saved = onSave.mock.calls[0]?.[0] as { date: string };
    expect(toKyivISODate(saved.date)).toBe(toKyivISODate());
    expect(toKyivISODate()).toBe("2026-11-30");
  });

  it("записує відредаговану суму повторної витрати лише після підтвердження", async () => {
    const onSave = vi.fn();
    render(
      <ManualExpenseSheet
        open
        onClose={noop}
        onSave={onSave}
        initialAmount={90}
        initialKind="expense"
        initialDescription="Ринок"
        initialCategory="other"
      />,
    );
    await waitFor(() => expect(amountField().value).toBe("90"));
    fireEvent.change(amountField(), { target: { value: "110" } });
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Додати витрату" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0]?.[0]).toMatchObject({
      amount: 110,
      description: "Ринок",
      kind: "expense",
    });
  });

  it.each([
    { initialAccount: null, cashOnHandExists: true, savedAccount: null },
    { initialAccount: undefined, cashOnHandExists: true, savedAccount: "cash" },
    { initialAccount: "cash", cashOnHandExists: false, savedAccount: null },
  ] as const)(
    "вибір рахунку $initialAccount за наявності готівки $cashOnHandExists зберігається як $savedAccount",
    async ({ initialAccount, cashOnHandExists, savedAccount }) => {
      const onSave = vi.fn();
      render(
        <ManualExpenseSheet
          open
          onClose={noop}
          onSave={onSave}
          initialDescription="Ринок"
          initialAmount={90}
          initialCategory="other"
          initialAccount={initialAccount}
          cashOnHandExists={cashOnHandExists}
          defaultAccount="cash"
          onCreateCashOnHand={noop}
        />,
      );

      await waitFor(() => expect(amountField().value).toBe("90"));
      fireEvent.click(screen.getByRole("button", { name: "Додати витрату" }));

      await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
      expect(onSave.mock.calls[0]?.[0]).toMatchObject({
        description: "Ринок",
        amount: 90,
        account: savedAccount,
      });
    },
  );

  it("prefill-сесія не затирає справжню чернетку", async () => {
    const view = render(<ManualExpenseSheet open onClose={noop} />);
    fireEvent.change(amountField(), { target: { value: "250" } });
    view.rerender(<ManualExpenseSheet open={false} onClose={noop} />);
    expect(peekManualExpenseSessionDraft()?.amount).toBe("250");

    view.rerender(
      <ManualExpenseSheet
        open
        onClose={noop}
        initialAmount={90}
        initialKind="expense"
        initialTags={["a"]}
      />,
    );
    await waitFor(() => expect(amountField().value).toBe("90"));
    view.rerender(<ManualExpenseSheet open={false} onClose={noop} />);
    expect(peekManualExpenseSessionDraft()?.amount).toBe("250");
  });

  it("у редагуванні є кнопка «Дублювати» поруч із «Видалити»", () => {
    const onDuplicate = vi.fn();
    render(
      <ManualExpenseSheet
        open
        onClose={noop}
        onDelete={noop}
        onDuplicate={onDuplicate}
        initialExpense={{
          id: "m1",
          description: "Кава",
          amount: 50,
          category: "food",
          date: new Date().toISOString(),
        }}
      />,
    );
    expect(screen.getByRole("button", { name: "Видалити" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Дублювати" }));
    expect(onDuplicate).toHaveBeenCalledTimes(1);
  });

  it("без onDuplicate кнопки немає", () => {
    render(
      <ManualExpenseSheet
        open
        onClose={noop}
        onDelete={noop}
        initialExpense={{ id: "m1", amount: 5, category: "food" }}
      />,
    );
    expect(screen.queryByRole("button", { name: "Дублювати" })).toBeNull();
  });
});
