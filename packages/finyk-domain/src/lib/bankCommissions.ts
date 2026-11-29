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
  for (const tx of transactions ?? []) {
    if (!tx) continue;
    const fee = commissionOfTx(tx);
    if (fee === 0) continue;
    if (isForeignAccountTx(tx)) continue;
    const ms = txTimeMs(tx.time);
    if (!Number.isFinite(ms) || ms < period.startMs || ms > period.endMs) {
      continue;
    }
    totalMinor += fee;
    count += 1;
  }
  return { totalMinor, totalUah: totalMinor / 100, count };
}
