/**
 * Last validated: 2026-08-08
 * Status: Active — updated with #1 scrub + #2 goal line + `isLoading` skeleton
 */
import { useRef, useMemo } from "react";
import { messages } from "@shared/i18n/uk";
import { Measure } from "@shared/components/ui/Measure";
import { cn } from "@shared/lib/ui/cn";
import { EmptyState } from "@shared/components/ui/EmptyState";
import { Skeleton } from "@shared/components/ui/Skeleton";
import { chartGrid, pointStep, xAt, linearY } from "@shared/charts";
import { useChartScrub } from "@shared/hooks";
import { ChartScrubOverlay, ChartGoalLine } from "@shared/components/charts";
import { formatShortDate } from "../lib/dateFmt";
import { deviceMondayStart, formatNumberUk } from "@sergeant/shared";

const LABELS_UK = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Нд"];

// AI-CONTEXT: theme-reactive fizruk chart color — mirrors ProgressRing.tsx's
// `chartVar` map and `chartSeries.fizruk.primary` (chartTheme.ts, now
// var-backed too — design-audit TH1/TH7). The `--c-chart-fizruk` CSS var
// flips per theme (see theme.css).
const FIZRUK_CHART_COLOR = "rgb(var(--c-chart-fizruk))";

/** Стовпчики за днями без залежностей; акцент — module accent (fizruk/cyan). */
interface WeeklyVolumeChartProps {
  volumeKg?: number[];
  className?: string;
  /**
   * #2 — optional weekly volume goal (кг×повт). Rendered as a dashed
   * goal line with a "Ціль" label.
   */
  weeklyGoal?: number;
  /**
   * П1 — while the host page's data source is still warming (e.g. the
   * fizruk SQLite cache on cold boot), `volumeKg` is indistinguishable
   * from "genuinely zero this week". Passing `isLoading` renders a
   * skeleton instead of the "Поки без обʼєму за тиждень" empty-state, so
   * a cold-start render never claims "no volume" before the real answer
   * is known.
   */
  isLoading?: boolean;
  /**
   * Індекс сьогоднішнього дня (0=Пн … 6=Нд, `weeklyVolumeSeriesNow`).
   * Дні після нього ще не настали: ряд закінчується на сьогодні, а не
   * падає в 0 до неділі — інакше середина тижня читалась як провал обʼєму
   * (скрин /fizruk/progress, 2026-11-17). Підписи осі лишаються на весь
   * тиждень. Обовʼязковий, щоб нулі майбутніх днів не повернулись мовчки.
   */
  todayIndex: number;
}

export function WeeklyVolumeChart({
  volumeKg,
  className,
  weeklyGoal,
  isLoading = false,
  todayIndex,
}: WeeklyVolumeChartProps) {
  const vals = useMemo(
    () =>
      Array.isArray(volumeKg) && volumeKg.length === 7
        ? volumeKg
        : [0, 0, 0, 0, 0, 0, 0],
    [volumeKg],
  );
  const totalVol = vals.reduce((a, v) => a + (Number(v) || 0), 0);
  const w = 320;
  const h = 120;
  const padL = 44;
  const padR = 12;
  const padT = 12;
  const padB = 28;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const n = vals.length;
  const step = pointStep(innerW, n);
  // Скільки днів тижня вже настало (включно із сьогодні).
  const shown = Math.min(n, Math.max(1, Math.floor(todayIndex) + 1));
  const svgRef = useRef<SVGSVGElement>(null);
  const xPositions = useMemo(
    () => vals.slice(0, shown).map((_, index) => xAt(padL, index, step)),
    [vals, shown, step],
  );
  const { activeIndex, scrubX, bind } = useChartScrub({
    svgRef,
    pointCount: shown,
    xPositions,
    viewBoxWidth: w,
  });

  if (isLoading) {
    return (
      <div className={cn("w-full", className)}>
        <div className="flex items-center justify-between mb-2">
          <span className="text-style-title font-bold text-text">
            Тижневий обʼєм
          </span>
        </div>
        <Skeleton className="h-[120px] w-full" module="fizruk" />
      </div>
    );
  }

  if (
    !volumeKg ||
    volumeKg.length !== 7 ||
    vals.slice(0, shown).some((v) => !Number.isFinite(v))
  )
    return (
      <p className="text-style-body text-muted">Дані за тиждень недоступні.</p>
    );
  const monday = deviceMondayStart();
  function dayLabel(index: number) {
    const day = new Date(monday);
    // ADR-0078. Локальний полудень від понеділка за календарем пристрою.
    // setHours переносить дату через межу доби й враховує зміну поясного часу.
    day.setHours(12 + index * 24);
    return formatShortDate(day);
  }
  if (totalVol <= 0) {
    return (
      <div className={cn("w-full", className)}>
        <div className="flex items-center justify-between mb-2">
          <span className="text-style-title font-bold text-text">
            Тижневий обʼєм
          </span>
          <span
            className="text-style-caption text-muted flex items-center gap-1.5"
            aria-hidden
          >
            <span
              className="inline-block w-2 h-2 rounded-lg"
              style={{ backgroundColor: FIZRUK_CHART_COLOR }}
            />
            кг×повт
          </span>
        </div>
        <EmptyState
          compact
          className="rounded-panel border border-dashed border-line bg-panelHi/50"
          title="Поки без обʼєму за тиждень"
          description={messages.fizruk.weeklyVolumeEmpty}
        />
      </div>
    );
  }

  const max = Math.max(1, ...vals.map((v) => Number(v) || 0));
  // Домен [0, max] з клемпом лише зверху — нижнього клемпа тут ніколи не
  // було (обʼєм не буває відʼємним), тож зберігаємо формулу дослівно.
  const points = vals.slice(0, shown).map((v, i) => {
    const x = xAt(padL, i, step);
    const y = linearY(Math.min(Number(v) || 0, max), 0, max, padT, innerH);
    return { x, y, v: Number(v) || 0 };
  });

  const yTicks = [0, 0.5, 1].map((fr) => ({
    y: padT + innerH * (1 - fr),
    lab: fr === 0 ? "0" : fr === 1 ? formatYAxis(max) : formatYAxis(max * 0.5),
  }));

  // #2 — goal line y-position
  const goalY =
    weeklyGoal !== undefined && weeklyGoal > 0
      ? linearY(Math.min(weeklyGoal, max), 0, max, padT, innerH)
      : undefined;

  const activePoint = activeIndex !== null ? points[activeIndex] : null;
  const activeDotY = activePoint?.y;
  const activeDay = activeIndex !== null ? LABELS_UK[activeIndex] : null;
  const activeVol = activePoint?.v;

  const summaryId = "fizruk-weekly-volume-summary";

  return (
    <div className={cn("w-full", className)}>
      <div className="flex items-center justify-between mb-2">
        <span className="text-style-title font-bold text-text">
          Тижневий обʼєм
        </span>
        <span
          className="text-style-caption text-muted flex items-center gap-1.5"
          aria-hidden
        >
          {/* Live scrub label replaces static unit hint */}
          {activeDay !== null && activeVol !== undefined ? (
            <span
              className="tabular-nums font-semibold"
              style={{ color: FIZRUK_CHART_COLOR }}
            >
              {activeDay} · <Measure value={activeVol} unit="кг×повт" />
            </span>
          ) : (
            <>
              <span
                className="inline-block w-2 h-2 rounded-lg"
                style={{ backgroundColor: FIZRUK_CHART_COLOR }}
              />
              кг×повт
            </>
          )}
        </span>
      </div>
      <p className="text-style-body text-muted mb-2">
        {messages.fizruk.weeklyVolumeHint}
      </p>
      {/*
        Підписи осей — HTML поверх SVG, а не <text>: viewBox стискається до
        ширини картки, і 12px у координатах давали ~8-11px на екрані.
        Обгортка обмежена за шириною (а не `max-h` на SVG), щоб відсотки
        лишались співвісними з малюнком.
      */}
      <div
        className="relative mx-auto w-full"
        style={{ maxWidth: 200 * (w / h) }}
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${w} ${h}`}
          // `touch-pan-y`, не `touch-none`: остання глушила ВЕСЬ нативний
          // скрол, тобто палець, покладений на графік, не міг прокрутити
          // сторінку. Еталон — `MiniLineChart` (фікс #3), там це вже так і
          // закріплено тестом; тут лишався незакритий хвіст того ж фіксу.
          className="block w-full h-auto overflow-visible touch-pan-y cursor-crosshair"
          role="img"
          aria-label="Графік обсягу тренувань за дні поточного тижня"
          aria-describedby={summaryId}
          {...bind}
        >
          {yTicks.map((t, i) => (
            <g key={i}>
              <line
                x1={padL}
                x2={w - padR}
                y1={t.y}
                y2={t.y}
                className={chartGrid.horizontal.className}
                strokeWidth={chartGrid.horizontal.strokeWidth}
                strokeDasharray={chartGrid.horizontal.strokeDasharray}
              />
            </g>
          ))}

          {/* #2 — weekly volume goal line */}
          {goalY !== undefined && (
            <ChartGoalLine
              y={goalY}
              x1={padL}
              x2={w - padR}
              label="Ціль"
              color={FIZRUK_CHART_COLOR}
              zone="above"
              zoneBottom={padT + innerH}
              gradId="wv"
            />
          )}

          {points.map((p, i) => (
            <rect
              key={i}
              x={p.x - 7}
              y={p.y}
              width={14}
              height={Math.max(1, padT + innerH - p.y)}
              rx={2}
              fill={FIZRUK_CHART_COLOR}
            />
          ))}
          {/* #1 — scrub crosshair + tooltip */}
          {activePoint !== null &&
            activeDotY !== undefined &&
            activeVol !== undefined &&
            activeDay !== null && (
              <ChartScrubOverlay
                x={scrubX}
                top={padT}
                bottom={padT + innerH}
                dotY={activeDotY}
                dotColor={FIZRUK_CHART_COLOR}
                label={`${formatYAxis(activeVol)}`}
                subLabel={activeDay}
                viewBoxWidth={w}
                flipNearEdge={true}
              />
            )}
        </svg>
        {yTicks.map((t, i) => (
          <span
            key={`y${i}`}
            aria-hidden
            className="pointer-events-none absolute -translate-y-1/2 whitespace-nowrap text-style-caption font-medium tabular-nums text-muted"
            style={{
              top: `${(t.y / h) * 100}%`,
              right: `${100 - ((padL - 4) / w) * 100}%`,
            }}
          >
            {t.lab}
          </span>
        ))}
        {LABELS_UK.map((lab, i) => (
          <span
            key={lab}
            aria-hidden
            className="pointer-events-none absolute bottom-0 -translate-x-1/2 text-style-caption font-semibold text-muted"
            style={{ left: `${(xAt(padL, i, step) / w) * 100}%` }}
          >
            {lab}
          </span>
        ))}
      </div>
      <div id={summaryId} className="sr-only">
        <p>
          Тижневий обʼєм тренувань. Сума за тиждень: {formatNumberUk(totalVol)}{" "}
          кг×повт.
        </p>
      </div>
      <details className="text-style-caption text-muted">
        <summary className="min-h-[44px] cursor-pointer py-3 focus-ring">
          Обсяг за датами · сьогодні день ще триває
        </summary>
        <ul>
          {LABELS_UK.slice(0, shown).map((lab, i) => (
            <li key={lab}>
              {lab}, {dayLabel(i)}
              {i === todayIndex ? " (сьогодні)" : ""} ·{" "}
              {formatNumberUk(Number(vals[i]) || 0)} кг×повт
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

/**
 * Підпис осі Y. Англійське «2.0k» (і крапка, і латинська «k») стояло
 * посеред україномовного екрана — браузерне QA 2026-08-23. Скорочення
 * українське, роздільник — із єдиного форматера продукту.
 */
function formatYAxis(kg: number) {
  const n = Number(kg) || 0;
  if (n >= 1000) {
    return `${formatNumberUk(n / 1000, { maximumFractionDigits: 1 })} тис.`;
  }
  return formatNumberUk(Math.round(n));
}
