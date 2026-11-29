import { describe, expect, it } from "vitest";

import { buildFinykExcludedTxIds } from "../lib/metrics.js";
import {
  computeCashBalanceMinor,
  createCashOnHand,
  findCashDepositTxIds,
  findCashFlowExcludedTxIds,
  findPartialCashReversals,
  sanitizeCashOnHand,
  setCashFlowOption,
  toggleCashCountAsExpense,
  toggleCashIgnoreDeposit,
  type CashBankTxLike,
} from "./cashOnHand.js";

const CREATED = Date.UTC(2026, 9, 10, 9, 0, 0);
const sec = (ms: number) => Math.floor(ms / 1000);
const H = 3_600_000;

type BankTx = CashBankTxLike & {
  time: number;
  mcc: number;
  description: string;
};

const bank = (
  id: string,
  amount: number,
  ms: number,
  description: string,
  extra: Partial<CashBankTxLike> = {},
): BankTx =>
  ({ id, amount, time: sec(ms), mcc: 6011, description, ...extra }) as BankTx;

const ON = { countDeposits: true, countPartialReversals: true };

describe("внесення готівки на картку", () => {
  const cash = createCashOnHand(100_000, CREATED);
  const deposit = bank("d1", 30_000, CREATED + H, "Поповнення через термінал");

  it("за замовчуванням баланс не змінюється", () => {
    expect(computeCashBalanceMinor({ cash, bankTxs: [deposit] })).toBe(100_000);
    expect(
      computeCashBalanceMinor({
        cash,
        bankTxs: [deposit],
        options: { countDeposits: false },
      }),
    ).toBe(100_000);
  });

  it("з опцією зменшує готівку", () => {
    expect(
      computeCashBalanceMinor({ cash, bankTxs: [deposit], options: ON }),
    ).toBe(70_000);
    expect([...findCashDepositTxIds([deposit], cash)]).toEqual(["d1"]);
  });

  it("forward-only: внесення до створення рахунку не рахується", () => {
    const old = bank("d0", 30_000, CREATED - H, "Поповнення");
    expect(computeCashBalanceMinor({ cash, bankTxs: [old], options: ON })).toBe(
      100_000,
    );
  });

  it("не внесення: інший MCC, ручна операція, скасування знятого, валютний рахунок", () => {
    const txs = [
      bank("a", 10_000, CREATED + H, "Кешбек", { mcc: 5411 }),
      bank("b", 10_000, CREATED + H, "Поповнення", { manual: true }),
      bank("c", 10_000, CREATED + H, "Скасування. Банкомат Приват"),
      bank("e", 999, CREATED + H, "Deposit", {
        operationAmount: 41_500,
        currencyCode: 980,
      }),
    ];
    expect(findCashDepositTxIds(txs, cash).size).toBe(0);
  });

  it("точна пара «зняття ↔ скасування» не є внеском і не рухає готівку", () => {
    const txs = [
      bank("w", -50_000, CREATED + H, "Банкомат Приват"),
      bank("c", 50_000, CREATED + H + 600_000, "Скасування. Банкомат Приват"),
    ];
    expect(computeCashBalanceMinor({ cash, bankTxs: txs, options: ON })).toBe(
      100_000,
    );
  });

  it("перебивання користувачем: ignoredDepositTxIds, перемикач і sanitize", () => {
    const ignored = toggleCashIgnoreDeposit(cash, "d1");
    expect(ignored.ignoredDepositTxIds).toEqual(["d1"]);
    expect(
      computeCashBalanceMinor({
        cash: ignored,
        bankTxs: [deposit],
        options: ON,
      }),
    ).toBe(100_000);
    expect(
      sanitizeCashOnHand(JSON.parse(JSON.stringify(ignored)))
        ?.ignoredDepositTxIds,
    ).toEqual(["d1"]);
    expect(
      "ignoredDepositTxIds" in toggleCashIgnoreDeposit(ignored, "d1"),
    ).toBe(false);
    expect("ignoredDepositTxIds" in (sanitizeCashOnHand(cash) ?? {})).toBe(
      false,
    );
  });
});

describe("часткова видача банкомата", () => {
  const cash = createCashOnHand(100_000, CREATED);
  const withdrawal = bank("w", -200_000, CREATED + H, "Банкомат Приват", {
    accountId: "acc1",
  });
  const reversal = bank(
    "r",
    150_000,
    CREATED + H + 600_000,
    "Скасування. Банкомат Приват",
    {
      accountId: "acc1",
    },
  );

  it("без опції баланс як раніше (зняття повністю)", () => {
    expect(
      computeCashBalanceMinor({ cash, bankTxs: [withdrawal, reversal] }),
    ).toBe(300_000);
  });

  it("з опцією лишається різниця: +2000 -1500 = +500", () => {
    expect(findPartialCashReversals([withdrawal, reversal], cash)).toEqual([
      { withdrawalTxId: "w", reversalTxId: "r", returnedMinor: 150_000 },
    ]);
    expect(
      computeCashBalanceMinor({
        cash,
        bankTxs: [withdrawal, reversal],
        options: ON,
      }),
    ).toBe(150_000);
  });

  it("неоднозначна пара, інший рахунок, пізніше за 24 год, сума не менша: пари немає", () => {
    const second = bank(
      "w2",
      -200_000,
      CREATED + H + 300_000,
      "Банкомат Приват",
      {
        accountId: "acc1",
      },
    );
    expect(
      findPartialCashReversals([withdrawal, second, reversal], cash),
    ).toEqual([]);
    expect(
      findPartialCashReversals(
        [withdrawal, { ...reversal, accountId: "acc2" }],
        cash,
      ),
    ).toEqual([]);
    expect(
      findPartialCashReversals(
        [withdrawal, { ...reversal, time: sec(CREATED + 26 * H) }],
        cash,
      ),
    ).toEqual([]);
    expect(
      findPartialCashReversals(
        [withdrawal, { ...reversal, amount: 250_000 }],
        cash,
      ),
    ).toEqual([]);
    expect(
      findPartialCashReversals(
        [withdrawal, { ...reversal, description: "Скасування. Інший магазин" }],
        cash,
      ),
    ).toEqual([]);
  });

  it("зняття, перебите на витрату, пари не утворює", () => {
    const overridden = toggleCashCountAsExpense(cash, "w");
    expect(
      findPartialCashReversals([withdrawal, reversal], overridden),
    ).toEqual([]);
    expect(
      computeCashBalanceMinor({
        cash: overridden,
        bankTxs: [withdrawal, reversal],
        options: ON,
      }),
    ).toBe(100_000);
  });
});

describe("виключення зі статистики", () => {
  const cash = createCashOnHand(0, CREATED);
  const txs = [
    bank("w", -200_000, CREATED + H, "Банкомат Приват"),
    bank("r", 150_000, CREATED + H + 600_000, "Скасування. Банкомат Приват"),
    bank("d", 30_000, CREATED + 2 * H, "Поповнення"),
  ];

  it("лише за ввімкненими опціями", () => {
    expect(findCashFlowExcludedTxIds(txs, cash).size).toBe(0);
    expect([...findCashFlowExcludedTxIds(txs, cash, ON)].sort()).toEqual([
      "d",
      "r",
    ]);
    expect(
      buildFinykExcludedTxIds({ transactions: txs, cashOnHand: cash }).has("d"),
    ).toBe(false);
    const excluded = buildFinykExcludedTxIds({
      transactions: txs,
      cashOnHand: cash,
      cashFlowOptions: ON,
    });
    expect(excluded.has("d") && excluded.has("r") && excluded.has("w")).toBe(
      true,
    );
  });
});

describe("flowOptions у стані готівки", () => {
  const base = createCashOnHand(10_000, 1000);

  it("sanitize зберігає лише true; порожнє = поля немає", () => {
    const raw = {
      ...base,
      flowOptions: { countDeposits: true, countPartialReversals: false },
    };
    expect(sanitizeCashOnHand(raw)?.flowOptions).toEqual({
      countDeposits: true,
    });
    const none = sanitizeCashOnHand({
      ...base,
      flowOptions: { countDeposits: false },
    });
    expect(none).not.toBeNull();
    expect(none && "flowOptions" in none).toBe(false);
  });

  it("setCashFlowOption не чіпає решту стану і знімає false", () => {
    const withAdj = {
      ...base,
      preferForManual: true,
      countAsExpenseTxIds: ["w1"],
    };
    const on = setCashFlowOption(withAdj, "countDeposits", true);
    expect(on).toEqual({ ...withAdj, flowOptions: { countDeposits: true } });
    const off = setCashFlowOption(on, "countDeposits", false);
    expect(off).toEqual(withAdj);
    expect("flowOptions" in off).toBe(false);
  });
});

describe("excluded-набір бере опції зі стану готівки", () => {
  const cash = createCashOnHand(100_000, CREATED);
  const deposit = bank("d1", 30_000, CREATED + H, "Поповнення через термінал");

  it("без flowOptions набір той самий, що й без опцій", () => {
    const a = buildFinykExcludedTxIds({
      transactions: [deposit],
      cashOnHand: cash,
    });
    const b = buildFinykExcludedTxIds({
      transactions: [deposit],
      cashOnHand: cash,
      cashFlowOptions: {},
    });
    expect([...a]).toEqual([...b]);
    expect(a.has("d1")).toBe(false);
  });

  it("з увімкненим countDeposits внесення виходить зі статистики", () => {
    const on = setCashFlowOption(cash, "countDeposits", true);
    const set = buildFinykExcludedTxIds({
      transactions: [deposit],
      cashOnHand: on,
    });
    expect(set.has("d1")).toBe(true);
    expect(
      computeCashBalanceMinor({
        cash: on,
        bankTxs: [deposit],
        options: on.flowOptions,
      }),
    ).toBe(70_000);
  });
});
