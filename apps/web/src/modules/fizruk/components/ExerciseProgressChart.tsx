import { WeeklyDumbbell } from "./WeeklyDumbbell";
import { cn } from "@shared/lib/ui/cn";
import {
  seriesExtent,
  pointStep,
  xAt,
  linearY,
  buildLinePath,
  buildAreaPath,
} from "@shared/charts";
import { fmt } from "../lib/numberFmt";

export interface ProgressPoint {
  value: number;
  dateLabel: string;
}

interface ExerciseProgressChartProps {
  points: ProgressPoint[];
  weeklyMetric?: "strength" | "volume";
  label: string;
  unit: string;
  color: string;
  /**
   * Як показувати значення (підписи осі, поточне, зміна). За замовчуванням
   * число з одним знаком; для темпу це «хв:с» (5:30), а не 5,5.
   */
  formatValue?: ((v: number) => string) | undefined;
}

export function ExerciseProgressChart({
  points,
  weeklyMetric,
  label,
  unit,
  color,
  formatValue,
}: ExerciseProgressChartProps) {
  const show = (v: number) => (formatValue ? formatValue(v) : fmt(v, 1));
  const showDelta = (d: number) =>
    formatValue
      ? `${d > 0 ? "+" : "−"}${formatValue(Math.abs(d))}`
      : `${d > 0 ? "+" : ""}${fmt(d, 1)}`;
  const single = points?.length === 1 ? points[0] : undefined;
  if (weeklyMetric && single) {
    return (
      <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className="text-style-title text-text tabular-nums">
              {fmt(single.value, 0)} {unit}
            </p>
            <p className="text-style-label text-muted">{single.dateLabel}</p>
          </div>
          {weeklyMetric === "strength" && <WeeklyDumbbell />}
        </div>
        {weeklyMetric === "volume" && (
          <p className="mt-3 text-style-caption text-muted">
            Графік зʼявиться після другого тижня із записами.
          </p>
        )}
      </>
    );
  }
  if (!points || points.length < 2) {
    return (
      <div className="rounded-panel border border-dashed border-line bg-panelHi/50 py-6 text-center text-style-caption text-muted">
        Потрібно щонайменше 2 тренування для графіка
      </div>
    );
  }

  const vals = points.map((p) => p.value);
  const { min: minVal, range } = seriesExtent(vals);

  const w = 320;
  const h = 90;
  const padL = 48;
  const padR = 8;
  const padT = 10;
  const padB = 26;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const n = points.length;
  const step = pointStep(innerW, n);

  const mapped = points.map((p, i) => {
    const x = xAt(padL, i, step);
    const y = linearY(p.value, minVal, range, padT, innerH);
    return { x, y, ...p };
  });

  const lineD = buildLinePath(mapped);
  const areaD = buildAreaPath(mapped, padT + innerH);

  const gradId = `prog_${label.replace(/\s/g, "_")}`;

  const yTicks = [0, 0.5, 1].map((fr) => ({
    y: padT + innerH * (1 - fr),
    lab: formatValue
      ? formatValue(minVal + fr * range)
      : fmt(minVal + fr * range),
  }));

  const labelSet = new Set([0, n - 1]);
  if (n > 3) labelSet.add(Math.floor(n / 2));

  const lastVal = points[points.length - 1]?.value ?? 0;
  const firstVal = points[0]?.value ?? 0;
  const delta = lastVal - firstVal;
  const summaryId = `fizruk-exercise-progress-${label.replace(/\s/g, "-")}`;

  return (
    <div className="w-full">
      <div className="flex items-baseline gap-2 mt-1">
        <span className="text-lg font-extrabold tabular-nums text-text">
          {show(lastVal)} {unit}
        </span>
        {delta !== 0 && Number.isFinite(delta) && (
          <span
            className={cn(
              "text-style-caption",
              delta > 0
                ? "text-success-strong dark:text-success"
                : "text-warning-strong dark:text-warning",
            )}
          >
            {showDelta(delta)} {unit}
          </span>
        )}
      </div>
      {/*
        Підписи осей — HTML поверх SVG, а не <text>: viewBox стискається до
        ширини картки, і 10px у системі координат давали ~8px на екрані.
        Позиція в %, кегль 12px у фактичних пікселях (`text-style-caption`).
        Обгортка обмежена за шириною замість `max-h` SVG, щоб відсотки
        лишались співвісними з малюнком (без letterbox).
      */}
      <div className="relative mx-auto w-full" style={{ maxWidth: 427 }}>
        <svg
          viewBox={`0 0 ${w} ${h}`}
          className="block w-full h-auto overflow-visible"
          role="img"
          aria-label={`Графік ${label}`}
          aria-describedby={summaryId}
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.25" />
              <stop offset="100%" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          {yTicks.map((t, i) => (
            <g key={i}>
              <line
                x1={padL}
                x2={w - padR}
                y1={t.y}
                y2={t.y}
                stroke="currentColor"
                className="text-line/60"
                strokeWidth="1"
                strokeDasharray="3 4"
              />
            </g>
          ))}
          <path d={areaD} fill={`url(#${gradId})`} />
          <path
            d={lineD}
            fill="none"
            stroke={color}
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {mapped.map((p, i) => (
            <circle
              key={i}
              cx={p.x}
              cy={p.y}
              r="3"
              fill={color}
              /* #4 — surface token instead of a static white "cut-out" ring so
               * dots stay clean against the dark-theme panel (`--c-panel`). */
              stroke="rgb(var(--c-panel))"
              strokeWidth="1.5"
            />
          ))}
        </svg>
        {yTicks.map((t, i) => (
          <span
            key={`y${i}`}
            aria-hidden
            className="absolute text-style-caption tabular-nums text-muted whitespace-nowrap -translate-y-1/2"
            style={{
              top: `${(t.y / h) * 100}%`,
              right: `${100 - ((padL - 4) / w) * 100}%`,
            }}
          >
            {t.lab}
          </span>
        ))}
        {mapped.map((p, i) => {
          if (!labelSet.has(i)) return null;
          const last = i === n - 1;
          return (
            <span
              key={`x${i}`}
              aria-hidden
              className={cn(
                "absolute bottom-0 text-style-caption text-muted whitespace-nowrap",
                last ? "-translate-x-full" : "-translate-x-1/2",
              )}
              style={{ left: `${(p.x / w) * 100}%` }}
            >
              {p.dateLabel}
            </span>
          );
        })}
      </div>
      <div className="text-style-caption text-muted">
        <p id={summaryId} className="sr-only">
          Прогрес {label}. Поточне значення: {show(lastVal)} {unit}.
          {delta !== 0 && Number.isFinite(delta)
            ? ` Зміна від першого запису: ${showDelta(delta)} ${unit}.`
            : ""}
        </p>
        <details>
          <summary className="cursor-pointer py-3 min-h-[44px] focus-ring">
            Значення за датами
          </summary>
          <ul className="divide-y divide-line tabular-nums">
            {points.map((p, i) => (
              <li className="py-2 text-text" key={i}>
                {p.dateLabel}: {show(p.value)} {unit}
              </li>
            ))}
          </ul>
        </details>
      </div>
    </div>
  );
}
