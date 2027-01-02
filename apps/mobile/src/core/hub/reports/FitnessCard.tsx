/**
 * Lazy-loaded fizruk/workout report card for the mobile Hub-Reports
 * surface. Reads the SQLite cache and updates when workouts change.
 */

import { useMemo } from "react";
import { Text, View } from "react-native";

import { getCachedFizrukSqliteState } from "@/modules/fizruk/lib/sqliteReader";
import { useFizrukSqliteReadTick } from "@/modules/fizruk/lib/sqliteReadGate";
import { formatNumberUk } from "@sergeant/shared";

import {
  aggregateWorkouts,
  datesInRange,
  getPeriodRange,
  type Period,
} from "./hubReports.aggregation";
import { ReportBarChart, ReportDelta } from "./ReportChart";
import { ReportCardShell } from "./ReportCardShell";

export interface FitnessCardProps {
  period: Period;
  offset: number;
}

export default function FitnessCard({ period, offset }: FitnessCardProps) {
  useFizrukSqliteReadTick();
  const { workouts } = getCachedFizrukSqliteState();
  const { cur, prev, dates } = useMemo(() => {
    const curRange = getPeriodRange(period, offset);
    const prevRange = getPeriodRange(period, offset - 1);
    const curDates = datesInRange(curRange.start, curRange.end);
    const prevDates = datesInRange(prevRange.start, prevRange.end);
    return {
      cur: aggregateWorkouts(workouts, curDates),
      prev: aggregateWorkouts(workouts, prevDates),
      dates: curDates,
    };
  }, [period, offset, workouts]);

  const formattedCurrent = formatNumberUk(cur.count);
  const formattedPrev = formatNumberUk(prev.count);

  return (
    <ReportCardShell
      moduleKey="workouts"
      emoji="🏋️"
      title="Фізрук (тренування)"
      collapsedStat={
        <>
          <Text className="text-base font-bold text-text">
            {formattedCurrent} трен.
          </Text>
          <ReportDelta cur={cur.count} prev={prev.count} higherIsBetter />
        </>
      }
    >
      <View className="flex-row items-baseline gap-2">
        <Text className="text-2xl font-extrabold text-text">
          {formattedCurrent} трен.
        </Text>
        <ReportDelta cur={cur.count} prev={prev.count} higherIsBetter />
      </View>
      <Text className="text-xs text-muted">Минулий: {formattedPrev} трен.</Text>
      <ReportBarChart
        key={`${period}-${offset}`}
        data={cur.daily}
        dates={dates}
        colorClass="bg-chart-fizruk"
        unit=" трен."
      />
    </ReportCardShell>
  );
}
