/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Два рядки під підсумком Аналізу (IW1): «Комісії банку за період» (лише коли
 * вони є) і попередження про обрізану історію банку (щоб неповний тренд не
 * видавався за повний). Комісії в регістрі аналітики, цілі гривні; режим
 * «Приховати суми» ховає число.
 */
import { useMemo } from "react";
import { formatMoney } from "@sergeant/shared";
import { calcBankCommissions } from "@sergeant/finyk-domain/lib/bankCommissions";
import { shiftDayKey } from "@sergeant/finyk-domain/domain/weekSlices";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { parseKyivDate } from "@shared/lib/time/kyivTime";
import { finykOpsMessages } from "@shared/i18n/uk.finykOps";
import {
  HIDDEN_AMOUNT_MASK,
  useBalanceHidden,
} from "../../lib/balanceVisibility";

const copy = finykOpsMessages.analytics;

export interface AnalyticsBankNotesProps {
  /** Операції вибраного періоду (після фільтрів рахунку й тегу). */
  transactions: readonly Transaction[];
  /** Київські дні `YYYY-MM-DD` початку й кінця періоду, включно. */
  fromKey: string;
  toKey: string;
  /** Історію банку обрізано на межі сторінок завантаження. */
  historyTruncated?: boolean | undefined;
  showBalance?: boolean;
}

export function AnalyticsBankNotes({
  transactions,
  fromKey,
  toKey,
  historyTruncated = false,
  showBalance = true,
}: AnalyticsBankNotesProps) {
  const hiddenByPref = useBalanceHidden();
  const masked = !showBalance || hiddenByPref;
  const commissions = useMemo(() => {
    const start = parseKyivDate(fromKey)?.getTime();
    const next = parseKyivDate(shiftDayKey(toKey, 1))?.getTime();
    if (start === undefined || next === undefined) return null;
    return calcBankCommissions(transactions, {
      startMs: start,
      endMs: next - 1,
    });
  }, [transactions, fromKey, toKey]);

  const hasCommissions = !!commissions && commissions.totalMinor > 0;
  if (!hasCommissions && !historyTruncated) return null;

  const amount = masked
    ? HIDDEN_AMOUNT_MASK
    : formatMoney(commissions?.totalUah ?? 0, {
        maxFractionDigits: (commissions?.totalUah ?? 0) < 1 ? 2 : 0,
      });
  return (
    <div className="space-y-1">
      {hasCommissions && (
        <p className="text-style-caption text-muted">
          {copy.bankCommissions.replace("{amount}", amount)}
        </p>
      )}
      {historyTruncated && (
        <p role="status" className="text-style-caption text-muted">
          {copy.historyTruncated}
        </p>
      )}
    </div>
  );
}
