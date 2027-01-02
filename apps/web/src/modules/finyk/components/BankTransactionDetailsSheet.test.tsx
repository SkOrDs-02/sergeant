// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildFinykExcludedTxIds } from "@sergeant/finyk-domain";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import type { MerchantRule } from "@sergeant/finyk-domain/lib/merchantRules";

vi.mock("../../../core/observability/analytics", () => ({
  trackEvent: vi.fn(),
  ANALYTICS_EVENTS: { FINYK_TX_CATEGORIZED: "finyk_tx_categorized" },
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

import { availablePairs } from "../pages/transactions/manualTransferPairs";
import { BankTransactionDetailsSheet } from "./BankTransactionDetailsSheet";

const TRANSACTION: Transaction = {
  id: "bank-1",
  amount: -25000,
  date: "2026-07-28",
  categoryId: "food",
  type: "expense",
  source: "mono",
  time: Math.floor(new Date("2026-07-28T09:30:00+03:00").getTime() / 1000),
  description: "Сільпо",
  mcc: 5411,
  accountId: "account-1",
  manual: false,
  _source: "mono",
  _accountId: "account-1",
  _manual: false,
};

// Надходження 500 грн: база для кейсів категорії «Борг» (PR-3). Сума в
// копійках, бо саме з неї підставляється totalAmount пасиву без перенабору.
const INCOME_TRANSACTION: Transaction = {
  ...TRANSACTION,
  id: "bank-income-1",
  amount: 50000,
  categoryId: "in_salary",
  type: "income",
  description: "Зарахування",
};

function renderSheet(
  overrides: Partial<Parameters<typeof BankTransactionDetailsSheet>[0]> = {},
) {
  const handlers = {
    onCategoryChange: vi.fn(),
    onNoteChange: vi.fn(),
    onSplitChange: vi.fn(),
    onToggleHidden: vi.fn(),
    onToggleExcludedFromStats: vi.fn(),
    onClose: vi.fn(),
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    // `SilpoReceiptSection` усередині ходить у `useNavigate` (CTA «Звʼязати
    // Сільпо» на транзакціях, що виглядають як покупка в Сільпо), а хук
    // кидає без роутер-контексту — той самий патерн, що вже вимагає
    // `MemoryRouter` у тестах `FinykInsightsBlock` і `useFinykBackupSync`.
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <BankTransactionDetailsSheet
          transaction={TRANSACTION}
          accounts={[{ id: "account-1", type: "black" }]}
          hidden={false}
          excludedFromStats={false}
          txSplits={{}}
          manualDebts={[]}
          setManualDebts={vi.fn()}
          setLinkedTxRole={vi.fn()}
          {...handlers}
          {...overrides}
        />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return handlers;
}

afterEach(cleanup);

describe("BankTransactionDetailsSheet", () => {
  it("без курсу показує валюту картки, не дає розділити центи як гривні", () => {
    renderSheet({
      transaction: {
        ...TRANSACTION,
        amount: -1250,
        accountCurrencyCode: 840,
        amountUah: null,
        currencyCode: 978,
        operationAmount: -1100,
      },
    });
    const sheet = screen.getByRole("dialog");
    expect(sheet).toHaveTextContent(/12,50\s*\$/);
    expect(sheet).not.toHaveTextContent(/[₴€]/);
    expect(screen.queryByRole("button", { name: /Розділити/ })).toBeNull();
  });

  it("під маскою не показує валютний підпис і курс НБУ", () => {
    renderSheet({
      hideAmount: true,
      transaction: {
        ...TRANSACTION,
        amount: -415_000,
        accountAmount: -10_000,
        accountCurrencyCode: 840,
        amountUah: -415_000,
        fxRate: { uahPerUnit: 41.5, date: "2026-11-24" },
      },
    });
    expect(screen.queryByTestId("finyk-tx-fx-rate")).toBeNull();
    expect(
      screen.getByRole("button", { name: /Прихована сума/ }),
    ).toBeInTheDocument();
  });

  it("показує курс НБУ видимим текстом для перерахованої валютної операції", () => {
    renderSheet({
      transaction: {
        ...TRANSACTION,
        amount: -415_000,
        accountAmount: -10_000,
        accountCurrencyCode: 840,
        amountUah: -415_000,
        fxRate: { uahPerUnit: 41.5, date: "2026-11-24" },
      },
    });
    const line = screen.getByTestId("finyk-tx-fx-rate");
    expect(line.textContent).toContain("$");
    expect(line.textContent).toContain("за курсом НБУ 41,50 ₴ на 24.11.2026");
  });

  it("не показує рядок курсу для гривневої операції", () => {
    renderSheet();
    expect(screen.queryByTestId("finyk-tx-fx-rate")).toBeNull();
  });

  it("shows immutable bank facts and all user-owned overlays in one dialog", () => {
    renderSheet();

    expect(
      screen.getByRole("dialog", { name: "Деталі операції" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Сільпо")).toBeInTheDocument();
    expect(screen.getByText("Чорна картка")).toBeInTheDocument();
    expect(
      screen.getByText(/Monobank · дані банку не змінюються/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("tablist", { name: "Тип запису" }),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("Нотатка до операції")).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: /Не враховувати у статистиці/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: /Приховати зі списку/ }),
    ).toBeInTheDocument();
  });

  it("wires category, note and visibility edits to transaction overlays", () => {
    const handlers = renderSheet();

    fireEvent.click(screen.getByRole("button", { name: "Продукти" }));
    fireEvent.click(screen.getByRole("button", { name: "Транспорт" }));
    expect(handlers.onCategoryChange).toHaveBeenCalledWith(
      "bank-1",
      "transport",
    );

    const note = screen.getByLabelText("Нотатка до операції");
    fireEvent.change(note, { target: { value: "Оплата за друга" } });
    fireEvent.blur(note);
    expect(handlers.onNoteChange).toHaveBeenCalledWith(
      "bank-1",
      "Оплата за друга",
    );

    fireEvent.click(
      screen.getByRole("switch", { name: /Не враховувати у статистиці/ }),
    );
    expect(handlers.onToggleExcludedFromStats).toHaveBeenCalledWith("bank-1");

    fireEvent.click(
      screen.getByRole("switch", { name: /Приховати зі списку/ }),
    );
    expect(handlers.onToggleHidden).toHaveBeenCalledWith("bank-1");
  });

  it("edits and saves a balanced category split inside the same dialog", () => {
    const handlers = renderSheet();

    fireEvent.click(screen.getByRole("button", { name: /Розділити/ }));
    // `getAllByLabelText`, а не роль `spinbutton`: поля сум перейшли на
    // `type="text"` + `inputMode="decimal"`, щоб приймати кому — під
    // `type="number"` «150,50» приходило порожнім рядком і частка ставала 0.
    const amounts = screen.getAllByLabelText("Сума частки");
    fireEvent.change(amounts[0]!, { target: { value: "150" } });
    fireEvent.change(amounts[1]!, { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));

    expect(handlers.onSplitChange).toHaveBeenCalledWith(
      "bank-1",
      expect.arrayContaining([
        expect.objectContaining({ amount: 150 }),
        expect.objectContaining({ amount: 100 }),
      ]),
    );
  });

  it("«Готово» зберігає зведений розподіл, а не викидає його", () => {
    const handlers = renderSheet();

    fireEvent.click(screen.getByRole("button", { name: /Розділити/ }));
    const amounts = screen.getAllByLabelText("Сума частки");
    fireEvent.change(amounts[0]!, { target: { value: "150" } });
    fireEvent.change(amounts[1]!, { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Готово" }));

    expect(handlers.onSplitChange).toHaveBeenCalledWith(
      "bank-1",
      expect.arrayContaining([
        expect.objectContaining({ amount: 150 }),
        expect.objectContaining({ amount: 100 }),
      ]),
    );
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
  });

  it("closes from the explicit footer action", () => {
    const handlers = renderSheet();
    fireEvent.click(screen.getByRole("button", { name: "Готово" }));
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
  });

  it("offers only income custom categories for an income transaction", () => {
    const handlers = renderSheet({
      transaction: INCOME_TRANSACTION,
      customCategories: [
        { id: "custom-rent", label: "Оренда", kind: "income" },
        { id: "custom-hobby", label: "Хобі" },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Зарплата" }));
    expect(screen.queryByRole("button", { name: "Хобі" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Оренда" }));
    expect(handlers.onCategoryChange).toHaveBeenCalledWith(
      INCOME_TRANSACTION.id,
      "custom-rent",
    );
  });

  describe("категорія «Борг» у надходженнях (PR-3)", () => {
    it("створює пасив без перенабору суми, привʼязаний роллю source", () => {
      const setManualDebts = vi.fn();
      renderSheet({
        transaction: INCOME_TRANSACTION,
        overrideCatId: "in_debt",
        setManualDebts,
      });

      fireEvent.click(
        screen.getByRole("button", { name: "Створити новий пасив" }),
      );
      fireEvent.change(screen.getByPlaceholderText("Назва пасиву"), {
        target: { value: "Позика в Олі" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Створити" }));

      expect(setManualDebts).toHaveBeenCalledTimes(1);
      const updater = setManualDebts.mock.calls[0]![0] as (
        debts: unknown[],
      ) => unknown[];
      const [created] = updater([]) as [
        {
          name: string;
          totalAmount: number;
          linkedTxIds: string[];
          txLinks: Record<string, { role: string; amount: number }>;
        },
      ];
      // amount.500_00 копійок → 500 ₴; жодного ручного перенабору суми.
      expect(created.name).toBe("Позика в Олі");
      expect(created.totalAmount).toBe(500);
      expect(created.linkedTxIds).toEqual([INCOME_TRANSACTION.id]);
      expect(created.txLinks[INCOME_TRANSACTION.id]).toEqual({
        role: "source",
        amount: 500,
      });
    });

    it("уже привʼязана операція показує пасив і не пропонує створити другий", () => {
      renderSheet({
        transaction: INCOME_TRANSACTION,
        overrideCatId: "in_debt",
        manualDebts: [
          {
            id: "debt-1",
            name: "Позика в Олі",
            amount: 500,
            totalAmount: 500,
            linkedTxIds: [INCOME_TRANSACTION.id],
            txLinks: {
              [INCOME_TRANSACTION.id]: { role: "source", amount: 500 },
            },
          },
        ],
      });

      expect(screen.getByText(/Позика в Олі/)).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Створити новий пасив" }),
      ).not.toBeInTheDocument();
    });
  });

  describe("категорія «Борг» у витраті (рішення власника 2026-09-11)", () => {
    it("привʼязує платіж роллю payment до наявного пасиву", () => {
      const setLinkedTxRole = vi.fn();
      renderSheet({
        overrideCatId: "debt",
        setLinkedTxRole,
        manualDebts: [
          {
            id: "debt-1",
            name: "Кредитка ПриватБанк",
            amount: 5000,
            totalAmount: 5000,
            linkedTxIds: [],
            txLinks: {},
          },
        ],
      });

      // Кнопка «Створити новий пасив» для платежу НЕ пропонується — борг,
      // що народжується вже сплаченим, нонсенс (§ докблок DebtTxLinkSection).
      expect(
        screen.queryByRole("button", { name: "Створити новий пасив" }),
      ).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Обрати пасив" }));
      fireEvent.click(
        screen.getByRole("button", { name: /Кредитка ПриватБанк/ }),
      );

      expect(setLinkedTxRole).toHaveBeenCalledWith(
        "debt-1",
        TRANSACTION.id,
        "debt",
        "payment",
        250,
      );
    });

    it("розділена операція привʼязує лише debt-частку спліту, не повну суму (CodeRabbit finding #1)", () => {
      const setLinkedTxRole = vi.fn();
      renderSheet({
        overrideCatId: "debt",
        setLinkedTxRole,
        // TRANSACTION.amount = -25000 (250 ₴) розбита на 100 ₴ «Борг» +
        // 150 ₴ інша категорія — лише 100 ₴ мають привʼязатись як платіж.
        txSplits: {
          [TRANSACTION.id]: [
            { categoryId: "debt", amount: 100 },
            { categoryId: "food", amount: 150 },
          ],
        },
        manualDebts: [
          {
            id: "debt-1",
            name: "Кредитка ПриватБанк",
            amount: 5000,
            totalAmount: 5000,
            linkedTxIds: [],
            txLinks: {},
          },
        ],
      });

      fireEvent.click(screen.getByRole("button", { name: "Обрати пасив" }));
      fireEvent.click(
        screen.getByRole("button", { name: /Кредитка ПриватБанк/ }),
      );

      expect(setLinkedTxRole).toHaveBeenCalledWith(
        "debt-1",
        TRANSACTION.id,
        "debt",
        "payment",
        100,
      );
    });

    it("розділена операція БЕЗ debt-частки не пропонує привʼязку взагалі", () => {
      // Категорія верхнього рівня лишається «Борг» (override/MCC не знають
      // про спліти), але людина розписала всю суму на інші категорії —
      // до боргу не пішло нічого. Привʼязка на 0 ₴ була б хибним числом,
      // тож секції немає зовсім.
      renderSheet({
        overrideCatId: "debt",
        txSplits: {
          [TRANSACTION.id]: [
            { categoryId: "food", amount: 150 },
            { categoryId: "transport", amount: 100 },
          ],
        },
        manualDebts: [
          {
            id: "debt-1",
            name: "Кредитка ПриватБанк",
            amount: 5000,
            totalAmount: 5000,
            linkedTxIds: [],
            txLinks: {},
          },
        ],
      });

      expect(
        screen.queryByRole("button", { name: "Обрати пасив" }),
      ).not.toBeInTheDocument();
    });

    it("без жодного наявного пасиву показує підказку замість мертвої кнопки", () => {
      renderSheet({ overrideCatId: "debt", manualDebts: [] });

      expect(
        screen.getByText("Спершу створи пасив в Активах."),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Обрати пасив" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Створити новий пасив" }),
      ).not.toBeInTheDocument();
    });

    it("уже привʼязаний платіж показує «Зараховано як сплату по»", () => {
      renderSheet({
        overrideCatId: "debt",
        manualDebts: [
          {
            id: "debt-1",
            name: "Кредитка ПриватБанк",
            amount: 5000,
            totalAmount: 5000,
            linkedTxIds: [TRANSACTION.id],
            txLinks: { [TRANSACTION.id]: { role: "payment", amount: 250 } },
          },
        ],
      });

      expect(
        screen.getByText(/Зараховано як сплату по «Кредитка ПриватБанк»/),
      ).toBeInTheDocument();
    });
  });

  describe("правила «Завжди так для цього магазину» (рішення власника 2026-10-01)", () => {
    const RULE: MerchantRule = {
      id: "mr_1",
      kind: "expense",
      merchantKey: "сільпо",
      categoryId: "transport",
      label: "Сільпо",
      createdAt: "2026-10-01T10:00:00.000Z",
      updatedAt: "2026-10-01T10:00:00.000Z",
    };

    it("після явної зміни категорії пропонує правило й передає операцію та категорію", () => {
      const onCreateMerchantRule = vi.fn();
      renderSheet({ overrideCatId: "transport", onCreateMerchantRule });

      fireEvent.click(
        screen.getByRole("button", { name: "Завжди так для «Сільпо»" }),
      );
      expect(onCreateMerchantRule).toHaveBeenCalledWith(
        expect.objectContaining({ id: "bank-1" }),
        "transport",
      );
    });

    it("поки категорія автоматична, нічого не пропонує", () => {
      renderSheet({ onCreateMerchantRule: vi.fn() });
      expect(
        screen.queryByRole("button", { name: /Завжди так для/ }),
      ).not.toBeInTheDocument();
    });

    it("категорію без override-а дає правило: вона обрана в пікері, а блок дозволяє його прибрати", () => {
      const onRemoveMerchantRule = vi.fn();
      renderSheet({
        merchantRules: new Map([["expense:сільпо", RULE]]),
        onRemoveMerchantRule,
      });

      // Пікер показує категорію правила («Транспорт»), а не серверний слаг.
      expect(
        screen.getByRole("button", { name: "Транспорт" }),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Прибрати правило" }));
      expect(onRemoveMerchantRule).toHaveBeenCalledWith(RULE);
    });

    it("явний override сильніший за правило: пікер показує override і пропонує оновити правило", () => {
      renderSheet({
        merchantRules: new Map([["expense:сільпо", RULE]]),
        overrideCatId: "food",
        onCreateMerchantRule: vi.fn(),
        onRemoveMerchantRule: vi.fn(),
      });
      expect(
        screen.getByRole("button", { name: "Продукти" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /Оновити правило для/ }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Прибрати правило" }),
      ).not.toBeInTheDocument();
    });

    it("не пропонує правило на «Внутрішній переказ»", () => {
      renderSheet({
        overrideCatId: "internal_transfer",
        onCreateMerchantRule: vi.fn(),
      });
      expect(
        screen.queryByRole("button", { name: /Завжди так для/ }),
      ).not.toBeInTheDocument();
    });

    it("для надходження правило береться з боку «income»", () => {
      renderSheet({
        transaction: INCOME_TRANSACTION,
        overrideCatId: "freelance",
        onCreateMerchantRule: vi.fn(),
      });
      expect(
        screen.getByRole("button", { name: "Завжди так для «Зарахування»" }),
      ).toBeInTheDocument();
    });
  });
});

describe("Внутрішній переказ у деталях", () => {
  const peer = {
    ...INCOME_TRANSACTION,
    amount: 24950,
    description: "На картку",
    accountId: "account-2",
    _accountId: "account-2",
    categoryId: "other",
    time: TRANSACTION.time + 86400,
  };
  const bank = {
    ...TRANSACTION,
    commissionRate: 50,
    description: "На мій рахунок",
  };
  const details = () => ({
    accounts: [{ id: "account-1" }, { id: "account-2" }],
    current: [bank],
    history: [peer],
    excluded: new Set<string>(),
    categories: {},
    splits: {},
    confirm: vi.fn(),
  });
  it("пояснює автоматичне виключення і зберігає попередній ручний вибір", () => {
    const { onToggleExcludedFromStats } = renderSheet({
      overrideCatId: "internal_transfer",
      excludedFromStats: true,
    });
    expect(
      screen.queryByRole("switch", { name: /Не враховувати у статистиці/ }),
    ).toBeNull();
    expect(screen.getByText(/автоматично не враховується/)).toBeInTheDocument();
    expect(screen.getByText(/ручне виключення/)).toBeInTheDocument();
    expect(onToggleExcludedFromStats).not.toHaveBeenCalled();
  });
  it("не змінює категорій до підтвердження, не розкриває сум", () => {
    const data = details();
    renderSheet({ transaction: bank, transferDetails: data, hideAmount: true });
    fireEvent.click(
      screen.getByRole("button", { name: "Переказ між моїми рахунками" }),
    );
    fireEvent.click(screen.getByRole("button", { name: /На картку/ }));
    expect(data.confirm).not.toHaveBeenCalled();
    expect(screen.getByText(/Комісія банку/).textContent).toContain("••••");
    expect(document.body.textContent).not.toContain("249,50");
    fireEvent.click(
      screen.getByRole("button", { name: "Підтвердити переказ" }),
    );
    expect(data.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        incoming: peer,
        outgoing: bank,
        amountMinor: 24950,
      }),
    );
  });
  it("показує суми обох операцій та комісію до копійки", () => {
    renderSheet({ transaction: bank, transferDetails: details() });
    fireEvent.click(
      screen.getByRole("button", { name: "Переказ між моїми рахунками" }),
    );
    fireEvent.click(screen.getByRole("button", { name: /На картку/ }));
    expect(document.body.textContent).toContain("249,50");
    expect(
      screen.getByText(/Комісія банку також не ввійде у витрати/).textContent,
    ).toContain("0,50");
  });
  it("працює в обох напрямках на межі місяців та усуває дубль виписки", () => {
    const data = details();
    const out = {
      ...bank,
      time: Date.parse("2026-12-31T23:59:00+02:00") / 1000,
    };
    const inc = { ...peer, time: out.time + 90, amount: 25000 };
    const d = { ...data, current: [out, inc], history: [inc] };
    for (const id of [out.id, inc.id]) {
      expect(availablePairs(id, d)).toEqual([
        {
          incoming: inc,
          outgoing: out,
          timeDeltaSeconds: 90,
          amountMinor: 25000,
        },
      ]);
    }
  });
  it("не пропонує прихованих операцій, не перезаписує правок та скасувань", () => {
    const d = details();
    for (const override of [
      { amount: 24999 },
      { accountId: "account-1" },
      { accountId: "new" },
      { amount: -24950 },
      { accountCurrencyCode: 840 },
      { time: peer.time + 86400 * 8 },
      { manual: true },
      { description: "Скасування. Покупка" },
    ]) {
      expect(
        availablePairs(bank.id, { ...d, history: [{ ...peer, ...override }] }),
      ).toEqual([]);
    }
    for (const id of [bank.id, peer.id]) {
      expect(
        availablePairs(bank.id, {
          ...d,
          excluded: buildFinykExcludedTxIds({ hiddenTxIds: [id] }),
        }),
      ).toEqual([]);
      expect(
        availablePairs(bank.id, { ...d, categories: { [id]: "food" } }),
      ).toEqual([]);
      expect(
        availablePairs(bank.id, {
          ...d,
          splits: { [id]: [{ categoryId: "food", amount: 1 }] },
        }),
      ).toEqual([]);
    }
  });
});
