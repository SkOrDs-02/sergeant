/**
 * Lazy-loaded routine/habits report card for the mobile Hub-Reports
 * surface. Reads habits, completions and skips from the SQLite cache and
 * compares equal elapsed periods using Routine's scheduled denominator.
 */

import { useMemo } from "react";
import { Text, View } from "react-native";

import {
  getCachedSqliteCompletions,
  getCachedSqliteRoutineState,
} from "@/modules/routine/lib/sqliteReader";
import { useRoutineSqliteReadTick } from "@/modules/routine/lib/sqliteReadGate";

import {
  aggregateHabits,
  datesInRange,
  getPeriodRange,
  localDateKey,
  type Period,
} from "./hubReports.aggregation";
import { ReportBarChart, ReportDelta } from "./ReportChart";
import { ReportCardShell } from "./ReportCardShell";

export interface RoutineCardProps {
  period: Period;
  offset: number;
}

export default function RoutineCard({ period, offset }: RoutineCardProps) {
  useRoutineSqliteReadTick();
  const { habits, skips } = getCachedSqliteRoutineState();
  const { completions } = getCachedSqliteCompletions();
  const todayKey = localDateKey();

  const { cur, prev, dates } = useMemo(() => {
    const now = new Date(`${todayKey}T00:00:00`);
    const curRange = getPeriodRange(period, offset, now);
    const prevRange = getPeriodRange(period, offset - 1, now);
    const dates = datesInRange(curRange.start, curRange.end);
    const curDates = dates.filter((day) => day <= todayKey);
    const partial = curDates.length < dates.length;
    const previous = datesInRange(prevRange.start, prevRange.end);
    const prevDates = partial ? previous.slice(0, curDates.length) : previous;
    const state = { habits, skips, completions };
    return {
      cur: aggregateHabits(state, curDates, { pausedFrom: todayKey }),
      prev: aggregateHabits(state, prevDates, {
        pausedFrom: todayKey,
        todayKey: partial ? prevDates.at(-1) : todayKey,
      }),
      dates,
    };
  }, [habits, completions, skips, period, offset, todayKey]);

  const empty =
    Object.keys(cur.daily).length === 0 && Object.keys(prev.daily).length === 0;
  const current = cur.scheduled > 0 ? `${cur.pct}%` : "—";
  const previous = prev.scheduled > 0 ? `${prev.pct}%` : "—";
  const chart = Object.fromEntries(
    Object.entries(cur.daily).filter(
      ([day]) => (cur.dailyScheduled[day] ?? 0) > 0,
    ),
  );
  const delta =
    cur.scheduled > 0 && prev.scheduled > 0 ? (
      <ReportDelta cur={cur.pct} prev={prev.pct} percentPoints />
    ) : null;

  return (
    <ReportCardShell
      moduleKey="habits"
      emoji="✅"
      title="Рутина (звички)"
      collapsedStat={
        <>
          <Text className="text-base font-bold text-text">
            {empty ? "Немає записів" : current}
          </Text>
          {delta}
        </>
      }
    >
      <View className="flex-row items-baseline gap-2">
        <Text className="text-2xl font-extrabold text-text">{current}</Text>
        {delta}
      </View>
      <Text className="text-xs text-muted">Минулий: {previous}</Text>
      <ReportBarChart
        key={`${period}-${offset}`}
        data={chart}
        dates={dates}
        colorClass="bg-chart-routine"
        maxValue={100}
        unit="%"
        showRecordedZeros
      />
    </ReportCardShell>
  );
}
