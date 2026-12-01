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
  commitStashedFormDrafts,
  setFormDraftUser,
  stashFormDraft,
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

const RESTORED = "Відновив незбережену витрату";
const amountField = () => screen.getByLabelText("Сума ₴") as HTMLInputElement;
const dateField = () => screen.getByLabelText("Дата") as HTMLInputElement;
const noop = () => {};

function shiftDay(days: number): string {
  const d = new Date(`${toKyivISODate()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Відкрити з чистими пропами, ввести суму й закрити: лишає чернетку сесії. */
function seedDraft(amount = "250") {
  const view = render(<ManualExpenseSheet open onClose={noop} />);
  fireEvent.change(amountField(), { target: { value: amount } });
  view.rerender(<ManualExpenseSheet open={false} onClose={noop} />);
  return view;
}

describe("W1б п.1: prefill не пише і не затирає чернетку сесії", () => {
  it("пресет із хаба, закритий без змін, чернетки не лишає", async () => {
    const view = render(
      <ManualExpenseSheet open onClose={noop} initialDescription="Кава" />,
    );
    await waitFor(() =>
      expect(
        (screen.getByPlaceholderText("Назва") as HTMLInputElement).value,
      ).toBe("Кава"),
    );
    view.rerender(
      <ManualExpenseSheet
        open={false}
        onClose={noop}
        initialDescription="Кава"
      />,
    );
    view.rerender(<ManualExpenseSheet open onClose={noop} />);
    await waitFor(() => expect(amountField().value).toBe(""));
    expect(screen.queryByText(RESTORED)).toBeNull();
    expect(
      (screen.getByPlaceholderText("Назва") as HTMLInputElement).value,
    ).toBe("");
  });

  it("стара чернетка переживає prefill-сесію без змін", async () => {
    const view = seedDraft("250");
    view.rerender(
      <ManualExpenseSheet open onClose={noop} initialDescription="Кава" />,
    );
    await waitFor(() =>
      expect(
        (screen.getByPlaceholderText("Назва") as HTMLInputElement).value,
      ).toBe("Кава"),
    );
    view.rerender(
      <ManualExpenseSheet
        open={false}
        onClose={noop}
        initialDescription="Кава"
      />,
    );
    view.rerender(<ManualExpenseSheet open onClose={noop} />);
    await waitFor(() => expect(amountField().value).toBe("250"));
    expect(screen.getByText(RESTORED)).toBeInTheDocument();
  });

  it("змінена prefill-сесія зберігається як звичайно", async () => {
    const view = render(
      <ManualExpenseSheet open onClose={noop} initialDescription="Кава" />,
    );
    await waitFor(() =>
      expect(
        (screen.getByPlaceholderText("Назва") as HTMLInputElement).value,
      ).toBe("Кава"),
    );
    fireEvent.change(amountField(), { target: { value: "70" } });
    view.rerender(
      <ManualExpenseSheet
        open={false}
        onClose={noop}
        initialDescription="Кава"
      />,
    );
    view.rerender(<ManualExpenseSheet open onClose={noop} />);
    await waitFor(() => expect(amountField().value).toBe("70"));
    expect(screen.getByText(RESTORED)).toBeInTheDocument();
  });
});

describe("W1б п.2: чернетка привʼязана до користувача", () => {
  it("інший користувач чернетку не бачить", async () => {
    setFormDraftUser("user-a");
    const view = seedDraft("250");
    setFormDraftUser("user-b");
    view.rerender(<ManualExpenseSheet open onClose={noop} />);
    await waitFor(() => expect(amountField().value).toBe(""));
    expect(screen.queryByText(RESTORED)).toBeNull();
  });

  it("власник чернетку бачить", async () => {
    setFormDraftUser("user-a");
    const view = seedDraft("250");
    view.rerender(<ManualExpenseSheet open onClose={noop} />);
    await waitFor(() => expect(amountField().value).toBe("250"));
    expect(screen.getByText(RESTORED)).toBeInTheDocument();
  });
});

describe("W1б п.3: чернетка замку має перевагу", () => {
  it("форма з чернетки замку, очищена й закрита, не воскрешає старішу чернетку сесії", async () => {
    seedDraft("250");
    cleanup();
    stashFormDraft(FORM_DRAFT_IDS.finykManualExpense, {
      description: "З замку",
      amount: "999",
      category: "food",
      date: toKyivISODate(),
      kind: "expense",
      account: null,
      tags: [],
    });
    commitStashedFormDrafts(null);
    const view = render(
      <ManualExpenseSheet open onClose={noop} keepDraftUnderLock />,
    );
    await waitFor(() => expect(amountField().value).toBe("999"));
    await new Promise((r) => setTimeout(r, 20));
    fireEvent.change(amountField(), { target: { value: "" } });
    fireEvent.change(screen.getByPlaceholderText("Назва"), {
      target: { value: "" },
    });
    view.rerender(
      <ManualExpenseSheet open={false} onClose={noop} keepDraftUnderLock />,
    );
    // Стара чернетка (250) не повертається; лишилась би лише поточна форма
    // (категорія з замку), без суми й опису.
    expect(peekManualExpenseSessionDraft()?.amount ?? "").toBe("");
    view.rerender(<ManualExpenseSheet open onClose={noop} />);
    await waitFor(() => expect(amountField().value).toBe(""));
    expect(
      (screen.getByPlaceholderText("Назва") as HTMLInputElement).value,
    ).toBe("");
  });

  it("чернетку сесії не підставляємо і не показуємо рядок; закриття фіксує поточну форму", async () => {
    seedDraft("250");
    // Під замком дерево розмонтоване: чернетка замку лежить уже до маунту форми.
    cleanup();
    stashFormDraft(FORM_DRAFT_IDS.finykManualExpense, {
      description: "З замку",
      amount: "999",
      category: "food",
      date: toKyivISODate(),
      kind: "expense",
      account: null,
      tags: [],
    });
    commitStashedFormDrafts(null);
    const view = render(
      <ManualExpenseSheet open onClose={noop} keepDraftUnderLock />,
    );
    await waitFor(() => expect(amountField().value).toBe("999"));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText(RESTORED)).toBeNull();
    // Закриття форми, відновленої замком, працює як звичайно: стара чернетка
    // сесії знята при відновленні, а поточна форма (999) стає чернеткою.
    view.rerender(
      <ManualExpenseSheet open={false} onClose={noop} keepDraftUnderLock />,
    );
    view.rerender(<ManualExpenseSheet open onClose={noop} />);
    await waitFor(() => expect(amountField().value).toBe("999"));
    expect(screen.getByText(RESTORED)).toBeInTheDocument();
  });
});

describe("W1б п.4: дата, якої людина не міняла", () => {
  it("чернетка о 23:55 наступного дня бере нове «сьогодні»", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-10T12:00:00Z"));
    const view = seedDraft("250");
    vi.setSystemTime(new Date("2026-03-11T12:00:00Z"));
    view.rerender(<ManualExpenseSheet open onClose={noop} />);
    await waitFor(() => expect(amountField().value).toBe("250"));
    expect(dateField().value).toBe("2026-03-11");
  });

  it("свідомо обрана дата лишається", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-10T12:00:00Z"));
    const view = render(<ManualExpenseSheet open onClose={noop} />);
    fireEvent.change(amountField(), { target: { value: "250" } });
    fireEvent.change(dateField(), { target: { value: "2026-03-05" } });
    view.rerender(<ManualExpenseSheet open={false} onClose={noop} />);
    vi.setSystemTime(new Date("2026-03-11T12:00:00Z"));
    view.rerender(<ManualExpenseSheet open onClose={noop} />);
    await waitFor(() => expect(amountField().value).toBe("250"));
    expect(dateField().value).toBe("2026-03-05");
  });
});

describe("W1б п.5: «Очистити» = свіжо відкрита форма", () => {
  it("ставить найчастішу категорію, а не «Інше»", async () => {
    const frequent = [
      { id: "food", label: "Їжа", count: 3, total: 100, lastUsedTs: 1 },
    ];
    const view = render(
      <ManualExpenseSheet open onClose={noop} frequentCategories={frequent} />,
    );
    await waitFor(() => expect(amountField().value).toBe(""));
    const fresh = document.querySelector<HTMLInputElement>(
      'input[name="category"]',
    )?.value;
    fireEvent.change(amountField(), { target: { value: "250" } });
    view.rerender(
      <ManualExpenseSheet
        open={false}
        onClose={noop}
        frequentCategories={frequent}
      />,
    );
    view.rerender(
      <ManualExpenseSheet open onClose={noop} frequentCategories={frequent} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Очистити" }));
    await waitFor(() => expect(amountField().value).toBe(""));
    expect(
      document.querySelector<HTMLInputElement>('input[name="category"]')?.value,
    ).toBe(fresh);
  });
});

describe("W1б п.6: старий запис із майбутньою датою", () => {
  const future = shiftDay(3);
  const record = {
    id: "m1",
    description: "Старе",
    amount: 120,
    category: "food",
    date: `${future}T09:00:00.000Z`,
    kind: "expense",
  };

  it("незмінена дата зберігається", async () => {
    const onSave = vi.fn();
    render(
      <ManualExpenseSheet
        open
        onClose={noop}
        onSave={onSave}
        initialExpense={record}
      />,
    );
    await waitFor(() => expect(amountField().value).toBe("120"));
    fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
  });

  it("інша майбутня дата блокується", async () => {
    const onSave = vi.fn();
    render(
      <ManualExpenseSheet
        open
        onClose={noop}
        onSave={onSave}
        initialExpense={record}
      />,
    );
    await waitFor(() => expect(amountField().value).toBe("120"));
    fireEvent.change(dateField(), { target: { value: shiftDay(5) } });
    fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
    await waitFor(() =>
      expect(
        screen.getByText(
          "Дата в майбутньому. Обери сьогоднішній день або раніше.",
        ),
      ).toBeInTheDocument(),
    );
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe("W1б п.8: рядок відновлення", () => {
  it("role=status і «Очистити» має мінімум 44px на coarse pointer", async () => {
    const view = seedDraft("250");
    view.rerender(<ManualExpenseSheet open onClose={noop} />);
    const clear = await screen.findByRole("button", { name: "Очистити" });
    expect(screen.getByRole("status")).toHaveTextContent(RESTORED);
    expect(clear.className).toContain("pointer-coarse:min-h-[44px]");
  });
});
