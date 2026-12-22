// @vitest-environment jsdom
/**
 * Tests for AssetsAssetsSection — the assets (receivables + manual assets)
 * portion of the Finyk Assets page.
 */
import { createRef } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { ToastProvider } from "@shared/hooks/useToast";
import type { ReactNode } from "react";

/**
 * `Money` розкладає суму на кілька DOM-вузлів (знак, гривні, копійки,
 * символ), тож рядковий матчер її не знаходить — порівнюємо `textContent`
 * вузла-обгортки. Нерозривні пробіли — escape-послідовностями: `\u00a0`
 * у розрядах від `formatNumberUk`, `\u202f` перед символом; у
 * коді обидва невидимі, тому в джерелі стоять escape-и, а не самі знаки.
 */
function moneyText(re: RegExp): boolean {
  return Array.from(document.querySelectorAll("span")).some((el) =>
    re.test(el.textContent ?? ""),
  );
}

// AssetsForm imports useFeatureGate (→ react-query) — stub to avoid provider
// wrapping in every test.
vi.mock("./AssetsForm", () => ({
  ReceivableForm: ({
    setShowRecvForm,
    onUpdate,
  }: {
    setShowRecvForm: (next: boolean) => void;
    onUpdate: (id: string, value: Record<string, unknown>) => void;
  }) => (
    <div data-testid="receivable-form">
      <button type="button" onClick={() => setShowRecvForm(false)}>
        close-receivable-form
      </button>
      <button
        type="button"
        onClick={() => onUpdate("recv-1", { name: "Оновлено", amount: 2500 })}
      >
        update-receivable-form
      </button>
    </div>
  ),
  AssetForm: ({
    setShowAssetForm,
    onUpdate,
  }: {
    setShowAssetForm: (next: boolean) => void;
    onUpdate: (id: string, value: Record<string, unknown>) => void;
  }) => (
    <div data-testid="asset-form">
      <button type="button" onClick={() => setShowAssetForm(false)}>
        close-asset-form
      </button>
      <button
        type="button"
        onClick={() => onUpdate("asset-1", { name: "Оновлений актив" })}
      >
        update-asset-form
      </button>
    </div>
  ),
  DebtForm: () => null,
  SubscriptionForm: () => null,
}));

vi.mock("@shared/lib/ui/undoToast", () => ({
  showUndoToast: vi.fn((_toast, opts: { msg: string; onUndo: () => void }) => {
    const btn = document.createElement("button");
    btn.setAttribute(
      "data-testid",
      opts.msg.includes("актив") ? "undo-asset-btn" : "undo-receivable-btn",
    );
    btn.textContent = "undo";
    btn.addEventListener("click", opts.onUndo);
    document.body.appendChild(btn);
  }),
}));

import { AssetsAssetsSection } from "./AssetsAssetsSection";
import type { useAssetsState } from "./useAssetsState";
import { __resetBalanceFirstPaintMirrorForTests } from "../lib/balanceVisibility";

type State = ReturnType<typeof useAssetsState>;

afterEach(() => {
  __resetBalanceFirstPaintMirrorForTests();
  cleanup();
  document
    .querySelectorAll('[data-testid^="undo-"]')
    .forEach((el) => el.remove());
});

function wrap(children: ReactNode) {
  return <ToastProvider>{children}</ToastProvider>;
}

function makeState(overrides: Partial<State> = {}): State {
  return {
    accounts: [],
    transactions: [],
    hiddenAccounts: [],
    manualAssets: [],
    setManualAssets: vi.fn(),
    editingAssetId: null,
    setEditingAssetId: vi.fn(),
    receivables: [],
    setReceivables: vi.fn(),
    editingRecvId: null,
    setEditingRecvId: vi.fn(),
    showRecvForm: false,
    setShowRecvForm: vi.fn(),
    showAssetForm: false,
    setShowAssetForm: vi.fn(),
    newRecv: { name: "", emoji: "", amount: 0 },
    setNewRecv: vi.fn(),
    newAsset: { name: "", emoji: "", amount: 0, currency: "UAH" },
    setNewAsset: vi.fn(),
    assetFormRef: createRef(),
    assetNameInputRef: createRef(),
    debtFormRef: createRef(),
    debtNameInputRef: createRef(),
    setTxPicker: vi.fn(),
    showBalance: true,
    // Extra fields required by the full State type
    monoDebtAccounts: [],
    monoDebtLinkedTxIds: {},
    manualDebts: [],
    setManualDebts: vi.fn(),
    showDebtForm: false,
    setShowDebtForm: vi.fn(),
    newDebt: { name: "", emoji: "", amount: 0 },
    setNewDebt: vi.fn(),
    subscriptions: [],
    setSubscriptions: vi.fn(),
    showSubForm: false,
    setShowSubForm: vi.fn(),
    newSub: {
      name: "",
      emoji: "",
      keyword: "",
      billingDay: "",
      currency: "UAH",
    },
    setNewSub: vi.fn(),
    openSections: { subscriptions: true, assets: true, liabilities: true },
    toggleSection: vi.fn(),
    txPickerTarget: null,
    txPicker: null,
    networth: 0,
    totalAssets: 0,
    totalDebt: 0,
    upcomingSchedule: [],
    ...overrides,
  } as unknown as State;
}

describe("AssetsAssetsSection", () => {
  it("renders the Картки Monobank section heading", () => {
    render(wrap(<AssetsAssetsSection state={makeState()} />));
    expect(screen.getByText("Картки Monobank")).toBeInTheDocument();
  });

  it("renders the Мені винні section heading", () => {
    render(wrap(<AssetsAssetsSection state={makeState()} />));
    expect(screen.getByText("Мені винні")).toBeInTheDocument();
  });

  it("renders the Інші активи section heading", () => {
    render(wrap(<AssetsAssetsSection state={makeState()} />));
    expect(screen.getByText("Інші активи")).toBeInTheDocument();
  });

  it("collapses and expands both user-managed asset blocks", () => {
    render(wrap(<AssetsAssetsSection state={makeState()} />));

    const receivablesToggle = screen.getByRole("button", {
      name: /Мені винні/,
    });
    fireEvent.click(receivablesToggle);
    expect(receivablesToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/Зберігай облік боргів/)).not.toBeVisible();

    const assetsToggle = screen.getByRole("button", { name: /Інші активи/ });
    fireEvent.click(assetsToggle);
    expect(assetsToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/Готівка, заощадження/)).not.toBeVisible();
  });

  it("shows the empty-state placeholder for receivables", () => {
    render(wrap(<AssetsAssetsSection state={makeState()} />));
    expect(
      screen.getByText(/Зберігай облік боргів і дат повернення/),
    ).toBeInTheDocument();
  });

  it("shows the empty-state chips for manual assets", () => {
    render(wrap(<AssetsAssetsSection state={makeState()} />));
    // Multiple elements may contain "Готівка" (the placeholder <p> and the chip
    // span) — use getAllByText and assert at least one element exists.
    expect(screen.getAllByText(/Готівка/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Депозит/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Інвестиції/).length).toBeGreaterThan(0);
  });

  it("does not render its own add buttons — the quick-action picker owns them", () => {
    render(wrap(<AssetsAssetsSection state={makeState()} />));
    expect(screen.queryByText("+ Додати актив «мені винні»")).toBeNull();
    expect(screen.queryByText("+ Додати актив")).toBeNull();
  });

  it("re-expands a collapsed group when its form is shown", () => {
    const { rerender } = render(
      wrap(<AssetsAssetsSection state={makeState()} />),
    );
    fireEvent.click(screen.getByRole("button", { name: /Мені винні/ }));
    expect(screen.queryByText(/Зберігай облік боргів/)).not.toBeVisible();

    // Quick-action «+ Актив → Мені винні» ставить showRecvForm — група має
    // розгорнутись сама, інакше форма лишиться невидимою.
    rerender(
      wrap(<AssetsAssetsSection state={makeState({ showRecvForm: true })} />),
    );
    expect(screen.getByTestId("receivable-form")).toBeVisible();
    expect(screen.getByRole("button", { name: /Мені винні/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("renders ReceivableForm when showRecvForm is true", () => {
    render(
      wrap(<AssetsAssetsSection state={makeState({ showRecvForm: true })} />),
    );
    expect(screen.getByTestId("receivable-form")).toBeInTheDocument();
  });

  it("closes and updates receivables through the form callbacks", () => {
    const setReceivables = vi.fn();
    const state = makeState({
      showRecvForm: true,
      editingRecvId: "recv-1",
      setReceivables,
      receivables: [
        {
          id: "recv-1",
          name: "Старий борг",
          linkedTxIds: ["tx-1"],
        },
      ] as unknown as State["receivables"],
    });

    render(wrap(<AssetsAssetsSection state={state} />));

    fireEvent.click(screen.getByText("close-receivable-form"));
    expect(state.setShowRecvForm).toHaveBeenCalledWith(false);
    expect(state.setEditingRecvId).toHaveBeenCalledWith(null);

    fireEvent.click(screen.getByText("update-receivable-form"));
    const updater = setReceivables.mock.calls[0]![0] as (
      receivables: State["receivables"],
    ) => State["receivables"];
    expect(updater(state.receivables)[0]).toMatchObject({
      id: "recv-1",
      name: "Оновлено",
      amount: 2500,
      linkedTxIds: ["tx-1"],
    });
    expect(state.setEditingRecvId).toHaveBeenCalledWith(null);
  });

  it("renders AssetForm when showAssetForm is true", () => {
    render(
      wrap(<AssetsAssetsSection state={makeState({ showAssetForm: true })} />),
    );
    expect(screen.getByTestId("asset-form")).toBeInTheDocument();
  });

  it("closes and updates manual assets through the form callbacks", () => {
    const setManualAssets = vi.fn();
    const state = makeState({
      showAssetForm: true,
      editingAssetId: "asset-1",
      setManualAssets,
      manualAssets: [
        {
          id: "asset-1",
          name: "Старий актив",
          amount: 1000,
          currency: "UAH",
        },
      ] as unknown as State["manualAssets"],
    });

    render(wrap(<AssetsAssetsSection state={state} />));

    fireEvent.click(screen.getByText("close-asset-form"));
    expect(state.setShowAssetForm).toHaveBeenCalledWith(false);
    expect(state.setEditingAssetId).toHaveBeenCalledWith(null);

    fireEvent.click(screen.getByText("update-asset-form"));
    const updater = setManualAssets.mock.calls[0]![0] as (
      assets: State["manualAssets"],
    ) => State["manualAssets"];
    // Правка зливається з наявним записом: поля, яких форма не знає
    // (журнал і курс рахунку-активу, `linkedTxIds`), не губляться.
    expect(updater(state.manualAssets)[0]).toEqual({
      id: "asset-1",
      name: "Оновлений актив",
      amount: 1000,
      currency: "UAH",
    });
    expect(state.setEditingAssetId).toHaveBeenCalledWith(null);
  });

  it("renders Monobank account cards when accounts are present", () => {
    const state = makeState({
      accounts: [
        {
          id: "acc1",
          balance: 100000,
          currencyCode: 980,
          type: "black",
        } as unknown as State["accounts"][0],
      ],
    });
    render(wrap(<AssetsAssetsSection state={state} />));
    // The card shows "Monobank" as the bank label for each linked account
    expect(screen.getByText("Monobank")).toBeInTheDocument();
    // Balance is shown (1000 UAH); the thousands-separator may be locale-specific
    expect(moneyText(/^1\u00a0000,00\u202f₴$/)).toBe(true);
  });

  it("marks excluded accounts and formats non-UAH card balances", () => {
    const state = makeState({
      accounts: [
        {
          id: "hidden",
          balance: 100000,
          currencyCode: 980,
          type: "black",
        },
        {
          id: "usd",
          balance: 4250,
          currencyCode: 840,
          type: "white",
        },
        {
          id: "eur",
          balance: 9900,
          currencyCode: 978,
          type: "eAid",
        },
      ] as unknown as State["accounts"],
      hiddenAccounts: ["hidden"],
    });

    render(wrap(<AssetsAssetsSection state={state} />));

    expect(moneyText(/^42,50\u202f\$$/)).toBe(true);
    expect(moneyText(/^99,00\u202f€$/)).toBe(true);
    // Excluded cards stay on screen (otherwise the toggle is unreachable) —
    // they are just labelled as not counted.
    expect(moneyText(/^1\u00a0000,00\u202f₴$/)).toBe(true);
    expect(screen.getByText("Не враховується")).toBeInTheDocument();
  });

  it("hides balance amounts when showBalance is false", () => {
    const state = makeState({
      accounts: [
        {
          id: "acc1",
          balance: 100000,
          currencyCode: 980,
          type: "black",
        } as unknown as State["accounts"][0],
      ],
      showBalance: false,
    });
    render(wrap(<AssetsAssetsSection state={state} />));
    // Balance masked with bullets
    expect(screen.getByText("••••")).toBeInTheDocument();
  });

  it("renders manual assets when present", () => {
    const state = makeState({
      manualAssets: [
        { name: "Готівка", emoji: "💵", amount: 5000, currency: "UAH" },
      ] as unknown as State["manualAssets"],
    });
    render(wrap(<AssetsAssetsSection state={state} />));
    expect(screen.getByText("Готівка")).toBeInTheDocument();
  });

  it("opens a manual asset in edit mode with its current values", () => {
    const asset = {
      id: "asset-1",
      name: "Готівка",
      emoji: "",
      amount: 5000,
      currency: "UAH",
    } as State["manualAssets"][number];
    const state = makeState({ manualAssets: [asset] });

    render(wrap(<AssetsAssetsSection state={state} />));
    fireEvent.click(
      screen.getByRole("button", { name: "Редагувати актив Готівка" }),
    );

    expect(state.setEditingAssetId).toHaveBeenCalledWith("asset-1");
    expect(state.setNewAsset).toHaveBeenCalledWith({
      name: "Готівка",
      emoji: "",
      amount: "5000",
      currency: "UAH",
    });
    expect(state.setShowAssetForm).toHaveBeenCalledWith(true);
  });

  it("expands long receivable and manual-asset lists", () => {
    const state = makeState({
      receivables: Array.from({ length: 4 }, (_, index) => ({
        id: `recv-${index + 1}`,
        name: `Борг ${index + 1}`,
        emoji: "",
        amount: 1000,
        linkedTxIds: [],
      })) as unknown as State["receivables"],
      manualAssets: Array.from({ length: 4 }, (_, index) => ({
        id: `asset-${index + 1}`,
        name: `Актив ${index + 1}`,
        emoji: "",
        amount: 5000,
        currency: "UAH",
      })) as unknown as State["manualAssets"],
    });

    render(wrap(<AssetsAssetsSection state={state} />));

    expect(screen.queryByText("Борг 4")).not.toBeInTheDocument();
    expect(screen.queryByText("Актив 4")).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByText("Показати всі (4)")[0]!);
    fireEvent.click(screen.getAllByText("Показати всі (4)")[0]!);

    expect(screen.getByText("Борг 4")).toBeInTheDocument();
    expect(screen.getByText("Актив 4")).toBeInTheDocument();
  });

  it("edits, links, and deletes receivables through DebtCard actions", () => {
    const setReceivables = vi.fn((updater) => {
      if (typeof updater === "function") {
        updater([
          {
            id: "recv-1",
            name: "Повернення",
            emoji: "🤝",
            amount: 1500,
            linkedTxIds: ["tx-in"],
          },
        ]);
      }
    });
    const state = makeState({
      setReceivables,
      receivables: [
        {
          id: "recv-1",
          name: "Повернення",
          emoji: "🤝",
          amount: 1500,
          note: "готівка",
          dueDate: "2026-08-10",
          linkedTxIds: ["tx-in"],
        },
      ] as unknown as State["receivables"],
    });

    render(wrap(<AssetsAssetsSection state={state} />));

    fireEvent.click(screen.getByRole("button", { name: /^Повернення/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "Редагувати Повернення" }),
    );
    expect(state.setEditingRecvId).toHaveBeenCalledWith("recv-1");
    expect(state.setNewRecv).toHaveBeenCalledWith({
      name: "Повернення",
      emoji: "🤝",
      amount: "1500",
      note: "готівка",
      dueDate: "2026-08-10",
    });
    expect(state.setShowRecvForm).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByText(/Прив.язати операції \(1\)/));
    expect(state.setTxPicker).toHaveBeenCalledWith({
      id: "recv-1",
      type: "recv",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Видалити Повернення" }),
    );
    expect(setReceivables).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("undo-receivable-btn"));
    expect(setReceivables).toHaveBeenCalledTimes(2);
  });

  it("deletes manual assets through the inline action", () => {
    const setManualAssets = vi.fn((updater) => {
      if (typeof updater === "function") {
        updater([
          { id: "asset-1", name: "Готівка", amount: 5000, currency: "UAH" },
        ]);
      }
    });
    const state = makeState({
      setManualAssets,
      manualAssets: [
        {
          id: "asset-1",
          name: "Готівка",
          emoji: "",
          amount: 5000,
          currency: "UAH",
        },
      ] as unknown as State["manualAssets"],
    });

    render(wrap(<AssetsAssetsSection state={state} />));

    fireEvent.click(
      screen.getByRole("button", { name: "Видалити актив Готівка" }),
    );
    expect(setManualAssets).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("undo-asset-btn"));
    expect(setManualAssets).toHaveBeenCalledTimes(2);
  });
});
