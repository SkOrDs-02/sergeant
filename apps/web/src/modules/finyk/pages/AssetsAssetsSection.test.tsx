// @vitest-environment jsdom
/**
 * Tests for AssetsAssetsSection — the assets (receivables + manual assets)
 * portion of the Finyk Assets page.
 */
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
import { AssetsReceivables } from "./AssetsReceivables";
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
    totalReceivable: 0,
    totalDebt: 0,
    ...overrides,
  } as unknown as State;
}

describe("AssetsAssetsSection", () => {
  it("дає додати ще один актив, коли капітал уже не порожній", () => {
    const openAssetForm = vi.fn();
    render(
      wrap(
        <AssetsAssetsSection
          state={makeState({ totalAssets: 1200, openAssetForm })}
        />,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Додати актив" }));
    expect(openAssetForm).toHaveBeenCalledTimes(1);
  });
  it("«Що є» рахує без «Мені винні»: вони стоять нижче, у «Боргах»", () => {
    render(
      wrap(
        <AssetsAssetsSection
          state={makeState({ totalAssets: 15000, totalReceivable: 5000 })}
        />,
      ),
    );
    expect(screen.getByRole("heading", { name: "Що є" })).toBeInTheDocument();
    expect(moneyText(/^10\u00a0000\u202f₴$/)).toBe(true);
  });

  it("порожні «Мені винні»: «Нічого не записано» і «Додати»", () => {
    const openRecvForm = vi.fn();
    render(wrap(<AssetsReceivables state={makeState({ openRecvForm })} />));
    expect(screen.getByText("Нічого не записано")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /мені винні/ }));
    expect(openRecvForm).toHaveBeenCalledTimes(1);
  });

  it("renders ReceivableForm when showRecvForm is true", () => {
    render(
      wrap(<AssetsReceivables state={makeState({ showRecvForm: true })} />),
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

    render(wrap(<AssetsReceivables state={state} />));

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
      totalAssets: 1000,
      networth: 400,
      showBalance: false,
    });
    const { container } = render(wrap(<AssetsAssetsSection state={state} />));
    // Bullets stand in both the section total and the account row
    expect(screen.getAllByText("••••")).toHaveLength(2);
    expect(container.textContent).not.toMatch(/1\s?000/);
  });

  it("не повторює суму, коли вона дорівнює капіталу", () => {
    const { rerender } = render(
      wrap(
        <AssetsAssetsSection
          state={makeState({ totalAssets: 1000, networth: 1000 })}
        />,
      ),
    );
    const heading = () => screen.getByRole("heading", { name: "Що є" });
    expect(heading().parentElement).toHaveTextContent(/^Що є$/);

    rerender(
      wrap(
        <AssetsAssetsSection
          state={makeState({ totalAssets: 1000, networth: 400 })}
        />,
      ),
    );
    expect(heading().parentElement).toHaveTextContent(/1\s?000/);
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
    fireEvent.click(screen.getByRole("button", { name: /^Готівка/ }));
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
      receivables: Array.from({ length: 7 }, (_, index) => ({
        id: `recv-${index + 1}`,
        name: `Борг ${index + 1}`,
        emoji: "",
        amount: 1000,
        linkedTxIds: [],
      })) as unknown as State["receivables"],
      manualAssets: Array.from({ length: 7 }, (_, index) => ({
        id: `asset-${index + 1}`,
        name: `Актив ${index + 1}`,
        emoji: "",
        amount: 5000,
        currency: "UAH",
      })) as unknown as State["manualAssets"],
    });

    render(
      wrap(
        <>
          <AssetsAssetsSection state={state} />
          <AssetsReceivables state={state} />
        </>,
      ),
    );

    expect(screen.queryByText("Борг 7")).not.toBeInTheDocument();
    expect(screen.queryByText("Актив 7")).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByText("Показати всі (7)")[0]!);
    fireEvent.click(screen.getAllByText("Показати всі (7)")[0]!);

    expect(screen.getByText("Борг 7")).toBeInTheDocument();
    expect(screen.getByText("Актив 7")).toBeInTheDocument();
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

    render(wrap(<AssetsReceivables state={state} />));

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

    fireEvent.click(screen.getByRole("button", { name: /^Готівка/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "Видалити актив Готівка" }),
    );
    expect(setManualAssets).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("undo-asset-btn"));
    expect(setManualAssets).toHaveBeenCalledTimes(2);
  });
});
