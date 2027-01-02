/**
 * Lazy-loaded finyk/expense report card for the mobile Hub-Reports
 * surface. Combines manual and bank transactions under Finyk's shared
 * spending rules and groups them by Kyiv day.
 */

import { useMemo } from "react";
import { Text, View } from "react-native";

import { useFinykMonoMirrorTick } from "@/modules/finyk/lib/monoMirrorGate";
import { getCachedFinykMonoMirrorState } from "@/modules/finyk/lib/monoMirrorReader";
import { useFinykSqliteReadTick } from "@/modules/finyk/lib/sqliteReadGate";
import { getCachedFinykSqliteState } from "@/modules/finyk/lib/sqliteReader";
import { useFinykBankTransactionCache } from "@/modules/finyk/lib/transactionsStore";
import { assetTransferTxIds } from "@sergeant/finyk-domain/domain/assets";
import { buildFinykSpendingUniverse } from "@sergeant/finyk-domain/lib/metrics";
import { collectRefundCredits } from "@sergeant/finyk-domain/lib/refundCredits";
import { formatNumberUk, toKyivISODate } from "@sergeant/shared";

import {
  aggregateSpending,
  datesInRange,
  getPeriodRange,
  type Period,
  type SpendingInputs,
} from "./hubReports.aggregation";
import { ReportBarChart, ReportDelta } from "./ReportChart";
import { ReportCardShell } from "./ReportCardShell";

export interface ExpensesCardProps {
  period: Period;
  offset: number;
}

export default function ExpensesCard({ period, offset }: ExpensesCardProps) {
  useFinykSqliteReadTick();
  useFinykMonoMirrorTick();
  const finyk = getCachedFinykSqliteState();
  const mono = getCachedFinykMonoMirrorState();
  const snapshot = useFinykBankTransactionCache();
  const kyivDay = toKyivISODate();
  const { cur, prev, dates } = useMemo(() => {
    const bankTxs = mono.transactions.length > 0 ? mono.transactions : snapshot;
    const { transactions, excludedTxIds } = buildFinykSpendingUniverse({
      bankTxs: bankTxs ?? null,
      manualExpenses: finyk.manualExpenses,
      hiddenTxIds: finyk.hiddenTransactions,
      excludedStatTxIds: finyk.excludedStatTxIds,
      txCategories: finyk.txCategories,
      receivables: finyk.receivables,
      assetTransferTxIds: assetTransferTxIds(finyk.manualAssets),
    });
    const inputs: SpendingInputs = {
      txList: transactions,
      excludedTxIds,
      txCategories: finyk.txCategories,
      txSplits: finyk.txSplits,
      customCategories: finyk.customCategories,
      refundCredits: collectRefundCredits({
        transactions,
        txCategories: finyk.txCategories,
        hiddenTxIds: finyk.hiddenTransactions,
        excludedStatTxIds: finyk.excludedStatTxIds,
      }),
    };
    const periodDate = new Date(`${kyivDay}T00:00:00`);
    const curRange = getPeriodRange(period, offset, periodDate);
    const prevRange = getPeriodRange(period, offset - 1, periodDate);
    const curDates = datesInRange(curRange.start, curRange.end);
    const prevDates = datesInRange(prevRange.start, prevRange.end);
    return {
      cur: aggregateSpending(inputs, curDates),
      prev: aggregateSpending(inputs, prevDates),
      dates: curDates,
    };
  }, [finyk, kyivDay, mono, offset, period, snapshot]);

  const formattedCurrent = formatNumberUk(cur.total);
  const formattedPrev = formatNumberUk(prev.total);

  return (
    <ReportCardShell
      moduleKey="spending"
      emoji="💳"
      title="Фінік (витрати)"
      collapsedStat={
        <>
          <Text className="text-base font-bold text-text">
            {formattedCurrent} ₴
          </Text>
          <ReportDelta
            cur={cur.total}
            prev={prev.total}
            higherIsBetter={false}
          />
        </>
      }
    >
      <View className="flex-row items-baseline gap-2">
        <Text className="text-2xl font-extrabold text-text">
          {formattedCurrent} ₴
        </Text>
        <ReportDelta cur={cur.total} prev={prev.total} higherIsBetter={false} />
      </View>
      <Text className="text-xs text-muted">Минулий: {formattedPrev} ₴</Text>
      <ReportBarChart
        key={`${period}-${offset}`}
        data={cur.daily}
        dates={dates}
        colorClass="bg-chart-finyk"
        unit=" ₴"
        todayKey={kyivDay}
      />
    </ReportCardShell>
  );
}
