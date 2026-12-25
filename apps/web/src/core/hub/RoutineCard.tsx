import { useDeviceDayKey } from "@shared/hooks/useDeviceDayKey";
/**
 * Lazy-loaded per-domain card for routine/habits data in HubReports.
 * Reads its own localStorage shard and aggregates independently.
 */
import { ReportSheet } from "./ReportSheet";
import { ReportPreviousLine } from "./ReportPreviousLine";
import { useMemo } from "react";
import { cn } from "@shared/lib/ui/cn";
import { DeltaChip } from "@shared/components/ui/DeltaChip";
import { messages } from "@shared/i18n/uk";
import { useLocalStorageState } from "@shared/hooks/useLocalStorageState";
import { loadRoutineState } from "@routine/lib/routineStorage";
import { formatChartTooltip } from "./reportChartLabels";
import {
  aggregateHabits,
  reportWindows,
  localDateKey,
  type Period,
} from "./hubReports.aggregation";
import { useHubStorageBump } from "./useHubStorageBump";
import { formatNumberUk } from "@sergeant/shared";

// ── Habit consistency heatmap ─────────────────────────────────────────
//
// Календарний heatmap виконання звичок замість стовпчикового графіка:
// для звичок важлива саме консистентність (скільки днів поспіль ти
// «в зеленому»), а не форма тренду. Кожна клітинка — день, інтенсивність
// кольору = % виконання за той день. Тижневий період дає 7 клітинок,
// місячний — повний календарний ряд, і heatmap читається однаково добре
// в обох (на відміну від 30 тонких стовпчиків).
function HabitHeatmap({
  data,
  dates,
}: {
  data: Record<string, number>;
  dates: string[];
}) {
  const vals = dates.map((d) => data[d] ?? 0);
  const hasData = vals.some((v) => v > 0);

  if (!hasData) {
    return (
      <div className="h-24 flex items-center justify-center text-style-caption text-muted">
        {messages.hub.reportNoData}
      </div>
    );
  }

  // 5 щаблів інтенсивності (0 / 1–33 / 34–66 / 67–99 / 100). Пусті дні —
  // тонкий нейтральний слот, щоб календарний ритм лишався видимим.
  function levelClass(pct: number): string {
    if (pct <= 0) return "bg-panelHi border border-line";
    if (pct < 34) return "bg-chart-routine opacity-30";
    if (pct < 67) return "bg-chart-routine opacity-55";
    if (pct < 100) return "bg-chart-routine opacity-80";
    return "bg-chart-routine opacity-100";
  }

  const formatTooltip = (dateStr: string, value: number) =>
    formatChartTooltip(dateStr, value, "%");

  return (
    <div>
      <div
        className="grid grid-cols-7 gap-1"
        role="img"
        aria-label={messages.hub.reportChartAria}
      >
        {dates.map((d, i) => {
          const v = vals[i] ?? 0;
          const isToday = d === localDateKey();
          return (
            <div
              key={d}
              title={formatTooltip(d, v)}
              aria-label={formatTooltip(d, v)}
              className={cn(
                "aspect-square rounded-md transition-[background-color,opacity]",
                "motion-safe:animate-bar-grow",
                levelClass(v),
                isToday && "ring-2 ring-routine/60",
              )}
              style={{ animationDelay: `${Math.min(i * 20, 400)}ms` }}
            />
          );
        })}
      </div>
      {/* Легенда інтенсивності — мовно-нейтральні мітки 0%→100% (i18n-safe,
          без нових рядків у каталозі; шкала кольорів = % виконання за день). */}
      <div className="mt-2 flex items-center justify-end gap-1.5">
        <span className="text-style-caption text-muted tabular-nums">0%</span>
        <span className="flex items-center gap-1" aria-hidden>
          <span className="w-3 h-3 rounded-sm bg-panelHi border border-line" />
          <span className="w-3 h-3 rounded-sm bg-chart-routine opacity-30" />
          <span className="w-3 h-3 rounded-sm bg-chart-routine opacity-55" />
          <span className="w-3 h-3 rounded-sm bg-chart-routine opacity-80" />
          <span className="w-3 h-3 rounded-sm bg-chart-routine opacity-100" />
        </span>
        <span className="text-style-caption text-muted tabular-nums">100%</span>
      </div>
    </div>
  );
}

// ── Main card ─────────────────────────────────────────────────────────

interface RoutineCardProps {
  period: Period;
  offset: number;
}

export default function RoutineCard({ period, offset }: RoutineCardProps) {
  const [collapsed, setCollapsed] = useLocalStorageState<boolean>(
    "hub_reports_collapsed_v1:habits",
    true,
    { validate: (v): v is boolean => typeof v === "boolean" },
  );

  // Re-aggregate when any module emits storageUpdated (same-tab) or when
  // the native storage event fires (cross-tab). See useHubStorageBump.ts.
  const dayKey = useDeviceDayKey();
  const bump = useHubStorageBump();

  const { cur, prev, dates, partial } = useMemo(() => {
    void dayKey;
    void bump; // storage-write tick — forces re-read without calling load* inside deps
    // Canonical routine state from the SQLite warm cache — `hub_routine_v1`
    // is tombstoned (drained + deleted on boot), so a raw LS read is empty.
    //
    // AI-DANGER: передаємо звички ЦІЛКОМ. Раніше тут стояв `.map()`, що
    // зрізав кожну до `{id, archived}` — і саме через це Hub-Reports фізично
    // не міг порахувати знаменник за розкладом: `recurrence` / `weekdays` /
    // `startDate` до агрегатора не доїжджали. Повернення зрізу поверне й
    // старе плоске число (W1-CANON-AGG стадія 4).
    const routine = loadRoutineState();
    const routineState = {
      habits: routine.habits,
      completions: routine.completions,
      // «Не зміг» виходить зі знаменника (канон §5, рішення власника
      // 2026-11-18, METRICS_VERSION 20; П-18 (А)). Без цього поля відсоток картки
      // знову рахує заявлений пропуск провалом.
      skips: routine.skips,
    };
    const w = reportWindows(period, offset);
    // Заморозка минулого (ADR-0079 §2): картка показує й попередній період,
    // тож без `pausedFrom` пауза, поставлена сьогодні, переписала б обидва
    // числа заднім числом — включно з тим, проти якого рахується дельта.
    // Host-local, як і решта дат цього модуля (`localDateKey`); київська межа
    // доби — окремий борг реєстру метрик (стадія 5г).
    const pausedFrom = localDateKey(new Date());
    return {
      cur: aggregateHabits(routineState, w.cur, { pausedFrom }),
      // Поточний період іде (`w.partial`): попередній оцінюємо станом на його
      // останній (обрізаний) день, інакше гнучка звичка брала б весь закритий
      // тиждень і відмітки після цієї точки. Закритий період (offset < 0):
      // обидва відрізки міряються справжнім «сьогодні» (як `cur`), тож усі
      // їхні тижні завершені й оцінюються однаково, чи це cur, чи prev.
      prev: aggregateHabits(routineState, w.prev, {
        pausedFrom,
        ...(w.partial ? { todayKey: w.prev[w.prev.length - 1] } : {}),
      }),
      dates: w.dates,
      partial: w.partial,
    };
  }, [period, offset, bump, dayKey]);

  const formattedCurrent = formatNumberUk(cur.pct);
  const formattedPrev = formatNumberUk(prev.pct);
  // `aggregateHabits` віддає порожній `daily`, коли звичок нема взагалі;
  // «0%» у такому разі не результат, а відсутність предмета.
  const empty =
    Object.keys(cur.daily).length === 0 && Object.keys(prev.daily).length === 0;
  // Звички є, але знаменник 0 (усі гнучкі й ціль тижня ще досяжна): «–», а не
  // 0% і не дельта проти нуля. Той самий дефіс, що й порожній стан картки.
  const curNone = cur.scheduled === 0;
  const prevNone = prev.scheduled === 0;
  const showDelta = !curNone && !prevNone;
  const curLabel = curNone ? "–" : `${formattedCurrent}%`;

  return (
    <ReportSheet collapsed={collapsed}>
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        aria-expanded={!collapsed}
        className="flex min-h-11 w-full items-center gap-3 text-left focus-ring"
      >
        <span className="min-w-0 flex-1 truncate text-style-body font-medium text-text">
          {messages.routine.reportHeading}
        </span>
        {collapsed && (
          <span className="flex items-baseline gap-2 shrink-0">
            <span className="text-style-body tnum text-text">
              {empty ? messages.hub.reportNoRecords : curLabel}
            </span>
            {!empty && showDelta && (
              <DeltaChip
                cur={cur.pct}
                prev={prev.pct}
                higherIsBetter={true}
                percentPoints
              />
            )}
          </span>
        )}
      </button>
      {!collapsed && empty && (
        <p className="text-style-body text-muted">
          {messages.hub.reportEmptyHabits}
        </p>
      )}
      {!collapsed && !empty && (
        <>
          <div className="flex items-baseline gap-2">
            <span className="text-style-headline text-text">{curLabel}</span>
            {showDelta && (
              <DeltaChip
                cur={cur.pct}
                prev={prev.pct}
                higherIsBetter={true}
                percentPoints
              />
            )}
          </div>
          <ReportPreviousLine partial={partial} period={period}>
            {prevNone ? "–" : `${formattedPrev}%`}
          </ReportPreviousLine>
          <HabitHeatmap
            key={`${period}-${offset}`}
            data={cur.daily}
            dates={dates}
          />
        </>
      )}
    </ReportSheet>
  );
}
