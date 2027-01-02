// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toKyivISODate } from "@sergeant/shared";

const getNbuRates = vi.hoisted(() => vi.fn());
vi.mock("@shared/api", () => ({ apiClient: { finyk: { getNbuRates } } }));
const auth = vi.hoisted(() => ({
  value: { user: { id: "u" }, isLoading: false } as {
    user: { id: string } | null;
    isLoading: boolean;
  },
}));
vi.mock("../../../core/auth/AuthContext", () => ({
  useAuthOptional: () => auth.value,
}));
// Рядок ліміту читає сховище Фініка; йому дістається вже гривнева сума.
vi.mock("./ManualExpenseLimitPreview", () => ({
  ManualExpenseLimitPreview: ({ amount }: { amount: number }) => (
    <output data-testid="limit-amount">{amount}</output>
  ),
}));

import { ManualExpenseSheet } from "./ManualExpenseSheet";

const today = toKyivISODate();
const USD = 840;
const rateFor = (uahPerUnit: number, sourceDate: string, date = today) => ({
  rates: [{ currencyCode: USD, date, uahPerUnit, sourceDate }],
});

type Props = Partial<React.ComponentProps<typeof ManualExpenseSheet>>;
const setup = async (props: Props = {}) => {
  const onSave = vi.fn();
  render(
    <ManualExpenseSheet open onClose={vi.fn()} onSave={onSave} {...props} />,
  );
  await waitFor(() => expect(amountField()).toBeInTheDocument());
  return onSave;
};
const amountField = () => screen.getByLabelText(/^Сума/);
const typeAmount = (value: string) =>
  fireEvent.change(amountField(), { target: { value } });
const pick = (currency: string) =>
  fireEvent.change(screen.getByLabelText("Валюта"), {
    target: { value: currency },
  });
const save = (name = "Додати витрату") =>
  fireEvent.click(screen.getByRole("button", { name }));

describe("ManualExpenseSheet: валюта", () => {
  beforeEach(() => {
    localStorage.clear();
    getNbuRates.mockReset().mockResolvedValue(rateFor(44.75, "2026-12-25"));
    auth.value = { user: { id: "u" }, isLoading: false };
  });
  afterEach(cleanup);

  it("гривнева витрата мережі не чіпає й зберігається як раніше", async () => {
    const onSave = await setup();
    typeAmount("120");
    save();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0]).toMatchObject({ amount: 120, fx: null });
    expect(getNbuRates).not.toHaveBeenCalled();
  });

  it("12 $ показує гривні за курсом НБУ і зберігає обидві суми", async () => {
    const onSave = await setup();
    typeAmount("12");
    pick("USD");
    expect(
      await screen.findByText("44,75 ₴ за 1 $, НБУ на 25 грудня"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("limit-amount")).toHaveTextContent("537");
    save();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0]).toMatchObject({
      amount: 537,
      fx: {
        currency: "USD",
        amount: 12,
        uahPerUnit: 44.75,
        asOf: "2026-12-25",
      },
    });
  });

  it("свій курс замінює НБУ і повертається назад однією кнопкою", async () => {
    const onSave = await setup();
    typeAmount("10");
    pick("USD");
    await screen.findByText(/НБУ на/);
    fireEvent.click(screen.getByRole("button", { name: "Змінити курс" }));
    fireEvent.change(screen.getByLabelText("Гривень за 1 $"), {
      target: { value: "45,2" },
    });
    expect(screen.getByText("45,20 ₴ за 1 $, твій курс")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Курс НБУ" }));
    await screen.findByText(/44,75.*НБУ на/);
    fireEvent.click(screen.getByRole("button", { name: "Змінити курс" }));
    fireEvent.change(screen.getByLabelText("Гривень за 1 $"), {
      target: { value: "45,2" },
    });
    save();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0]).toMatchObject({
      amount: 452,
      fx: { currency: "USD", amount: 10, uahPerUnit: 45.2 },
    });
    expect(onSave.mock.calls[0]![0].fx).not.toHaveProperty("asOf");
  });

  it("без курсу НБУ просить свій і без нього не зберігає", async () => {
    getNbuRates.mockRejectedValue(new Error("offline"));
    const onSave = await setup();
    typeAmount("10");
    pick("USD");
    expect(
      await screen.findByText("Курсу НБУ зараз немає. Впиши свій."),
    ).toBeInTheDocument();
    save();
    expect(
      await screen.findByText("Вкажи курс, більший за 0"),
    ).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("гостю каже, що курс НБУ приходить після входу, і сервер не питає", async () => {
    auth.value = { user: null, isLoading: false };
    await setup();
    pick("USD");
    expect(
      await screen.findByText(/Курс НБУ приходить після входу/),
    ).toBeInTheDocument();
    expect(getNbuRates).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Курс НБУ" })).toBeNull();
  });

  it("показує всі цифри курсу, за яким рахує гривні", async () => {
    auth.value = { user: null, isLoading: false };
    const onSave = await setup();
    typeAmount("1000");
    pick("USD");
    fireEvent.change(await screen.findByLabelText("Гривень за 1 $"), {
      target: { value: "45,123456" },
    });
    expect(
      screen.getByText("45,123456 ₴ за 1 $, твій курс"),
    ).toBeInTheDocument();
    save();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0]).toMatchObject({
      amount: 45123.46,
      fx: { uahPerUnit: 45.123456 },
    });
  });

  it("невдале повернення до НБУ не стирає введений курс", async () => {
    const onSave = await setup();
    typeAmount("10");
    pick("USD");
    await screen.findByText(/НБУ на/);
    fireEvent.click(screen.getByRole("button", { name: "Змінити курс" }));
    fireEvent.change(screen.getByLabelText("Гривень за 1 $"), {
      target: { value: "45,2" },
    });
    getNbuRates.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(screen.getByRole("button", { name: "Курс НБУ" }));
    expect(await screen.findByLabelText("Гривень за 1 $")).toHaveValue("45,2");
    expect(getNbuRates).toHaveBeenCalledTimes(2);
    save();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0]).toMatchObject({ amount: 452 });
    expect(onSave.mock.calls[0]![0].fx).not.toHaveProperty("asOf");
  });

  it("запізнілий курс попередньої валюти не потрапляє в нову", async () => {
    let answerUsd!: (v: unknown) => void;
    getNbuRates
      .mockReturnValueOnce(new Promise((r) => (answerUsd = r)))
      .mockResolvedValueOnce({
        rates: [
          {
            currencyCode: 978,
            date: today,
            uahPerUnit: 50,
            sourceDate: "2026-12-25",
          },
        ],
      });
    await setup();
    pick("USD");
    await waitFor(() => expect(getNbuRates).toHaveBeenCalledTimes(1));
    pick("EUR");
    await screen.findByText(/50,00 ₴ за 1 €/);
    answerUsd(rateFor(44.75, "2026-12-25"));
    await Promise.resolve();
    expect(screen.getByText(/50,00 ₴ за 1 €/)).toBeInTheDocument();
  });

  it("редагування тримає курс запису, доки не змінять дату", async () => {
    const onSave = await setup({
      initialExpense: {
        id: "m1",
        description: "Кава",
        amount: 492,
        category: "cafe",
        date: "2026-11-10T10:00:00.000Z",
        fx: { currency: "USD", amount: 12, uahPerUnit: 41, asOf: "2026-11-10" },
      },
    });
    await screen.findByText("41,00 ₴ за 1 $, НБУ на 10 листопада");
    expect(amountField()).toHaveValue("12");
    expect(getNbuRates).not.toHaveBeenCalled();
    save("Зберегти");
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0]).toMatchObject({ id: "m1", amount: 492 });
  });

  it("повернення в гривню знімає валюту із запису", async () => {
    const onSave = await setup({
      initialExpense: {
        id: "m1",
        amount: 492,
        category: "cafe",
        date: "2026-11-10T10:00:00.000Z",
        fx: { currency: "USD", amount: 12, uahPerUnit: 41, asOf: "2026-11-10" },
      },
    });
    await screen.findByText(/41,00/);
    pick("UAH");
    typeAmount("500");
    save("Зберегти");
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0]).toMatchObject({ amount: 500, fx: null });
  });

  it("скрінрідер чує стан курсу, а не суму після кожної цифри", async () => {
    await setup();
    pick("USD");
    typeAmount("12");
    const status = await screen.findByText(/НБУ/);
    expect(status).toHaveAttribute("role", "status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(screen.getByText(/≈/)).toHaveTextContent("537");
    expect(status).not.toHaveTextContent("537");
  });
});
