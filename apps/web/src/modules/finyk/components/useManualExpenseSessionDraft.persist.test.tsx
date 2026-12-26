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
  act,
} from "@testing-library/react";
import { setFormDraftUser } from "@shared/lib/storage/formDrafts";
import {
  safeReadStringLS,
  safeRemoveLS,
  safeWriteLS,
} from "@shared/lib/storage/storage";
import { ManualExpenseSheet } from "./ManualExpenseSheet";
import {
  MANUAL_EXPENSE_DRAFT_KEY,
  MANUAL_EXPENSE_DRAFT_MAX_AGE_MS,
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
  setFormDraftUser(null);
  clearManualExpenseSessionDraft();
});
afterEach(() => {
  cleanup();
  setFormDraftUser(null);
  safeRemoveLS(MANUAL_EXPENSE_DRAFT_KEY);
});

const RESTORED = "Відновив незбережену витрату";
const amountField = () => screen.getByLabelText("Сума ₴") as HTMLInputElement;
const noop = () => {};
/** Дати аркушу ініціалізуватись (мікротаск open-init), перш ніж вводити. */
const settle = () => act(async () => {});
const rawDraft = () => safeReadStringLS(MANUAL_EXPENSE_DRAFT_KEY);

function envelope(over: Record<string, unknown> = {}) {
  return {
    v: 1,
    owner: "anon",
    savedAt: Date.now(),
    draft: {
      description: "Кава",
      amount: "77",
      category: "food",
      date: "2026-03-05",
      dateIsToday: false,
      kind: "expense",
      account: null,
      tags: [],
    },
    ...over,
  };
}

describe("чернетка ручної витрати переживає перезавантаження", () => {
  it("набране пишеться з debounce й відновлюється після нового монтування", async () => {
    render(<ManualExpenseSheet open onClose={noop} />);
    await settle();
    fireEvent.change(amountField(), { target: { value: "250" } });
    // Debounce: одразу після введення в сховищі ще нічого немає.
    expect(rawDraft()).toBeNull();
    await waitFor(() => expect(rawDraft()).not.toBeNull(), { timeout: 2000 });

    // «Перезавантаження»: усе дерево знято без закриття, памʼяті модуля немає.
    cleanup();
    render(<ManualExpenseSheet open onClose={noop} />);
    await waitFor(() => expect(amountField().value).toBe("250"));
    expect(screen.getByText(RESTORED)).toBeInTheDocument();
  });

  it("новий екземпляр модуля бачить записану чернетку", async () => {
    render(<ManualExpenseSheet open onClose={noop} />);
    await settle();
    fireEvent.change(amountField(), { target: { value: "90" } });
    await waitFor(() => expect(rawDraft()).not.toBeNull(), { timeout: 2000 });
    cleanup();

    vi.resetModules();
    const fresh = await import("./useManualExpenseSessionDraft");
    expect(fresh.peekManualExpenseSessionDraft()?.amount).toBe("90");
  });

  it("закриття фіксує чернетку без очікування debounce", () => {
    const view = render(<ManualExpenseSheet open onClose={noop} />);
    fireEvent.change(amountField(), { target: { value: "15" } });
    view.rerender(<ManualExpenseSheet open={false} onClose={noop} />);
    expect(peekManualExpenseSessionDraft()?.amount).toBe("15");
  });

  it("пресет із хаба без змін чернетки не створює", async () => {
    render(
      <ManualExpenseSheet open onClose={noop} initialDescription="Кава" />,
    );
    await waitFor(() =>
      expect(
        (screen.getByPlaceholderText("Назва") as HTMLInputElement).value,
      ).toBe("Кава"),
    );
    await new Promise((r) => setTimeout(r, 600));
    expect(rawDraft()).toBeNull();
  });

  it("режим редагування чернетки не пише", async () => {
    render(
      <ManualExpenseSheet
        open
        onClose={noop}
        initialExpense={{
          id: "m1",
          description: "Старе",
          amount: 120,
          category: "food",
          date: "2026-03-05T09:00:00.000Z",
          kind: "expense",
        }}
      />,
    );
    await waitFor(() => expect(amountField().value).toBe("120"));
    fireEvent.change(amountField(), { target: { value: "121" } });
    await new Promise((r) => setTimeout(r, 600));
    expect(rawDraft()).toBeNull();
  });

  it("успішне збереження стирає чернетку", async () => {
    const onSave = vi.fn();
    render(<ManualExpenseSheet open onClose={noop} onSave={onSave} />);
    await settle();
    fireEvent.change(amountField(), { target: { value: "250" } });
    await waitFor(() => expect(rawDraft()).not.toBeNull(), { timeout: 2000 });
    fireEvent.click(screen.getByRole("button", { name: "Додати витрату" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(rawDraft()).toBeNull();
    // І відкладений запис її не воскресить.
    await new Promise((r) => setTimeout(r, 600));
    expect(rawDraft()).toBeNull();
  });

  it("«Зберегти й додати ще» прибирає підпис про відновлену чернетку", async () => {
    safeWriteLS(MANUAL_EXPENSE_DRAFT_KEY, envelope());
    render(<ManualExpenseSheet open onClose={noop} onSave={noop} />);
    await screen.findByText(RESTORED);
    fireEvent.click(screen.getByRole("button", { name: /додати ще/ }));
    await waitFor(() => expect(amountField().value).toBe(""));
    expect(screen.queryByText(RESTORED)).toBeNull();
  });

  it("«Очистити» стирає чернетку зі сховища", async () => {
    safeWriteLS(MANUAL_EXPENSE_DRAFT_KEY, envelope());
    render(<ManualExpenseSheet open onClose={noop} />);
    fireEvent.click(await screen.findByRole("button", { name: "Очистити" }));
    await waitFor(() => expect(amountField().value).toBe(""));
    expect(rawDraft()).toBeNull();
  });
});

describe("привʼязка до користувача, строк і зіпсовані значення", () => {
  it("чужа чернетка не віддається; власна віддається", () => {
    setFormDraftUser("user-a");
    safeWriteLS(MANUAL_EXPENSE_DRAFT_KEY, envelope({ owner: "user-a" }));
    expect(peekManualExpenseSessionDraft()?.amount).toBe("77");
    setFormDraftUser("user-b");
    expect(peekManualExpenseSessionDraft()).toBeNull();
    setFormDraftUser(null);
    expect(peekManualExpenseSessionDraft()).toBeNull();
  });

  it("анонімна чернетка не видна після входу", () => {
    safeWriteLS(MANUAL_EXPENSE_DRAFT_KEY, envelope({ owner: "anon" }));
    setFormDraftUser("user-a");
    expect(peekManualExpenseSessionDraft()).toBeNull();
  });

  it("чернетка старша за 24 год відкидається й видаляється", () => {
    safeWriteLS(
      MANUAL_EXPENSE_DRAFT_KEY,
      envelope({
        savedAt: Date.now() - MANUAL_EXPENSE_DRAFT_MAX_AGE_MS - 1000,
      }),
    );
    expect(peekManualExpenseSessionDraft()).toBeNull();
    expect(rawDraft()).toBeNull();
  });

  it("свіжіша за 24 год віддається", () => {
    safeWriteLS(
      MANUAL_EXPENSE_DRAFT_KEY,
      envelope({
        savedAt: Date.now() - MANUAL_EXPENSE_DRAFT_MAX_AGE_MS + 60_000,
      }),
    );
    expect(peekManualExpenseSessionDraft()?.amount).toBe("77");
  });

  it("непарсабельне значення ігнорується й видаляється", () => {
    safeWriteLS(MANUAL_EXPENSE_DRAFT_KEY, "{not json");
    expect(peekManualExpenseSessionDraft()).toBeNull();
    expect(rawDraft()).toBeNull();
  });

  it.each([
    ["нема draft", { draft: undefined }],
    ["невідома версія", { v: 2 }],
    ["amount не рядок", { draft: { ...envelope().draft, amount: 5 } }],
    ["невідомий kind", { draft: { ...envelope().draft, kind: "x" } }],
    ["теги не рядки", { draft: { ...envelope().draft, tags: [1] } }],
  ])("невідома форма (%s) ігнорується й видаляється", (_name, over) => {
    safeWriteLS(MANUAL_EXPENSE_DRAFT_KEY, envelope(over));
    expect(peekManualExpenseSessionDraft()).toBeNull();
    expect(rawDraft()).toBeNull();
  });
});
