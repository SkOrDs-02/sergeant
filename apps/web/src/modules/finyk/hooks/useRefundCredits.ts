/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Підтверджені повернення модуля Фінік (Журнал рішень 2026-11-29): кредити,
 * що зменшують витрати категорії у місяці повернення. Збирає їх з явних
 * `finyk_tx_cats` (маркер `refund:<категорія>`), явно виключених зі статистики
 * надходжень і прихованих; самі правила в `@sergeant/finyk-domain`.
 */
import { useMemo } from "react";
import {
  collectRefundCredits,
  type RefundCredit,
} from "@sergeant/finyk-domain/lib/refundCredits";

interface RefundCreditsSource {
  /** Усі операції, зокрема виключені: повернення виключене за побудовою. */
  transactions: readonly {
    id: string;
    amount: number;
    time?: number | undefined;
  }[];
  /** Явні override-и категорій (`finyk_tx_cats`), не ефективна мапа. */
  txCategories: Readonly<Record<string, string | undefined>>;
  excludedStatTxIds: readonly string[] | undefined;
  hiddenTxIds: readonly string[] | undefined;
}

export function useRefundCredits({
  transactions,
  txCategories,
  excludedStatTxIds,
  hiddenTxIds,
}: RefundCreditsSource): RefundCredit[] {
  return useMemo(
    () =>
      collectRefundCredits({
        transactions,
        txCategories,
        excludedStatTxIds,
        hiddenTxIds,
      }),
    [transactions, txCategories, excludedStatTxIds, hiddenTxIds],
  );
}
