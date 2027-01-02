/**
 * Lazy-loaded nutrition/kcal report card for the mobile Hub-Reports
 * surface. Recalculates the kcal series from the SQLite meal log.
 */

import { useMemo } from "react";
import { Text, View } from "react-native";

import { useNutritionSqliteReadTick } from "@/modules/nutrition/lib/sqliteReadGate";
import { getCachedNutritionSqliteState } from "@/modules/nutrition/lib/sqliteReader";
import { formatNumberUk } from "@sergeant/shared";

import {
  aggregateKcal,
  datesInRange,
  getPeriodRange,
  type Period,
} from "./hubReports.aggregation";
import { ReportBarChart, ReportDelta } from "./ReportChart";
import { ReportCardShell } from "./ReportCardShell";

export interface NutritionCardProps {
  period: Period;
  offset: number;
}

export default function NutritionCard({ period, offset }: NutritionCardProps) {
  useNutritionSqliteReadTick();
  const { log } = getCachedNutritionSqliteState();
  const { cur, prev, dates } = useMemo(() => {
    const curRange = getPeriodRange(period, offset);
    const prevRange = getPeriodRange(period, offset - 1);
    const curDates = datesInRange(curRange.start, curRange.end);
    const prevDates = datesInRange(prevRange.start, prevRange.end);
    return {
      cur: aggregateKcal(log, curDates),
      prev: aggregateKcal(log, prevDates),
      dates: curDates,
    };
  }, [period, offset, log]);

  const formattedAvg = formatNumberUk(cur.avg);
  const formattedPrevAvg = formatNumberUk(prev.avg);

  return (
    <ReportCardShell
      moduleKey="nutrition"
      emoji="🥗"
      title="Харчування (ккал)"
      collapsedStat={
        <>
          <Text className="text-base font-bold text-text">
            {formattedAvg} ккал
          </Text>
          <ReportDelta cur={cur.avg} prev={prev.avg} higherIsBetter />
        </>
      }
    >
      <View className="flex-row items-baseline gap-2">
        <Text className="text-2xl font-extrabold text-text">
          {formattedAvg} ккал
        </Text>
        <ReportDelta cur={cur.avg} prev={prev.avg} higherIsBetter />
      </View>
      <Text className="text-xs text-muted">
        Середнє/день · минулий: {formattedPrevAvg} ккал
      </Text>
      <ReportBarChart
        key={`${period}-${offset}`}
        data={cur.daily}
        dates={dates}
        colorClass="bg-chart-nutrition"
        unit=" ккал"
      />
    </ReportCardShell>
  );
}
