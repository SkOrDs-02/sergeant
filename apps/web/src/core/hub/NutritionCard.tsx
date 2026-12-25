import { useDeviceDayKey } from "@shared/hooks/useDeviceDayKey";
/**
 * Lazy-loaded per-domain card for nutrition/kcal data in HubReports.
 * Reads its own localStorage shard and aggregates independently.
 */
import { ReportSheet } from "./ReportSheet";
import { ReportPreviousLine } from "./ReportPreviousLine";
import { useMemo, useState } from "react";
import { cn } from "@shared/lib/ui/cn";
import { DeltaChip } from "@shared/components/ui/DeltaChip";
import { messages } from "@shared/i18n/uk";
import { useLocalStorageState } from "@shared/hooks/useLocalStorageState";
import { loadNutritionLog } from "@nutrition/lib/nutritionStorage";
import {
  formatChartLabel,
  formatChartTooltip,
  labelStep,
} from "./reportChartLabels";
import {
  aggregateKcal,
  reportWindows,
  localDateKey,
  type Period,
} from "./hubReports.aggregation";
import { useHubStorageBump } from "./useHubStorageBump";
import { useNutritionSqliteReadTick } from "../../modules/nutrition/lib/sqliteReadGate";
import { formatNumberUk } from "@sergeant/shared";

// ── Local sub-components ──────────────────────────────────────────────

function BarChart({
  data,
  dates,
  colorClass,
  maxValue,
  unit = "",
}: {
  data: Record<string, number>;
  dates: string[];
  colorClass: string;
  maxValue?: number;
  unit?: string;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const vals = dates.map((d) => data[d] ?? 0);
  const max = maxValue || Math.max(...vals, 1);
  const hasData = vals.some((v) => v > 0);
  const isWeek = dates.length <= 7;

  if (!hasData) {
    return (
      <div className="h-24 flex items-center justify-center text-style-caption text-muted">
        {messages.hub.reportNoData}
      </div>
    );
  }

  const step = labelStep(dates.length);
  const formatLabel = (dateStr: string) => formatChartLabel(dateStr, isWeek);
  const formatTooltip = (dateStr: string, value: number) =>
    formatChartTooltip(dateStr, value, unit);

  const selectedDate = selected !== null ? dates[selected] : undefined;
  const selectedVal = selected !== null ? vals[selected] : undefined;

  return (
    <div>
      {selectedDate !== undefined && selectedVal !== undefined ? (
        <div className="text-style-caption text-center text-text mb-1 h-4">
          {formatTooltip(selectedDate, selectedVal)}
        </div>
      ) : (
        <div className="h-4 mb-1" />
      )}
      <div
        data-testid="report-chart-scroller"
        className="w-full max-w-full min-w-0 overflow-x-auto overscroll-x-contain"
      >
        <div
          className="min-w-full"
          style={{
            width: dates.length > 14 ? `${dates.length * 24}px` : "100%",
          }}
        >
          <div
            className="flex items-end gap-0.5 h-20"
            aria-label={messages.hub.reportChartAria}
          >
            {vals.map((v, i) => {
              const pct = Math.max(0, Math.min(100, (v / max) * 100));
              const isToday = dates[i] === localDateKey();
              const isSelected = selected === i;
              return (
                <button
                  key={dates[i]}
                  type="button"
                  data-compact
                  aria-label={formatTooltip(dates[i] ?? "", v)}
                  aria-pressed={isSelected}
                  className="flex-1 flex flex-col items-center justify-end gap-0.5 h-full appearance-none bg-transparent border-0 p-0 cursor-pointer"
                  onClick={() => setSelected(isSelected ? null : i)}
                >
                  <div
                    className={cn(
                      "w-full rounded-t-sm transition-[height,background-color,opacity]",
                      "motion-safe:animate-bar-grow",
                      colorClass,
                      (isToday || isSelected) && "opacity-100",
                      !isToday && !isSelected && "opacity-60",
                    )}
                    style={{
                      height: `${pct}%`,
                      minHeight: v > 0 ? "2px" : "0",
                      animationDelay: `${Math.min(i * 30, 600)}ms`,
                    }}
                  />
                </button>
              );
            })}
          </div>
          <div className="flex gap-0.5 mt-1">
            {dates.map((d, i) => {
              const show = i % step === 0 || i === dates.length - 1;
              return (
                <span
                  key={d}
                  className={cn(
                    "flex-1 text-center text-style-caption leading-tight",
                    selected === i ? "text-text font-medium" : "text-muted",
                  )}
                >
                  {show ? formatLabel(d) : ""}
                </span>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Main card ─────────────────────────────────────────────────────────

interface NutritionCardProps {
  period: Period;
  offset: number;
}

export default function NutritionCard({ period, offset }: NutritionCardProps) {
  const [collapsed, setCollapsed] = useLocalStorageState<boolean>(
    "hub_reports_collapsed_v1:kcal",
    true,
    { validate: (v): v is boolean => typeof v === "boolean" },
  );

  // Re-aggregate when any module emits storageUpdated (same-tab) or when
  // the native storage event fires (cross-tab). See useHubStorageBump.ts.
  const dayKey = useDeviceDayKey();
  const bump = useHubStorageBump();
  // CALC-4 (аудит 2026-09): на холодному deep-link кеш SQLite модуля
  // наповнюється ПІСЛЯ першого рендера; hub-bump цього не бачить, тік
  // модуля — бачить. Без нього картка лишалась із нулями до наступного
  // запису у сховище (та сама діра, що в ExpensesCard).
  const sqliteTick = useNutritionSqliteReadTick();

  const { cur, prev, hasMeals, dates, partial } = useMemo(() => {
    void dayKey;
    void bump; // storage-write tick
    void sqliteTick; // module SQLite cache tick (CALC-4) — forces re-read without calling load* inside deps
    // Canonical meal log from the SQLite warm cache — `nutrition_log_v1`
    // is tombstoned (drained + deleted on boot), so a raw LS read is empty.
    // `aggregateKcal` expects the loose legacy shape; the domain `kcal` is
    // nullable, so coerce missing values to 0.
    const log = loadNutritionLog();
    const nutritionLog: Record<
      string,
      { meals: { macros: { kcal: number } }[] }
    > = {};
    for (const [day, entry] of Object.entries(log)) {
      nutritionLog[day] = {
        meals: entry.meals.map((m) => ({
          macros: { kcal: m.macros.kcal ?? 0 },
        })),
      };
    }
    const w = reportWindows(period, offset);
    return {
      cur: aggregateKcal(nutritionLog, w.cur),
      prev: aggregateKcal(nutritionLog, w.prev),
      hasMeals: [...w.cur, ...w.prevAll].some(
        (day) => (nutritionLog[day]?.meals.length ?? 0) > 0,
      ),
      dates: w.dates,
      partial: w.partial,
    };
  }, [period, offset, bump, sqliteTick, dayKey]);

  const formattedCurrent = formatNumberUk(cur.avg);
  const formattedPrev = formatNumberUk(prev.avg);
  // За наявністю прийомів, не за сумою: запис на 0 ккал теж запис.
  const empty = !hasMeals;

  return (
    <ReportSheet collapsed={collapsed}>
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        aria-expanded={!collapsed}
        className="flex min-h-11 w-full items-center gap-3 text-left focus-ring"
      >
        <span className="min-w-0 flex-1 truncate text-style-body font-medium text-text">
          {messages.nutrition.reportHeading}
        </span>
        {collapsed && (
          <span className="flex items-baseline gap-2 shrink-0">
            <span className="text-style-body tnum text-text">
              {empty
                ? messages.hub.reportNoRecords
                : `${formattedCurrent} ${messages.nutrition.kcalUnit}`}
            </span>
            {!empty && (
              <DeltaChip cur={cur.avg} prev={prev.avg} higherIsBetter={true} />
            )}
          </span>
        )}
      </button>
      {!collapsed && empty && (
        <p className="text-style-body text-muted">
          {messages.hub.reportEmptyMeals}
        </p>
      )}
      {!collapsed && !empty && (
        <>
          <div className="flex items-baseline gap-2">
            <span className="text-style-headline text-text">
              {formattedCurrent} {messages.nutrition.kcalUnit}
            </span>
            <DeltaChip cur={cur.avg} prev={prev.avg} higherIsBetter={true} />
          </div>
          <ReportPreviousLine partial={partial} period={period}>
            {formattedPrev} {messages.nutrition.kcalUnit}
          </ReportPreviousLine>
          <BarChart
            key={`${period}-${offset}`}
            data={cur.daily}
            dates={dates}
            colorClass="bg-chart-nutrition"
            unit={` ${messages.nutrition.kcalUnit}`}
          />
        </>
      )}
    </ReportSheet>
  );
}
