/**
 * Комісії банку за період (поле `commissionRate` Monobank).
 *
 * AI-CONTEXT: попри назву, `commissionRate` у Monobank API це не відсоток, а
 * РОЗМІР комісії в мінімальних одиницях валюти рахунку (копійки). Поле
 * приходить із сервера (`mono_transactions.commission_rate`) і доходить до
 * `normalizeTransaction`, який раніше його відкидав: зберігається як
 * `commissionRate` (копійки, ≥ 0).
 *
 * Операції не-гривневого рахунку без гривневого еквівалента пропускаються
 * (їхня комісія в центах, UAH-only без FX).
 */

import { CURRENCY } from "../constants.js";
import { isForeignAccountTx } from "./foreignAccountTx.js";
import { txTimeMs } from "./transactions.js";

export interface CommissionTxLike {
  id?: string | undefined;
  time?: number | undefined;
  /** Комісія, копійки валюти рахунку (Monobank `commissionRate`). */
  commissionRate?: unknown;
  amount?: number | undefined;
  operationAmount?: number | undefined;
  currencyCode?: number | undefined;
  accountCurrencyCode?: unknown;
  amountUah?: unknown;
}

const UAH = CURRENCY.UAH as number;

/** Період у мс, обидві межі включно (як `getLimitPeriodRange`). */
export interface CommissionPeriod {
  startMs: number;
  endMs: number;
}

export interface BankCommissionsSummary {
  /** Сума комісій, копійки. */
  totalMinor: number;
  /** Сума комісій, гривні. */
  totalUah: number;
  /** Скільки операцій із ненульовою комісією. */
  count: number;
  /**
   * Скільки комісій не-гривневих рахунків пропущено, бо їх не можна надійно
   * перевести в гривню (немає курсу `amountUah / amount`). Комісія в центах
   * не додається до гривневого підсумку як копійки.
   */
  skippedForeign: number;
}

/** Комісія однієї операції, копійки; `0`, коли її немає чи вона некоректна. */
export function commissionOfTx(
  tx: CommissionTxLike | null | undefined,
): number {
  const n = Number(tx?.commissionRate);
  return tx && tx.commissionRate != null && Number.isFinite(n) && n > 0
    ? Math.round(n)
    : 0;
}

export function calcBankCommissions(
  transactions:
    readonly (CommissionTxLike | null | undefined)[] | null | undefined,
  period: CommissionPeriod,
): BankCommissionsSummary {
  let totalMinor = 0;
  let count = 0;
  let skippedForeign = 0;
  for (const tx of transactions ?? []) {
    if (!tx) continue;
    const rawFee = commissionOfTx(tx);
    if (rawFee === 0) continue;
    if (isForeignAccountTx(tx)) continue;
    const ms = txTimeMs(tx.time);
    if (!Number.isFinite(ms) || ms < period.startMs || ms > period.endMs) {
      continue;
    }
    let fee = rawFee;
    // Рахунок не в гривні, але є гривневий еквівалент: комісія лежить у
    // мінорних одиницях валюти рахунку, тож без переводу 100 центів стали б
    // 1,00 ₴. Курс той самий, що в операції: |amountUah / amount|.
    const acc = tx.accountCurrencyCode;
    if (typeof acc === "number" && Number.isInteger(acc) && acc !== UAH) {
      const uah = tx.amountUah;
      const amt = tx.amount;
      const rate =
        typeof uah === "number" &&
        typeof amt === "number" &&
        Number.isFinite(uah) &&
        Number.isFinite(amt) &&
        amt !== 0 &&
        Math.abs(uah) !== Math.abs(amt)
          ? Math.abs(uah / amt)
          : null;
      if (rate === null) {
        skippedForeign += 1;
        continue;
      }
      fee = Math.round(rawFee * rate);
    }
    totalMinor += fee;
    count += 1;
  }
  return { totalMinor, totalUah: totalMinor / 100, count, skippedForeign };
}
