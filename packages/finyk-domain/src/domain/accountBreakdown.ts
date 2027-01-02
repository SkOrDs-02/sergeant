/**
 * Розріз витрат за рахунком (Р4 спеки `finyk-analytics-v3.md`): кожен
 * банківський рахунок окремо, «Готівка на руках» і «Без рахунку».
 *
 * Рахується тим самим правилом, що підсумок місяця (`getMonthlySummary`):
 * той самий excluded-set, сума зі сплітами й обмеження повернення категорією,
 * тож сума рядків дорівнює витратам періоду до копійки, а переказ на
 * готівку в жоден рядок не потрапляє.
 */

import type { RefundCredit } from "../lib/refundNet.js";
import { netSpendWithRefunds } from "../lib/refundNetSpend.js";
import {
  getTxStatAmount,
  type SpendingTxLike,
  type TxCategoriesLike,
  type TxSplitsLike,
} from "../lib/transactions.js";

/** Ключ рядка для операцій без рахунку (ручні записи «Без рахунку»). */
export const NO_ACCOUNT_KEY = "_none";

export interface AccountTxLike extends SpendingTxLike {
  accountId?: string | null | undefined;
  _accountId?: string | null | undefined;
}

export interface AccountSpendRow {
  accountKey: string;
  spentMinor: number;
}

export function accountKeyOf(tx: AccountTxLike): string {
  return tx.accountId ?? tx._accountId ?? NO_ACCOUNT_KEY;
}

interface AccountSpendOptions {
  excludedTxIds?: ReadonlySet<string> | Iterable<string> | null | undefined;
  txSplits?: TxSplitsLike | undefined;
  txCategories?: TxCategoriesLike | undefined;
  customCategories?: readonly unknown[] | undefined;
  refundCredits?: readonly RefundCredit[] | undefined;
}

function applyAccountRefunds(
  transactions: readonly AccountTxLike[],
  excludedTxIds: ReadonlySet<string>,
  opts: AccountSpendOptions,
  byKey: Map<string, number>,
): void {
  const accountByTx = new Map<string, string>();
  const expensesByAccount = new Map<string, AccountTxLike[]>();
  for (const tx of transactions) {
    if (!tx) continue;
    const key = accountKeyOf(tx);
    accountByTx.set(tx.id, key);
    if (!(tx.amount < 0) || excludedTxIds.has(tx.id)) continue;
    const expenses = expensesByAccount.get(key);
    if (expenses) expenses.push(tx);
    else expensesByAccount.set(key, [tx]);
  }

  const spendByAccount = new Map<string, Record<string, number>>();
  for (const [key, expenses] of expensesByAccount) {
    const { netByCategory } = netSpendWithRefunds({
      transactions: expenses,
      txSplits: opts.txSplits,
      txCategories: opts.txCategories,
      customCategories: opts.customCategories,
    });
    spendByAccount.set(key, netByCategory);
  }

  const order = [...byKey.keys()].sort();
  const credits = [...(opts.refundCredits ?? [])].sort(
    (a, b) => a.timeMs - b.timeMs || a.txId.localeCompare(b.txId),
  );
  for (const credit of credits) {
    const preferred = accountByTx.get(credit.txId);
    const accounts =
      preferred === undefined
        ? order
        : [preferred, ...order.filter((key) => key !== preferred)];
    let remaining = credit.amountMinor;
    for (const key of accounts) {
      const buckets = spendByAccount.get(key);
      const spent = byKey.get(key) ?? 0;
      if (!buckets || spent <= 0) continue;
      const available = Math.round((buckets[credit.categoryId] ?? 0) * 100);
      const applied = Math.min(remaining, available, spent);
      if (!(applied > 0)) continue;
      buckets[credit.categoryId] = (available - applied) / 100;
      byKey.set(key, spent - applied);
      remaining -= applied;
      if (remaining === 0) break;
    }
  }
}

export function aggregateSpendingByAccount(
  transactions: readonly AccountTxLike[] | null | undefined,
  opts: AccountSpendOptions = {},
): AccountSpendRow[] {
  const excluded =
    opts.excludedTxIds instanceof Set
      ? opts.excludedTxIds
      : new Set(opts.excludedTxIds ?? []);
  const byKey = new Map<string, number>();
  for (const tx of transactions ?? []) {
    if (!tx || !(tx.amount < 0) || excluded.has(tx.id)) continue;
    const minor = Math.round(getTxStatAmount(tx, opts.txSplits) * 100);
    if (!Number.isFinite(minor) || minor <= 0) continue;
    const key = accountKeyOf(tx);
    byKey.set(key, (byKey.get(key) ?? 0) + minor);
  }
  if (opts.refundCredits?.length) {
    applyAccountRefunds(transactions ?? [], excluded, opts, byKey);
  }
  return [...byKey.entries()]
    .filter(([, spentMinor]) => spentMinor > 0)
    .map(([accountKey, spentMinor]) => ({ accountKey, spentMinor }))
    .sort((a, b) => b.spentMinor - a.spentMinor);
}

/** Фільтр Аналітики за рахунком; `null` означає «усі рахунки». */
export function filterByAccountKey<T extends AccountTxLike>(
  transactions: readonly T[],
  accountKey: string | null,
): readonly T[] {
  if (accountKey === null) return transactions;
  return transactions.filter((tx) => accountKeyOf(tx) === accountKey);
}
