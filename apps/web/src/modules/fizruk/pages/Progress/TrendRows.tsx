/**
 * Last validated: 2026-12-22
 * Status: Active
 *
 * Нижні рядки «Прогресу»: вага зі спарклайном, жир, самопочуття, тижневий
 * обʼєм і вхід у заміри. Повний графік відкривається тапом по рядку.
 */
import { useState, type ReactNode } from "react";
import { buildLinePath, chartStatusSeries } from "@shared/charts";
import { DisclosureRow } from "@shared/components/ui/DisclosureRow";
import { NavRow } from "@shared/components/ui/NavRow";
import { messages } from "@shared/i18n/uk";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import { formatDayMonth } from "@shared/lib/time/formatDate";
import { useGoalWeightKg } from "../../../../core/profile/useGoalWeight";
import { MiniLineChart } from "../../components/MiniLineChart";
import { WeeklyVolumeChart } from "../../components/WeeklyVolumeChart";
import {
  WellbeingChart,
  type WellbeingPoint,
} from "../../components/WellbeingChart";
import { fmt, fmtLoose } from "../../lib/numberFmt";

const t = fizrukPagesMessages.progress;

export interface TrendPoint {
  value: number | null;
  label: string;
  /** ISO-мітка запису, від якої рахується різниця. */
  at: string;
}

type Measured = TrendPoint & { value: number };

function changeSince(points: readonly Measured[], unit: string) {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last || points.length < 2) return undefined;
  const since = formatDayMonth(new Date(first.at));
  const diff = Math.round((last.value - first.value) * 10) / 10;
  if (diff === 0) return `${t.noChange} ${since}`;
  return `${diff > 0 ? "+" : ""}${fmt(diff, 1)}${unit} ${t.since} ${since}`;
}

const SPARK_W = 120;
const SPARK_H = 32;

function Sparkline({ points }: { points: readonly Measured[] }) {
  const values = points.map((p) => p.value);
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const dots = values.map((v, i) => ({
    x: 4 + (i * (SPARK_W - 8)) / (values.length - 1),
    y: 4 + (1 - (v - min) / span) * (SPARK_H - 8),
  }));
  const last = dots[dots.length - 1];
  return (
    <svg
      viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
      width={SPARK_W}
      height={SPARK_H}
      className="block text-fizruk-strong dark:text-fizruk"
      aria-hidden
    >
      <path
        d={buildLinePath(dots)}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinejoin="round"
      />
      {last && <circle cx={last.x} cy={last.y} r={3.5} fill="currentColor" />}
    </svg>
  );
}

function ChartRow({
  title,
  caption,
  value,
  children,
}: {
  title: string;
  caption?: string | undefined;
  value?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <DisclosureRow
      title={title}
      caption={caption}
      value={value}
      open={open}
      onToggle={() => setOpen((v) => !v)}
    >
      {open && children}
    </DisclosureRow>
  );
}

function measured(points: readonly TrendPoint[]): Measured[] {
  return points.filter((p): p is Measured => p.value != null);
}

export function TrendRows({
  weight,
  fat,
  wellbeing,
  weekly,
  lastMeasurementAt,
  onOpenMeasurements,
}: {
  weight: TrendPoint[];
  fat: TrendPoint[];
  wellbeing: WellbeingPoint[];
  weekly?: { volumeKg: number[]; todayIndex: number } | undefined;
  lastMeasurementAt?: string | undefined;
  onOpenMeasurements: () => void;
}) {
  const copy = messages.fizruk.progress;
  const weights = measured(weight);
  const goalWeightKg = useGoalWeightKg();
  const fats = measured(fat);
  const lastWeight = weights[weights.length - 1];
  const lastFat = fats[fats.length - 1];
  const kg = messages.fizruk.kgUnit;

  return (
    <section className="border-t border-line" aria-label={t.trends}>
      {lastWeight && (
        <ChartRow
          title={`${copy.weight} ${fmtLoose(lastWeight.value)} ${kg}`}
          caption={changeSince(weights, ` ${kg}`)}
          value={
            weights.length >= 2 ? <Sparkline points={weights} /> : undefined
          }
        >
          <MiniLineChart
            data={weight}
            unit={kg}
            color={chartStatusSeries.success}
            metricLabel={copy.weightMetricLabel}
            goalValue={goalWeightKg}
          />
        </ChartRow>
      )}
      {lastFat && (
        <ChartRow
          title={`${t.fat} ${fmtLoose(lastFat.value)}%`}
          caption={changeSince(fats, "%")}
        >
          <MiniLineChart
            data={fat}
            unit="%"
            color={chartStatusSeries.warning}
            metricLabel={copy.bodyFatMetricLabel}
          />
        </ChartRow>
      )}
      {wellbeing.length >= 2 && (
        <ChartRow title={t.wellbeing} caption={t.wellbeingCaption}>
          <WellbeingChart data={wellbeing} />
        </ChartRow>
      )}
      {weekly && (
        <ChartRow title={t.volume} caption={t.volumeCaption}>
          <WeeklyVolumeChart
            volumeKg={weekly.volumeKg}
            todayIndex={weekly.todayIndex}
          />
        </ChartRow>
      )}
      <NavRow
        title={copy.measurementsTitle}
        caption={
          lastMeasurementAt
            ? `${t.lastMeasurement} ${formatDayMonth(new Date(lastMeasurementAt))}`
            : copy.measurementsSubtitle
        }
        onClick={onOpenMeasurements}
      />
    </section>
  );
}
