/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Дані Огляду й Планування, що тримаються на рішеннях власника 2026-11-29:
 * підтверджені повернення (OD-29-4) і курси для валютних підписок (OD-29-5).
 * Один хук на обидві сторінки, щоб числа не розійшлись; окремий файл ще й
 * тому, що `useOverviewData` та `Budgets` біля стелі `max-lines`.
 */
import { useMemo } from "react";
import { withManualExpenses } from "@sergeant/finyk-domain/domain/transactions";
import { getKyivDayKey } from "@shared/lib/time/kyivTime";
import { useRefundCredits } from "./useRefundCredits";
import { latestFxRatesFromTransactions } from "../lib/fxRates";

type HistoryTx = Parameters<typeof withManualExpenses>[0];

/** Зріз сховища, потрібний хуку: Планування отримує вужчий `storage`, ніж Огляд. */
export interface RefundContextStorage {
  manualExpenses?: Parameters<typeof withManualExpenses>[1] | undefined;
  txCategories: Readonly<Record<string, string | undefined>>;
  excludedStatTxIds?: readonly string[] | undefined;
  hiddenTxIds?: readonly string[] | undefined;
}

export function useRefundContext(
  historyTx: HistoryTx,
  storage: RefundContextStorage,
  /** `YYYY-MM` київського місяця, до якого належать витрати Огляду. */
  kyivMonthPrefix: string,
) {
  const {
    manualExpenses,
    txCategories: explicitTxCategories,
    excludedStatTxIds,
    hiddenTxIds,
  } = storage;
  // Повний список: саме повернення виключене зі статистики, тож у списку
  // «лише статистичних» його вже немає.
  const withManual = useMemo(
    () => withManualExpenses(historyTx, manualExpenses),
    [historyTx, manualExpenses],
  );
  const refundCredits = useRefundCredits({
    transactions: withManual,
    txCategories: explicitTxCategories,
    excludedStatTxIds,
    hiddenTxIds,
  });
  const fxRates = useMemo(
    () => latestFxRatesFromTransactions(withManual),
    [withManual],
  );
  const monthCredits = useMemo(
    () =>
      refundCredits.filter(
        (c) => getKyivDayKey(c.timeMs).slice(0, 7) === kyivMonthPrefix,
      ),
    [refundCredits, kyivMonthPrefix],
  );
  return { refundCredits, monthCredits, fxRates };
}
