// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";

vi.mock("../../../core/observability/analytics", () => ({
  trackEvent: vi.fn(),
  ANALYTICS_EVENTS: {
    FINYK_TX_CATEGORIZED: "finyk_tx_categorized",
    FINYK_MODEL_CATEGORY_REVIEWED: "finyk_model_category_reviewed",
  },
}));

// `SilpoReceiptSection` (rendered for every non-income transaction) reads
// `useSilpoSyncState` via `@tanstack/react-query` — mock the API so this
// suite (which has nothing to do with the Silpo experiment) doesn't hit a
// real, unmocked `httpClient` fetch. Status stays "disconnected", so the
// section renders nothing and every existing assertion here is unaffected.
vi.mock("@shared/api", async () => {
  const actual =
    await vi.importActual<typeof import("@shared/api")>("@shared/api");
  return {
    ...actual,
    silpoApi: {
      syncState: vi.fn().mockResolvedValue({
        status: "disconnected",
        accessTokenExpiresAt: null,
        lastSyncAt: null,
        receiptsCount: 0,
      }),
      sync: vi.fn(),
      disconnect: vi.fn(),
      wipe: vi.fn(),
      receipts: vi.fn(),
      receiptDetail: vi.fn(),
    },
  };
});

import { trackEvent } from "../../../core/observability/analytics";
import { BankTransactionDetailsSheet } from "./BankTransactionDetailsSheet";
import {
  __resetMerchantCategoryDecisionsForTests,
  recordMerchantModelDecisions,
} from "../lib/merchantCategoryDecisions";
import { normalizeMerchantKey } from "@sergeant/finyk-domain/lib/recurringDetect";

// Крок 5 каскаду (спека finyk-smart-categorization, етап 2): мерчант, якого
// не впізнали ні слова, ні MCC, і рішення моделі про нього в локальному сторі.
const OPAQUE: Transaction = {
  id: "bank-opaque",
  amount: -12000,
  date: "2026-12-10",
  categoryId: "",
  type: "expense",
  source: "mono",
  time: Math.floor(new Date("2026-12-10T09:30:00+02:00").getTime() / 1000),
  description: "ФОП Ковальчук Ірина",
  mcc: 7299,
  accountId: "account-1",
  manual: false,
  _source: "mono",
  _accountId: "account-1",
  _manual: false,
};
const KEY = normalizeMerchantKey(OPAQUE.description);

function renderSheet(
  overrides: Partial<Parameters<typeof BankTransactionDetailsSheet>[0]> = {},
) {
  const onCategoryChange = vi.fn();
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <BankTransactionDetailsSheet
          transaction={OPAQUE}
          accounts={[{ id: "account-1", type: "black" }]}
          hidden={false}
          excludedFromStats={false}
          txSplits={{}}
          manualDebts={[]}
          setManualDebts={vi.fn()}
          setLinkedTxRole={vi.fn()}
          onCategoryChange={onCategoryChange}
          onNoteChange={vi.fn()}
          onSplitChange={vi.fn()}
          onToggleHidden={vi.fn()}
          onToggleExcludedFromStats={vi.fn()}
          onClose={vi.fn()}
          {...overrides}
        />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return { onCategoryChange };
}

afterEach(() => {
  cleanup();
  vi.mocked(trackEvent).mockClear();
  window.localStorage.clear();
  __resetMerchantCategoryDecisionsForTests();
});

describe("BankTransactionDetailsSheet: рішення моделі", () => {
  it("без рішення: жодної підказки", () => {
    renderSheet();
    expect(screen.queryByTestId("merchant-model-auto")).toBeNull();
    expect(screen.queryByTestId("merchant-model-suggestion")).toBeNull();
  });

  it("впевнене рішення ставить категорію й пояснює звідки", () => {
    recordMerchantModelDecisions([
      { merchantKey: KEY, categoryId: "beauty", confidence: 0.9 },
    ]);
    renderSheet();
    expect(screen.getByTestId("merchant-model-auto")).toBeInTheDocument();
    expect(screen.queryByTestId("merchant-model-suggestion")).toBeNull();
  });

  it("невпевнене рішення лише пропонує, тап ставить явний override", () => {
    recordMerchantModelDecisions([
      { merchantKey: KEY, categoryId: "beauty", confidence: 0.6 },
    ]);
    const { onCategoryChange } = renderSheet();
    const accept = screen.getByRole("button", { name: /Поставити «/ });
    fireEvent.click(accept);
    expect(onCategoryChange).toHaveBeenCalledWith("bank-opaque", "beauty");
  });

  it("явний вибір людини сильніший: підказки немає", () => {
    recordMerchantModelDecisions([
      { merchantKey: KEY, categoryId: "beauty", confidence: 0.9 },
    ]);
    renderSheet({ overrideCatId: "health" });
    expect(screen.queryByTestId("merchant-model-auto")).toBeNull();
  });

  it("надходження від компанії: підказка з категорією надходження", () => {
    const income: Transaction = {
      ...OPAQUE,
      id: "bank-income",
      amount: 120000,
      type: "income",
      description: 'Від: ТОВ "ІНЖУР КЕПІТАЛ"',
      mcc: 4829,
    };
    recordMerchantModelDecisions([
      {
        merchantKey: "in:тов інжур кепітал",
        categoryId: "in_assets",
        confidence: 0.7,
      },
    ]);
    const { onCategoryChange } = renderSheet({ transaction: income });
    expect(screen.getByTestId("merchant-model-suggestion")).toHaveTextContent(
      "Дохід з активів",
    );
    fireEvent.click(screen.getByRole("button", { name: /Поставити «/ }));
    expect(onCategoryChange).toHaveBeenCalledWith("bank-income", "in_assets");
  });

  it("впевнене рішення про надходження ставить категорію саме", () => {
    const income: Transaction = {
      ...OPAQUE,
      id: "bank-income",
      amount: 120000,
      type: "income",
      description: "Від: ТОВ Пенсійний фонд",
      mcc: 4829,
    };
    recordMerchantModelDecisions([
      {
        merchantKey: "in:тов пенсійний фонд",
        categoryId: "pension",
        confidence: 0.95,
      },
    ]);
    renderSheet({ transaction: income });
    expect(screen.getByTestId("merchant-model-auto")).toBeInTheDocument();
    // Закритий пікер показує обрану категорію на кнопці-тригері.
    expect(
      screen.getByRole("button", { name: /Пенсія\/соц\./ }),
    ).toHaveAttribute("aria-haspopup", "dialog");
  });

  it("«Не те» ховає підказку для мерчанта і не міняє категорію", () => {
    recordMerchantModelDecisions([
      { merchantKey: KEY, categoryId: "beauty", confidence: 0.6 },
    ]);
    const { onCategoryChange } = renderSheet();
    fireEvent.click(screen.getByRole("button", { name: /^Не те/ }));
    expect(screen.queryByTestId("merchant-model-suggestion")).toBeNull();
    expect(onCategoryChange).not.toHaveBeenCalled();
    expect(trackEvent).toHaveBeenCalledWith(
      "finyk_model_category_reviewed",
      expect.objectContaining({ outcome: "dismissed", chosen_kind: "none" }),
    );

    cleanup();
    renderSheet({ transaction: { ...OPAQUE, id: "bank-opaque-2" } });
    expect(screen.queryByTestId("merchant-model-suggestion")).toBeNull();
  });

  it("відхилення не гасить впевнене рішення", () => {
    recordMerchantModelDecisions([
      { merchantKey: KEY, categoryId: "beauty", confidence: 0.6 },
    ]);
    renderSheet();
    fireEvent.click(screen.getByRole("button", { name: /^Не те/ }));
    cleanup();
    recordMerchantModelDecisions([
      { merchantKey: KEY, categoryId: "beauty", confidence: 0.9 },
    ]);
    renderSheet();
    expect(screen.getByTestId("merchant-model-auto")).toBeInTheDocument();
  });
});
