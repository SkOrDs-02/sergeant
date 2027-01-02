// Status: Active. Regression for the Finyk report's transaction sources and totals.
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { Transaction } from "@sergeant/finyk-domain/domain";
import { encodeRefundCategory } from "@sergeant/finyk-domain/lib/refundCredits";
import { STORAGE_KEYS } from "@sergeant/shared";

import { safeRemoveLS, safeWriteLS } from "@/lib/storage";
import { notifyFinykMonoMirrorRefresh } from "@/modules/finyk/lib/monoMirrorGate";
import { getCachedFinykMonoMirrorState } from "@/modules/finyk/lib/monoMirrorReader";
import { notifyFinykSqliteCacheRefresh } from "@/modules/finyk/lib/sqliteReadGate";
import { getCachedFinykSqliteState } from "@/modules/finyk/lib/sqliteReader";
import ExpensesCard from "./ExpensesCard";

jest.mock("@/modules/finyk/lib/monoMirrorReader", () => ({
  getCachedFinykMonoMirrorState: jest.fn(),
}));
jest.mock("@/modules/finyk/lib/sqliteReader", () => ({
  getCachedFinykSqliteState: jest.fn(),
}));

const emptyMono = {
  transactions: [],
  accounts: [],
  refreshedAt: null,
};
const emptyFinyk = jest
  .requireActual<typeof import("@/modules/finyk/lib/sqliteReader")>(
    "@/modules/finyk/lib/sqliteReader",
  )
  .getCachedFinykSqliteState();

function bankTx(id: string, amount: number, at: string): Transaction {
  return {
    id,
    amount,
    date: at.slice(0, 10),
    time: Date.parse(at) / 1000,
    categoryId: "food",
    type: amount < 0 ? "expense" : "income",
    source: "mono",
    _source: "mono",
    mcc: 5411,
    description: id,
    accountId: "bank",
    _accountId: "bank",
    manual: false,
    _manual: false,
  };
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date("2026-06-15T09:00:00Z") });
  jest.mocked(getCachedFinykMonoMirrorState).mockReturnValue(emptyMono);
  jest.mocked(getCachedFinykSqliteState).mockReturnValue(emptyFinyk);
});

afterEach(() => {
  safeRemoveLS(STORAGE_KEYS.FINYK_TX_CACHE);
  safeRemoveLS(STORAGE_KEYS.FINYK_TX_CACHE_LAST_GOOD);
  safeRemoveLS("hub_reports_collapsed_v1:spending");
  jest.useRealTimers();
});

it("recalculates from the mirror and manual expenses, with splits, exclusions and refunds", () => {
  safeWriteLS(STORAGE_KEYS.FINYK_TX_CACHE, {
    txs: [bankTx("cached", -3_000, "2026-06-03T12:00:00Z")],
  });
  render(<ExpensesCard period="month" offset={0} />);
  expect(screen.getByText("30 ₴")).toBeTruthy();

  act(() => {
    jest.mocked(getCachedFinykMonoMirrorState).mockReturnValue({
      ...emptyMono,
      refreshedAt: "2026-06-15T09:00:00Z",
      transactions: [
        bankTx("split", -10_000, "2026-05-31T21:15:00Z"),
        bankTx("refund", 2_000, "2026-06-03T12:00:00Z"),
        bankTx("hidden", -90_000, "2026-06-03T12:00:00Z"),
        bankTx("excluded", -99_000, "2026-06-04T12:00:00Z"),
        bankTx("previous", -4_000, "2026-05-31T20:45:00Z"),
      ],
    });
    jest.mocked(getCachedFinykSqliteState).mockReturnValue({
      ...emptyFinyk,
      manualExpenses: [
        {
          id: "cash",
          date: "2026-06-02",
          description: "Ринок",
          amount: 100,
          category: "food",
        },
      ],
      hiddenTransactions: ["hidden"],
      excludedStatTxIds: ["refund", "excluded"],
      txCategories: { refund: encodeRefundCategory("food") },
      txSplits: {
        split: [
          { categoryId: "food", amount: 70 },
          { categoryId: "internal_transfer", amount: 30 },
        ],
      },
    });
    notifyFinykMonoMirrorRefresh();
    notifyFinykSqliteCacheRefresh();
  });

  expect(screen.getByText("150 ₴")).toBeTruthy();
  fireEvent.press(screen.getByRole("button"));
  expect(screen.getByText("Минулий: 40 ₴")).toBeTruthy();
});

it.each([
  [STORAGE_KEYS.FINYK_TX_CACHE, "legacy array"],
  [STORAGE_KEYS.FINYK_TX_CACHE_LAST_GOOD, "last good snapshot"],
])(
  "preserves bank history from %s (%s) before the mirror fills",
  (key, shape) => {
    const txs = [bankTx("older", -2_500, "2026-06-12T12:00:00Z")];
    safeWriteLS(key, shape === "legacy array" ? txs : { txs });
    render(<ExpensesCard period="month" offset={0} />);
    expect(screen.getByText("25 ₴")).toBeTruthy();
  },
);

it("shows zero when neither SQLite nor a synced snapshot contains expenses", () => {
  render(<ExpensesCard period="month" offset={0} />);
  expect(screen.getByText("0 ₴")).toBeTruthy();
});
