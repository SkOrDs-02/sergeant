import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  computeCashBalanceMinor,
  createCashOnHand,
  toggleCashCountAsExpense,
  withCashAdjustment,
  type CashBankTxLike,
} from "./cashOnHand";
import type { ManualExpenseEntry } from "./transactions";

const CREATED = Date.UTC(2026, 9, 25, 0, 30);
const DAY = 86_400_000;

const bankArb = fc.uniqueArray(
  fc.record({
    id: fc.string({ minLength: 1, maxLength: 4 }),
    // Одна сума на всі ноги, щоб скасування мали з ким паруватись.
    sign: fc.constantFrom(-1, 1),
    amount: fc.constantFrom(50_000, 100_000, 30_000),
    offsetDays: fc.integer({ min: -5, max: 10 }),
    mcc: fc.constantFrom(6011, 6010, 5411),
    description: fc.constantFrom(
      "Банкомат PrivatBank",
      "Скасування. Банкомат PrivatBank",
      "Сільпо",
    ),
  }),
  { selector: (t) => t.id, maxLength: 20 },
);

const manualArb = fc.array(
  fc.record({
    id: fc.string({ minLength: 1, maxLength: 4 }).map((s) => `m${s}`),
    amount: fc.integer({ min: 1, max: 500_000 }).map((k) => k / 100),
    offsetDays: fc.integer({ min: -5, max: 10 }),
    account: fc.constantFrom("cash", undefined),
    kind: fc.constantFrom("expense", "income"),
  }),
  { maxLength: 10 },
);

function toBank(
  rows: {
    id: string;
    sign: number;
    amount: number;
    offsetDays: number;
    mcc: number;
    description: string;
  }[],
): CashBankTxLike[] {
  return rows.map((r) => ({
    id: r.id,
    amount: r.sign * r.amount,
    time: Math.floor((CREATED + r.offsetDays * DAY + 3_600_000) / 1000),
    mcc: r.mcc,
    description:
      r.sign > 0 && r.description === "Банкомат PrivatBank"
        ? "Скасування. Банкомат PrivatBank"
        : r.description,
    accountId: "black",
  }));
}

function toManual(
  rows: {
    id: string;
    amount: number;
    offsetDays: number;
    account?: string | undefined;
    kind: string;
  }[],
): ManualExpenseEntry[] {
  return rows.map(
    (r) =>
      ({
        id: r.id,
        amount: r.amount,
        date: new Date(CREATED + r.offsetDays * DAY + 3_600_000).toISOString(),
        account: r.account,
        kind: r.kind,
      }) as ManualExpenseEntry,
  );
}

describe("computeCashBalanceMinor", () => {
  it("поправка «фактична сума» дає рівно фактичну суму, повторна нічого не додає", () => {
    fc.assert(
      fc.property(
        bankArb,
        manualArb,
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.integer({ min: -1_000_000, max: 10_000_000 }),
        (bankRows, manualRows, initial, actual) => {
          const cash = createCashOnHand(initial, CREATED);
          const input = {
            bankTxs: toBank(bankRows),
            manualExpenses: toManual(manualRows),
          };
          const before = computeCashBalanceMinor({ cash, ...input }) as number;
          expect(Number.isSafeInteger(before)).toBe(true);
          const adjusted = withCashAdjustment(
            cash,
            before,
            actual,
            CREATED + DAY,
            "a1",
          );
          expect(computeCashBalanceMinor({ cash: adjusted, ...input })).toBe(
            actual,
          );
          expect(
            withCashAdjustment(
              adjusted,
              actual,
              actual,
              CREATED + 2 * DAY,
              "a2",
            ),
          ).toBe(adjusted);
        },
      ),
    );
  });

  it("не залежить від порядку операцій банку і записів", () => {
    fc.assert(
      fc.property(bankArb, manualArb, (bankRows, manualRows) => {
        const cash = createCashOnHand(10_000, CREATED);
        const bank = toBank(bankRows);
        const manual = toManual(manualRows);
        const a = computeCashBalanceMinor({
          cash,
          bankTxs: bank,
          manualExpenses: manual,
        });
        const b = computeCashBalanceMinor({
          cash,
          bankTxs: [...bank].reverse(),
          manualExpenses: [...manual].reverse(),
        });
        expect(b).toBe(a);
      }),
    );
  });

  it("незалежний оракул: зняття після створення мінус готівкові витрати плюс доходи", () => {
    fc.assert(
      fc.property(bankArb, manualArb, (bankRows, manualRows) => {
        // Без скасувань: тоді кожне зняття банкомата з дня створення і далі
        // це переказ на готівку.
        const bank = toBank(bankRows.filter((r) => r.sign < 0));
        const manual = toManual(manualRows);
        const cash = createCashOnHand(0, CREATED);
        let expected = 0;
        for (const t of bank) {
          if (
            (t.mcc === 6010 || t.mcc === 6011) &&
            (t.time as number) * 1000 >= CREATED
          ) {
            expected -= t.amount;
          }
        }
        for (const m of manual) {
          if (m.account !== "cash" || Date.parse(m.date as string) < CREATED)
            continue;
          const minor = Math.round(Number(m.amount) * 100);
          expected +=
            (m as { kind?: string }).kind === "income" ? minor : -minor;
        }
        expect(
          computeCashBalanceMinor({
            cash,
            bankTxs: bank,
            manualExpenses: manual,
          }),
        ).toBe(expected);
      }),
    );
  });

  it("«Рахувати як витрату» двічі повертає початковий баланс", () => {
    fc.assert(
      fc.property(bankArb, fc.nat(), (bankRows, pick) => {
        const bank = toBank(bankRows);
        const cash = createCashOnHand(0, CREATED);
        const id = bank[pick % Math.max(1, bank.length)]?.id ?? "none";
        const twice = toggleCashCountAsExpense(
          toggleCashCountAsExpense(cash, id),
          id,
        );
        expect(computeCashBalanceMinor({ cash: twice, bankTxs: bank })).toBe(
          computeCashBalanceMinor({ cash, bankTxs: bank }),
        );
      }),
    );
  });
});
