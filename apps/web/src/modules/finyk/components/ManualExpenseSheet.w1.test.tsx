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
import { ManualExpenseSheet } from "./ManualExpenseSheet";
import { clearManualExpenseSessionDraft } from "./useManualExpenseSessionDraft";

beforeAll(() => {
  Object.defineProperty(window.navigator, "vibrate", {
    value: vi.fn(),
    configurable: true,
  });
});
beforeEach(() => clearManualExpenseSessionDraft());
afterEach(cleanup);

const amountField = () => screen.getByLabelText("Сума ₴") as HTMLInputElement;
const saveBtn = () => screen.getByRole("button", { name: "Додати витрату" });

function shiftDay(days: number): string {
  const d = new Date(`${toKyivISODate()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

describe("ManualExpenseSheet W1: чернетка сесії (п.1)", () => {
  it("закриття з введеними даними зберігає їх і відновлює при наступному відкритті", async () => {
    const { rerender } = render(<ManualExpenseSheet open onClose={() => {}} />);
    fireEvent.change(amountField(), { target: { value: "250" } });
    fireEvent.change(screen.getByPlaceholderText("Назва"), {
      target: { value: "Кава" },
    });
    rerender(<ManualExpenseSheet open={false} onClose={() => {}} />);
    rerender(<ManualExpenseSheet open onClose={() => {}} />);
    await waitFor(() =>
      expect(
        screen.getByText("Відновив незбережену витрату"),
      ).toBeInTheDocument(),
    );
    await waitFor(() => expect(amountField().value).toBe("250"));
    expect(
      (screen.getByPlaceholderText("Назва") as HTMLInputElement).value,
    ).toBe("Кава");
  });

  it("«Очистити» порожнить форму і стирає чернетку", async () => {
    const { rerender } = render(<ManualExpenseSheet open onClose={() => {}} />);
    fireEvent.change(amountField(), { target: { value: "250" } });
    rerender(<ManualExpenseSheet open={false} onClose={() => {}} />);
    rerender(<ManualExpenseSheet open onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Очистити" }));
    await waitFor(() => expect(amountField().value).toBe(""));
    expect(screen.queryByText("Відновив незбережену витрату")).toBeNull();
    rerender(<ManualExpenseSheet open={false} onClose={() => {}} />);
    rerender(<ManualExpenseSheet open onClose={() => {}} />);
    await waitFor(() => expect(amountField().value).toBe(""));
    expect(screen.queryByText("Відновив незбережену витрату")).toBeNull();
  });

  it("після збереження чернетки немає", async () => {
    const onSave = vi.fn();
    const Host = ({ open }: { open: boolean }) => (
      <ManualExpenseSheet open={open} onClose={() => {}} onSave={onSave} />
    );
    const { rerender } = render(<Host open />);
    fireEvent.change(amountField(), { target: { value: "99" } });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    rerender(<Host open={false} />);
    rerender(<Host open />);
    await waitFor(() => expect(amountField().value).toBe(""));
    expect(screen.queryByText("Відновив незбережену витрату")).toBeNull();
  });

  it("порожня форма чернетки не лишає", async () => {
    const { rerender } = render(<ManualExpenseSheet open onClose={() => {}} />);
    rerender(<ManualExpenseSheet open={false} onClose={() => {}} />);
    rerender(<ManualExpenseSheet open onClose={() => {}} />);
    await waitFor(() => expect(amountField().value).toBe(""));
    expect(screen.queryByText("Відновив незбережену витрату")).toBeNull();
  });

  it("режим редагування чернетку не пише і не читає", async () => {
    const initialExpense = {
      id: "m1",
      description: "Обід",
      amount: 120,
      category: "food",
      date: new Date().toISOString(),
      kind: "expense",
    };
    const { rerender } = render(
      <ManualExpenseSheet
        open
        onClose={() => {}}
        initialExpense={initialExpense}
      />,
    );
    await waitFor(() => expect(amountField().value).toBe("120"));
    fireEvent.change(amountField(), { target: { value: "777" } });
    rerender(
      <ManualExpenseSheet
        open={false}
        onClose={() => {}}
        initialExpense={initialExpense}
      />,
    );
    rerender(<ManualExpenseSheet open onClose={() => {}} />);
    await waitFor(() => expect(amountField().value).toBe(""));
    expect(screen.queryByText("Відновив незбережену витрату")).toBeNull();
  });
});

describe("ManualExpenseSheet W1: превʼю суми з копійками (п.2)", () => {
  it("318.49 показується як 318,49 ₴", async () => {
    render(<ManualExpenseSheet open onClose={() => {}} />);
    fireEvent.change(amountField(), { target: { value: "318.49" } });
    await waitFor(() =>
      expect(screen.getByText(/^318,49\s₴$/)).toBeInTheDocument(),
    );
  });
});

describe("ManualExpenseSheet W1: дата не з майбутнього (п.3)", () => {
  it("майбутня дата блокує збереження і показує причину", async () => {
    const onSave = vi.fn();
    render(<ManualExpenseSheet open onClose={() => {}} onSave={onSave} />);
    fireEvent.change(amountField(), { target: { value: "50" } });
    fireEvent.change(screen.getByLabelText("Дата"), {
      target: { value: shiftDay(1) },
    });
    fireEvent.click(saveBtn());
    await waitFor(() =>
      expect(
        screen.getByText(
          "Дата в майбутньому. Обери сьогоднішній день або раніше.",
        ),
      ).toBeInTheDocument(),
    );
    expect(onSave).not.toHaveBeenCalled();
  });

  it("поле дати не дозволяє вибір пізніше сьогодні", () => {
    render(<ManualExpenseSheet open onClose={() => {}} />);
    expect(screen.getByLabelText("Дата")).toHaveAttribute(
      "max",
      toKyivISODate(),
    );
  });
});

describe("ManualExpenseSheet W1: «Зберегти й додати ще» (пп.4-6)", () => {
  it("лишає дату після того, як доїхали часті категорії", async () => {
    const onSave = vi.fn();
    const past = shiftDay(-3);
    const { rerender } = render(
      <ManualExpenseSheet open onClose={() => {}} onSave={onSave} />,
    );
    fireEvent.change(amountField(), { target: { value: "50" } });
    fireEvent.change(screen.getByLabelText("Дата"), {
      target: { value: past },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Зберегти й додати ще" }),
    );
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(amountField().value).toBe(""));
    rerender(
      <ManualExpenseSheet
        open
        onClose={() => {}}
        onSave={onSave}
        frequentCategories={[
          { id: "food", label: "Їжа", count: 3, total: 100, lastUsedTs: 1 },
        ]}
      />,
    );
    await new Promise((r) => setTimeout(r, 20));
    expect((screen.getByLabelText("Дата") as HTMLInputElement).value).toBe(
      past,
    );
  });

  it("фокус у полі суми при відкритті і після «додати ще»", async () => {
    const onSave = vi.fn();
    render(<ManualExpenseSheet open onClose={() => {}} onSave={onSave} />);
    expect(document.activeElement).toBe(amountField());
    fireEvent.change(amountField(), { target: { value: "50" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Зберегти й додати ще" }),
    );
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.activeElement).toBe(amountField()));
  });

  it("Enter у полі суми зберігає форму", async () => {
    const onSave = vi.fn();
    render(<ManualExpenseSheet open onClose={() => {}} onSave={onSave} />);
    fireEvent.change(amountField(), { target: { value: "42" } });
    fireEvent.keyDown(amountField(), { key: "Enter" });
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0]![0].amount).toBe(42);
  });

  it("невдала валідація «додати ще» не ламає наступне звичайне збереження", async () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    render(<ManualExpenseSheet open onClose={onClose} onSave={onSave} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Зберегти й додати ще" }),
    );
    await waitFor(() =>
      expect(screen.getByText("Вкажи суму")).toBeInTheDocument(),
    );
    fireEvent.change(amountField(), { target: { value: "30" } });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});

describe("ManualExpenseSheet W1: тег із поля при збереженні (п.7)", () => {
  it("набраний, але не доданий тег їде в onSave", async () => {
    const onSave = vi.fn();
    render(
      <ManualExpenseSheet
        open
        onClose={() => {}}
        onSave={onSave}
        knownTags={[]}
      />,
    );
    fireEvent.change(amountField(), { target: { value: "120" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Новий тег" }), {
      target: { value: "відпустка" },
    });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0]![0].tags).toEqual(["відпустка"]);
  });

  it("у режимі редагування текст тегу йде в onTagsChange", async () => {
    const onTagsChange = vi.fn();
    render(
      <ManualExpenseSheet
        open
        onClose={() => {}}
        onSave={vi.fn()}
        onTagsChange={onTagsChange}
        tags={["a"]}
        knownTags={[]}
        initialExpense={{
          id: "m1",
          description: "x",
          amount: 10,
          category: "food",
          date: new Date().toISOString(),
          kind: "expense",
        }}
      />,
    );
    await waitFor(() => expect(amountField().value).toBe("10"));
    fireEvent.change(screen.getByRole("combobox", { name: "Новий тег" }), {
      target: { value: "нова" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
    await waitFor(() =>
      expect(onTagsChange).toHaveBeenCalledWith(["a", "нова"]),
    );
  });
});

describe("ManualExpenseSheet W1: лічильник назви (п.9) і сума «,5» (п.10)", () => {
  it("лічильник зʼявляється від 160 символів", () => {
    render(<ManualExpenseSheet open onClose={() => {}} />);
    const name = screen.getByPlaceholderText("Назва");
    fireEvent.change(name, { target: { value: "а".repeat(159) } });
    expect(screen.queryByText("159/200")).toBeNull();
    fireEvent.change(name, { target: { value: "а".repeat(170) } });
    expect(screen.getByText("170/200")).toBeInTheDocument();
  });

  it("«,5» зберігається як 0,50", async () => {
    const onSave = vi.fn();
    render(<ManualExpenseSheet open onClose={() => {}} onSave={onSave} />);
    fireEvent.change(amountField(), { target: { value: ",5" } });
    fireEvent.click(saveBtn());
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0]![0].amount).toBe(0.5);
  });
});
