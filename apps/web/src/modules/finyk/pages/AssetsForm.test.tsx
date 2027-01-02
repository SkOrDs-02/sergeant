// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { AssetForm, DebtForm, ReceivableForm } from "./AssetsForm";
import { SubscriptionForm } from "./SubscriptionForm";
import { useState, type ReactNode } from "react";

// AssetForm uses `useFeatureGate("multi-currency")` (Phase 7 D2) which calls
// react-query via usePlan; renders of it need a QueryClientProvider. It also
// renders <PaywallModal>, which calls useNavigate() and therefore needs a
// Router in context.
function withQueryClient(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe("SubscriptionForm", () => {
  it("renders inputs and buttons", () => {
    render(
      <SubscriptionForm
        newSub={{
          name: "",
          emoji: "",
          keyword: "",
          billingDay: "",
          currency: "UAH",
        }}
        setNewSub={vi.fn()}
        setSubscriptions={vi.fn()}
        setShowSubForm={vi.fn()}
      />,
    );
    expect(
      screen.getByLabelText("Пошук операції за описом"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/з останньої витрати з цим словом/),
    ).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText("День списання (1-31)"),
    ).toBeInTheDocument();
    const buttons = screen.getAllByRole("button");
    const buttonLabels = buttons.map((b) => b.textContent?.trim());
    expect(buttonLabels).toContain("Додати");
    expect(buttonLabels).toContain("Скасувати");
    expect(screen.getByRole("button", { name: "Додати" })).toBeDisabled();
    expect(
      screen.getByText("Заповни назву та вкажи день списання від 1 до 31."),
    ).toBeInTheDocument();
  });

  it("rejects out-of-range billing days (0, 99) and saves a valid one", () => {
    const setSubscriptions = vi.fn();
    const setShowSubForm = vi.fn();
    const baseSub = {
      name: "Netflix",
      emoji: "\u{1F3AC}",
      keyword: "",
      currency: "UAH" as const,
    };

    // 0 — must NOT call setSubscriptions
    const { unmount: u0 } = render(
      <SubscriptionForm
        newSub={{ ...baseSub, billingDay: 0 }}
        setNewSub={vi.fn()}
        setSubscriptions={setSubscriptions}
        setShowSubForm={setShowSubForm}
      />,
    );
    fireEvent.click(
      screen
        .getAllByRole("button")
        .find((b) => b.textContent?.trim() === "Додати")!,
    );
    expect(setSubscriptions).not.toHaveBeenCalled();
    u0();

    // 99 — must NOT call setSubscriptions
    const { unmount: u99 } = render(
      <SubscriptionForm
        newSub={{ ...baseSub, billingDay: 99 }}
        setNewSub={vi.fn()}
        setSubscriptions={setSubscriptions}
        setShowSubForm={setShowSubForm}
      />,
    );
    fireEvent.click(
      screen
        .getAllByRole("button")
        .find((b) => b.textContent?.trim() === "Додати")!,
    );
    expect(setSubscriptions).not.toHaveBeenCalled();
    u99();

    // 15 — valid, must commit and close the form
    render(
      <SubscriptionForm
        newSub={{ ...baseSub, billingDay: 15 }}
        setNewSub={vi.fn()}
        setSubscriptions={setSubscriptions}
        setShowSubForm={setShowSubForm}
      />,
    );
    fireEvent.click(
      screen
        .getAllByRole("button")
        .find((b) => b.textContent?.trim() === "Додати")!,
    );
    expect(setSubscriptions).toHaveBeenCalledTimes(1);
    expect(setShowSubForm).toHaveBeenCalledWith(false);
  });

  it("періодичність: квартальна без місяця неактивна, з місяцем зберігає period і billingMonth", () => {
    const setSubscriptions = vi.fn();
    const base = {
      name: "Хостинг",
      emoji: "\u{1F4F1}",
      keyword: "",
      billingDay: 10,
      currency: "UAH",
    };
    const { unmount } = render(
      <SubscriptionForm
        newSub={{ ...base, period: "quarterly" }}
        setNewSub={vi.fn()}
        setSubscriptions={setSubscriptions}
        setShowSubForm={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Як часто списується")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Додати" })).toBeDisabled();
    expect(screen.getByText("Обери місяць списання.")).toBeInTheDocument();
    unmount();

    render(
      <SubscriptionForm
        newSub={{ ...base, period: "yearly", billingMonth: 3 }}
        setNewSub={vi.fn()}
        setSubscriptions={setSubscriptions}
        setShowSubForm={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Додати" }));
    const saved = setSubscriptions.mock.calls[0]?.[0]([]);
    expect(saved[0]).toMatchObject({ period: "yearly", billingMonth: 3 });
  });

  it("очікувана сума лягає в мінорні одиниці, без неї поля немає", () => {
    const setSubscriptions = vi.fn();
    const base = {
      name: "Netflix",
      emoji: "x",
      keyword: "",
      billingDay: 5,
      currency: "USD",
    };
    for (const expected of ["9.99", ""]) {
      const { unmount } = render(
        <SubscriptionForm
          newSub={{ ...base, expected }}
          setNewSub={vi.fn()}
          setSubscriptions={setSubscriptions}
          setShowSubForm={vi.fn()}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Додати" }));
      unmount();
    }
    const [withSum, without] = setSubscriptions.mock.calls.map(
      (call) => call[0]([])[0],
    );
    expect(withSum).toMatchObject({ expectedAmount: 999, currency: "USD" });
    // `amount` читала б стара форма запису як гривні.
    expect(withSum).not.toHaveProperty("amount");
    expect(withSum).not.toHaveProperty("expected");
    expect(without).not.toHaveProperty("expectedAmount");
  });

  it("знайдена операція: валюта рахунку, а з прихованими сумами лише назва", () => {
    const usd = {
      id: "t1",
      amount: -1099,
      time: 1_780_000_000,
      description: "STREAM",
      currencyCode: 840,
    };
    const view = (showBalance: boolean) => (
      <SubscriptionForm
        newSub={{
          name: "Stream",
          emoji: "x",
          keyword: "stream",
          billingDay: 5,
          currency: "USD",
        }}
        setNewSub={vi.fn()}
        setSubscriptions={vi.fn()}
        setShowSubForm={vi.fn()}
        transactions={[usd]}
        showBalance={showBalance}
      />
    );
    const { rerender } = render(view(true));
    expect(screen.getByText("Знайдено: STREAM · 10,99 $")).toBeInTheDocument();
    rerender(view(false));
    expect(screen.getByText("Знайдено: STREAM")).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain("10,99");
  });

  it("сума без слова для пошуку попереджає про прогноз і не блокує", () => {
    render(
      <SubscriptionForm
        newSub={{
          name: "Stream",
          emoji: "x",
          keyword: "",
          billingDay: 5,
          currency: "UAH",
          expected: "349",
        }}
        setNewSub={vi.fn()}
        setSubscriptions={vi.fn()}
        setShowSubForm={vi.fn()}
      />,
    );
    expect(screen.getByText(/Без слова прогноз/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Додати" })).toBeEnabled();
  });

  it("місячна підписка не пише period у запис", () => {
    const setSubscriptions = vi.fn();
    render(
      <SubscriptionForm
        newSub={{
          name: "Netflix",
          emoji: "x",
          keyword: "",
          billingDay: 5,
          currency: "UAH",
          period: "monthly",
        }}
        setNewSub={vi.fn()}
        setSubscriptions={setSubscriptions}
        setShowSubForm={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Додати" }));
    const saved = setSubscriptions.mock.calls[0]?.[0]([]);
    expect(saved[0]).not.toHaveProperty("period");
    expect(saved[0]).not.toHaveProperty("billingMonth");
  });

  it("calls setShowSubForm(false) on cancel", () => {
    const onCancel = vi.fn();
    render(
      <SubscriptionForm
        newSub={{
          name: "",
          emoji: "",
          keyword: "",
          billingDay: "",
          currency: "UAH",
        }}
        setNewSub={vi.fn()}
        setSubscriptions={vi.fn()}
        setShowSubForm={onCancel}
      />,
    );
    const cancelBtn = screen
      .getAllByRole("button")
      .find((b) => b.textContent?.trim() === "Скасувати");
    fireEvent.click(cancelBtn!);
    expect(onCancel).toHaveBeenCalledWith(false);
  });
});

describe("AssetForm", () => {
  it("renders the form as UAH-only without a currency selector", () => {
    render(
      withQueryClient(
        <AssetForm
          newAsset={{ name: "", amount: "", currency: "UAH", emoji: "" }}
          setNewAsset={vi.fn()}
          setManualAssets={vi.fn()}
          setShowAssetForm={vi.fn()}
        />,
      ),
    );
    expect(screen.getByText("Новий актив")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Сума")).toBeInTheDocument();
    expect(screen.getByText("UAH")).toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: /валюта активу/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Додати" })).toBeDisabled();
  });

  it("offers «Своє / Мені винні» for a new asset only", () => {
    const onKindChange = vi.fn();
    const props = {
      newAsset: { name: "", amount: "", currency: "UAH", emoji: "" },
      setNewAsset: vi.fn(),
      setManualAssets: vi.fn(),
      setShowAssetForm: vi.fn(),
      onKindChange,
    };
    const { rerender } = render(withQueryClient(<AssetForm {...props} />));
    const kind = screen.getByRole("radiogroup", { name: "Тип активу" });
    fireEvent.click(within(kind).getByRole("radio", { name: "Своє" }));
    expect(onKindChange).not.toHaveBeenCalled();
    fireEvent.click(within(kind).getByRole("radio", { name: "Мені винні" }));
    expect(onKindChange).toHaveBeenCalledWith("receivable");

    rerender(withQueryClient(<AssetForm {...props} editingId="a-1" />));
    expect(screen.queryByRole("radiogroup", { name: "Тип активу" })).toBeNull();
  });

  it("calls setShowAssetForm(false) on cancel", () => {
    const setShowAssetForm = vi.fn();
    const { baseElement: container } = render(
      withQueryClient(
        <AssetForm
          newAsset={{ name: "Cash", amount: "100", currency: "UAH", emoji: "" }}
          setNewAsset={vi.fn()}
          setManualAssets={vi.fn()}
          setShowAssetForm={setShowAssetForm}
        />,
      ),
    );
    fireEvent.click(
      within(container)
        .getAllByRole("button")
        .find((b) => b.textContent?.trim() === "Скасувати")!,
    );
    expect(setShowAssetForm).toHaveBeenCalledWith(false);
  });

  it("emits name and amount field updates without changing currency", () => {
    const setNewAsset = vi.fn();
    render(
      withQueryClient(
        <AssetForm
          newAsset={{ name: "Cash", amount: "100", currency: "USD", emoji: "" }}
          setNewAsset={setNewAsset}
          setManualAssets={vi.fn()}
          setShowAssetForm={vi.fn()}
        />,
      ),
    );

    fireEvent.change(screen.getByLabelText("Назва активу"), {
      target: { value: "Брокерський рахунок" },
    });
    fireEvent.change(screen.getByLabelText("Сума активу"), {
      target: { value: "2500" },
    });

    const updaters = setNewAsset.mock.calls.map(
      ([updater]) =>
        updater as (asset: {
          name: string;
          amount: string;
          currency: string;
          emoji: string;
        }) => {
          name: string;
          amount: string;
          currency: string;
          emoji: string;
        },
    );
    const base = { name: "Cash", amount: "100", currency: "USD", emoji: "" };
    expect(updaters[0]!(base)).toMatchObject({ name: expect.any(String) });
    expect(updaters[1]!(base)).toMatchObject({ amount: expect.any(String) });
    expect(updaters).toHaveLength(2);
  });

  it("rejects non-positive amounts and saves a positive one", () => {
    const setManualAssets = vi.fn();
    const setShowAssetForm = vi.fn();
    const base = { name: "Cash", currency: "UAH", emoji: "\u{1F4B0}" };

    // -1000 — must NOT be committed
    const { baseElement: c1, unmount: u1 } = render(
      withQueryClient(
        <AssetForm
          newAsset={{ ...base, amount: "-1000" }}
          setNewAsset={vi.fn()}
          setManualAssets={setManualAssets}
          setShowAssetForm={setShowAssetForm}
        />,
      ),
    );
    fireEvent.click(
      within(c1)
        .getAllByRole("button")
        .find((b) => b.textContent?.trim() === "Додати")!,
    );
    expect(setManualAssets).not.toHaveBeenCalled();
    u1();

    // 0 — must NOT be committed (asset of "0" is meaningless)
    const { baseElement: c2, unmount: u2 } = render(
      withQueryClient(
        <AssetForm
          newAsset={{ ...base, amount: "0" }}
          setNewAsset={vi.fn()}
          setManualAssets={setManualAssets}
          setShowAssetForm={setShowAssetForm}
        />,
      ),
    );
    fireEvent.click(
      within(c2)
        .getAllByRole("button")
        .find((b) => b.textContent?.trim() === "Додати")!,
    );
    expect(setManualAssets).not.toHaveBeenCalled();
    u2();

    // 1500 — happy path
    const { baseElement: c3 } = render(
      withQueryClient(
        <AssetForm
          newAsset={{ ...base, amount: "1500" }}
          setNewAsset={vi.fn()}
          setManualAssets={setManualAssets}
          setShowAssetForm={setShowAssetForm}
        />,
      ),
    );
    fireEvent.click(
      within(c3)
        .getAllByRole("button")
        .find((b) => b.textContent?.trim() === "Додати")!,
    );
    expect(setManualAssets).toHaveBeenCalledTimes(1);
    expect(setShowAssetForm).toHaveBeenCalledWith(false);
  });

  it("updates an existing asset when editingId is present", () => {
    const onUpdate = vi.fn();
    const setManualAssets = vi.fn();
    const { baseElement: container } = render(
      withQueryClient(
        <AssetForm
          newAsset={{
            name: "Депозит",
            amount: "1500",
            currency: "UAH",
            emoji: "",
          }}
          setNewAsset={vi.fn()}
          setManualAssets={setManualAssets}
          setShowAssetForm={vi.fn()}
          editingId="asset-1"
          onUpdate={onUpdate}
        />,
      ),
    );

    fireEvent.click(
      within(container)
        .getAllByRole("button")
        .find((b) => b.textContent?.trim() === "Зберегти")!,
    );

    expect(onUpdate).toHaveBeenCalledWith(
      "asset-1",
      expect.objectContaining({ id: "asset-1", name: "Депозит", amount: 1500 }),
    );
    expect(setManualAssets).not.toHaveBeenCalled();
  });
});

describe("ReceivableForm", () => {
  it("creates a receivable only after the optional return date is corrected", () => {
    const setReceivables = vi.fn();
    const form = (dueDate: string) => (
      <ReceivableForm
        newRecv={{
          name: "Позика",
          emoji: "",
          amount: "100",
          note: "",
          dueDate,
        }}
        setNewRecv={vi.fn()}
        setReceivables={setReceivables}
        setShowRecvForm={vi.fn()}
      />
    );
    const { rerender } = render(form("2100-01-02"));
    const submit = screen.getByRole("button", { name: "Додати" });
    expect(screen.getByText("Дата поза допустимим діапазоном.")).toBeVisible();
    fireEvent.click(submit);
    expect(setReceivables).not.toHaveBeenCalled();
    expect(submit).toBeDisabled();

    rerender(form("2100-01-01"));
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    expect(setReceivables.mock.calls[0]![0]([])).toEqual([
      expect.objectContaining({ dueDate: "2100-01-01", amount: 100 }),
    ]);
  });

  it("renders the receivable inputs", () => {
    render(
      <ReceivableForm
        newRecv={{ name: "", emoji: "", amount: "", note: "", dueDate: "" }}
        setNewRecv={vi.fn()}
        setReceivables={vi.fn()}
        setShowRecvForm={vi.fn()}
      />,
    );
    expect(screen.getByPlaceholderText("Сума ₴")).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText("Нотатка (необовʼязково)"),
    ).toBeInTheDocument();
    const dueDate = screen.getByLabelText("Дата повернення");
    expect(dueDate).toHaveClass("w-full");
    expect(screen.getByRole("button", { name: "Додати" })).toBeDisabled();
    expect(
      screen.getByText("Заповни імʼя та вкажи суму більше нуля."),
    ).toBeInTheDocument();
  });

  it("показує «Максимальна сума», коли ввід упирається у стелю (MoneyInput обрізає мовчки)", () => {
    function Harness() {
      const [newRecv, setNewRecv] = useState({
        name: "Alice",
        emoji: "",
        amount: "",
        note: "",
        dueDate: "",
      });
      return (
        <ReceivableForm
          newRecv={newRecv}
          setNewRecv={setNewRecv}
          setReceivables={vi.fn()}
          setShowRecvForm={vi.fn()}
        />
      );
    }
    render(<Harness />);
    const field = screen.getByLabelText("Сума у гривнях");
    fireEvent.change(field, { target: { value: "5000" } });
    expect(screen.queryByText("Максимальна сума: 10 000 000 ₴")).toBeNull();
    // Рівно стеля — допустиме значення, підказки немає.
    fireEvent.change(field, { target: { value: "10000000" } });
    expect(screen.queryByText("Максимальна сума: 10 000 000 ₴")).toBeNull();
    expect(field).not.toHaveAttribute("aria-describedby");
    fireEvent.change(field, { target: { value: "99999999999" } });
    const hint = screen.getByText("Максимальна сума: 10 000 000 ₴");
    expect(hint).toBeInTheDocument();
    // Підказка привʼязана до поля.
    expect(field).toHaveAttribute("aria-describedby", hint.id);
    // Далі людина виправила ввід у межах стелі: підказка зникає.
    fireEvent.change(field, { target: { value: "5000" } });
    expect(screen.queryByText("Максимальна сума: 10 000 000 ₴")).toBeNull();
  });

  it("calls setShowRecvForm(false) on cancel", () => {
    const setShowRecvForm = vi.fn();
    const { baseElement: container } = render(
      <ReceivableForm
        newRecv={{
          name: "Alice",
          emoji: "",
          amount: "100",
          note: "",
          dueDate: "",
        }}
        setNewRecv={vi.fn()}
        setReceivables={vi.fn()}
        setShowRecvForm={setShowRecvForm}
      />,
    );
    fireEvent.click(
      within(container)
        .getAllByRole("button")
        .find((b) => b.textContent?.trim() === "Скасувати")!,
    );
    expect(setShowRecvForm).toHaveBeenCalledWith(false);
  });

  it("rejects non-positive amounts and saves a positive one", () => {
    const setReceivables = vi.fn();
    const setShowRecvForm = vi.fn();
    const base = { name: "Alice", emoji: "", note: "", dueDate: "" };

    // -500 — must NOT be committed
    const { baseElement: c1, unmount: u1 } = render(
      <ReceivableForm
        newRecv={{ ...base, amount: "-500" }}
        setNewRecv={vi.fn()}
        setReceivables={setReceivables}
        setShowRecvForm={setShowRecvForm}
      />,
    );
    fireEvent.click(
      within(c1)
        .getAllByRole("button")
        .find((b) => b.textContent?.trim() === "Додати")!,
    );
    expect(setReceivables).not.toHaveBeenCalled();
    u1();

    // 0 — must NOT be committed
    const { baseElement: c2, unmount: u2 } = render(
      <ReceivableForm
        newRecv={{ ...base, amount: "0" }}
        setNewRecv={vi.fn()}
        setReceivables={setReceivables}
        setShowRecvForm={setShowRecvForm}
      />,
    );
    fireEvent.click(
      within(c2)
        .getAllByRole("button")
        .find((b) => b.textContent?.trim() === "Додати")!,
    );
    expect(setReceivables).not.toHaveBeenCalled();
    u2();

    // 500 — happy path
    const { baseElement: c3 } = render(
      <ReceivableForm
        newRecv={{ ...base, amount: "500" }}
        setNewRecv={vi.fn()}
        setReceivables={setReceivables}
        setShowRecvForm={setShowRecvForm}
      />,
    );
    fireEvent.click(
      within(c3)
        .getAllByRole("button")
        .find((b) => b.textContent?.trim() === "Додати")!,
    );
    expect(setReceivables).toHaveBeenCalledTimes(1);
    expect(setShowRecvForm).toHaveBeenCalledWith(false);
  });
});

describe("DebtForm", () => {
  it("updates a debt only after the optional repayment date is corrected", () => {
    const onUpdate = vi.fn();
    const form = (dueDate: string) => (
      <DebtForm
        newDebt={{
          name: "Позика",
          emoji: "",
          totalAmount: "100",
          dueDate,
          autoLinkKeyword: "",
        }}
        editingId="debt-repair"
        setNewDebt={vi.fn()}
        setManualDebts={vi.fn()}
        setShowDebtForm={vi.fn()}
        onUpdate={onUpdate}
      />
    );
    const { rerender } = render(form("1969-12-31"));
    const submit = screen.getByRole("button", { name: "Зберегти" });
    expect(screen.getByText("Дата поза допустимим діапазоном.")).toBeVisible();
    fireEvent.click(submit);
    expect(onUpdate).not.toHaveBeenCalled();
    expect(submit).toBeDisabled();

    rerender(form(""));
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    expect(onUpdate).toHaveBeenCalledExactlyOnceWith(
      "debt-repair",
      expect.objectContaining({ dueDate: "", totalAmount: 100 }),
    );
  });

  it("renders the debt form title and inputs", () => {
    render(
      <DebtForm
        newDebt={{
          name: "",
          emoji: "",
          totalAmount: "",
          dueDate: "",
          autoLinkKeyword: "",
        }}
        setNewDebt={vi.fn()}
        setManualDebts={vi.fn()}
        setShowDebtForm={vi.fn()}
      />,
    );
    expect(screen.getByText("Новий борг")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Початкова сума ₴")).toBeInTheDocument();
    const dueDate = screen.getByLabelText("Дата погашення");
    expect(dueDate).toHaveClass("w-full");
    expect(screen.getByRole("button", { name: "Додати" })).toBeDisabled();
    expect(
      screen.getByText("Заповни назву та вкажи суму боргу більше нуля."),
    ).toBeInTheDocument();
  });

  it("calls setShowDebtForm(false) on cancel", () => {
    const onCancel = vi.fn();
    const { baseElement: container } = render(
      <DebtForm
        newDebt={{
          name: "",
          emoji: "",
          totalAmount: "",
          dueDate: "",
          autoLinkKeyword: "",
        }}
        setNewDebt={vi.fn()}
        setManualDebts={vi.fn()}
        setShowDebtForm={onCancel}
      />,
    );
    const cancelBtn = within(container)
      .getAllByRole("button")
      .find((b) => b.textContent?.trim() === "Скасувати");
    fireEvent.click(cancelBtn!);
    expect(onCancel).toHaveBeenCalledWith(false);
  });

  it("emits debt name, amount, and due-date updates", () => {
    const setNewDebt = vi.fn();
    render(
      <DebtForm
        newDebt={{
          name: "Кредит",
          emoji: "",
          totalAmount: "1000",
          dueDate: "",
          autoLinkKeyword: "",
        }}
        setNewDebt={setNewDebt}
        setManualDebts={vi.fn()}
        setShowDebtForm={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Назва боргу (кредит, позика)"), {
      target: { value: "Розстрочка" },
    });
    fireEvent.change(screen.getByLabelText("Початкова сума боргу у гривнях"), {
      target: { value: "25000" },
    });
    fireEvent.change(screen.getByLabelText("Дата погашення"), {
      target: { value: "2026-09-15" },
    });

    const updaters = setNewDebt.mock.calls.map(
      ([updater]) =>
        updater as (debt: {
          name: string;
          emoji: string;
          totalAmount: string;
          dueDate: string;
        }) => {
          name: string;
          emoji: string;
          totalAmount: string;
          dueDate: string;
        },
    );
    const base = {
      name: "Кредит",
      emoji: "",
      totalAmount: "1000",
      dueDate: "",
    };
    expect(updaters[0]!(base)).toMatchObject({ name: expect.any(String) });
    expect(updaters[1]!(base)).toMatchObject({
      totalAmount: expect.any(String),
    });
    expect(updaters[2]!(base)).toMatchObject({
      dueDate: expect.any(String),
    });
  });

  it("commits a valid debt (name + totalAmount) and closes the form", () => {
    const setManualDebts = vi.fn();
    const setShowDebtForm = vi.fn();
    const { baseElement: container } = render(
      <DebtForm
        newDebt={{
          name: "Кредит",
          emoji: "\u{1F4B8}",
          totalAmount: "50000",
          dueDate: "",
          autoLinkKeyword: "",
        }}
        setNewDebt={vi.fn()}
        setManualDebts={setManualDebts}
        setShowDebtForm={setShowDebtForm}
      />,
    );
    fireEvent.click(
      within(container)
        .getAllByRole("button")
        .find((b) => b.textContent?.trim() === "Додати")!,
    );
    expect(setManualDebts).toHaveBeenCalledTimes(1);
    expect(setShowDebtForm).toHaveBeenCalledWith(false);
  });

  it("updates an existing debt when editingId is present", () => {
    const onUpdate = vi.fn();
    const setManualDebts = vi.fn();
    const { baseElement: container } = render(
      <DebtForm
        newDebt={{
          name: "Кредит",
          emoji: "\u{1F4B8}",
          totalAmount: "50000",
          dueDate: "2026-10-01",
          autoLinkKeyword: "",
        }}
        setNewDebt={vi.fn()}
        setManualDebts={setManualDebts}
        setShowDebtForm={vi.fn()}
        editingId="debt-1"
        onUpdate={onUpdate}
      />,
    );

    fireEvent.click(
      within(container)
        .getAllByRole("button")
        .find((b) => b.textContent?.trim() === "Зберегти")!,
    );

    expect(onUpdate).toHaveBeenCalledWith(
      "debt-1",
      expect.objectContaining({
        id: "debt-1",
        name: "Кредит",
        totalAmount: 50000,
      }),
    );
    expect(setManualDebts).not.toHaveBeenCalled();
  });

  it("пояснює суму пасиву з source та increase без подвійного обліку", () => {
    const { baseElement: container } = render(
      <DebtForm
        newDebt={{
          name: "Сашка",
          emoji: "",
          totalAmount: "721.14",
          dueDate: "",
          autoLinkKeyword: "",
        }}
        setNewDebt={vi.fn()}
        setManualDebts={vi.fn()}
        setShowDebtForm={vi.fn()}
        editingId="debt-1"
        editingDebt={{
          id: "debt-1",
          amount: 721.14,
          totalAmount: 721.14,
          linkedTxIds: ["source", "increase"],
          txLinks: {
            source: { role: "source", amount: 1000 },
            increase: { role: "increase", amount: 721.14 },
          },
        }}
      />,
    );

    expect(container).toHaveTextContent("Виникнення за операціями");
    expect(container).toHaveTextContent("Збільшення боргу");
    expect(container).toHaveTextContent(/1[\s\u202f]?721,14/);
    expect(container).toHaveTextContent(/операції виникнення більші/);
  });

  it("does not commit a debt when name is empty", () => {
    const setManualDebts = vi.fn();
    const { baseElement: container } = render(
      <DebtForm
        newDebt={{
          name: "",
          emoji: "\u{1F4B8}",
          totalAmount: "50000",
          dueDate: "",
          autoLinkKeyword: "",
        }}
        setNewDebt={vi.fn()}
        setManualDebts={setManualDebts}
        setShowDebtForm={vi.fn()}
      />,
    );
    fireEvent.click(
      within(container)
        .getAllByRole("button")
        .find((b) => b.textContent?.trim() === "Додати")!,
    );
    expect(setManualDebts).not.toHaveBeenCalled();
  });
});
