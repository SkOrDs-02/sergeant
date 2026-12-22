/**
 * Last validated: 2026-12-22
 * Status: Active
 *
 * Точковий графік звʼязку: одна точка на спільний день. Замінив декоративні
 * смужки доказової смуги, висота яких нічого не означала (рішення власника
 * 2026-12-22): форма йде від записів, тож видно і закономірність, і винятки.
 *
 * Сьогоднішній день порожнім кружком, бо він ще триває. Суми, сховані
 * «Приховати суми», на осі не друкуються, лишаються напрямки.
 */
import { deviceDayKey, formatNumberUk } from "@sergeant/shared";
import { cn } from "@shared/lib/ui/cn";
import { formatDayKeyUk } from "@shared/lib/time/dayKeyLabel";
import { messages } from "@shared/i18n/uk";

export interface ScatterPoint {
  key: string;
  x: number;
  y: number;
}

export interface ScatterAxis {
  /** Одиниця осі: «₴ за день». */
  unit: string;
  /** Значення осі сховані разом із сумами Фініка. */
  hidden: boolean;
}

/** Круглі поділки, що накривають дані; вісь від нуля, коли він поруч. */
export function axisTicks(values: readonly number[]): number[] {
  const max = Math.max(...values);
  const rawMin = Math.min(...values);
  const min = rawMin >= 0 && rawMin < max / 2 ? 0 : rawMin;
  const span = max - min || Math.abs(max) || 1;
  const power = 10 ** Math.floor(Math.log10(span / 3));
  const step =
    ([1, 2, 5, 10].find((m) => m * power * 3.5 >= span) ?? 10) * power;
  const first = Math.floor(min / step);
  const last = Math.max(first + 1, Math.ceil(max / step));
  return Array.from({ length: last - first + 1 }, (_, i) =>
    Number(((first + i) * step).toPrecision(12)),
  );
}

export function LinkScatter({
  points,
  axisX,
  axisY,
  label,
}: {
  points: readonly ScatterPoint[];
  axisX: ScatterAxis;
  axisY: ScatterAxis;
  /** Що видно на графіку, словами: для скрінрідера. */
  label: string;
}) {
  const copy = messages.crossModuleLink;
  const today = deviceDayKey();
  const ticksX = axisTicks(points.map((p) => p.x));
  const ticksY = axisTicks(points.map((p) => p.y));
  const at = (value: number, ticks: readonly number[]) => {
    const lo = ticks[0] ?? 0;
    const hi = ticks[ticks.length - 1] ?? 1;
    return ((value - lo) / (hi - lo)) * 100;
  };
  const far = points.reduce<ScatterPoint | null>(
    (best, p) => (best === null || p.x > best.x ? p : best),
    null,
  );
  const dense = points.length > 20;

  return (
    <div>
      <div role="img" aria-label={label} className="pr-2 pt-2">
        <div className="relative ml-12 h-[9.375rem]">
          {ticksY.map((tick) => (
            <div
              key={tick}
              className="absolute inset-x-0 border-t border-line"
              style={{ bottom: `${at(tick, ticksY)}%` }}
            >
              {!axisY.hidden && (
                <span className="absolute -left-12 w-10 -translate-y-1/2 text-right text-style-caption tnum text-muted">
                  {formatNumberUk(tick)}
                </span>
              )}
            </div>
          ))}
          {axisY.hidden && (
            <>
              <span className="absolute -left-12 top-0 text-style-caption text-muted">
                {copy.axisMore}
              </span>
              <span className="absolute -left-12 bottom-0 text-style-caption text-muted">
                {copy.axisLess}
              </span>
            </>
          )}
          {points.map((p) => {
            const left = at(p.x, ticksX);
            const bottom = at(p.y, ticksY);
            const isToday = p.key === today;
            const caption = isToday
              ? copy.todayPoint
              : p === far
                ? formatDayKeyUk(p.key, { todayKey: today, relative: false })
                : null;
            return (
              <span
                key={p.key}
                data-testid="link-day"
                data-today={isToday || undefined}
                className={cn(
                  "absolute -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-text",
                  isToday ? "z-10 bg-bg" : "bg-text",
                  dense && !isToday ? "h-1.5 w-1.5" : "h-3 w-3",
                )}
                style={{ left: `${left}%`, bottom: `${bottom}%` }}
              >
                {caption && (
                  <span
                    className={cn(
                      "absolute whitespace-nowrap bg-bg/80 px-1 text-style-caption font-semibold text-text",
                      !isToday && "top-1/2 -translate-y-1/2",
                      // Біля нижнього краю підпис ліг би на поділки осі.
                      isToday && (bottom < 20 ? "bottom-3" : "top-3"),
                      left > 50 ? "right-3" : "left-3",
                    )}
                  >
                    {caption}
                  </span>
                )}
              </span>
            );
          })}
        </div>
        <div className="relative ml-12 mt-2 h-5 text-style-caption tnum text-muted">
          {axisX.hidden ? (
            <>
              <span className="absolute left-0">{copy.axisLess}</span>
              <span className="absolute right-0">{copy.axisMore}</span>
            </>
          ) : (
            ticksX.map((tick, i) => (
              <span
                key={tick}
                className={cn(
                  "absolute",
                  i === ticksX.length - 1
                    ? "-translate-x-full"
                    : i > 0 && "-translate-x-1/2",
                )}
                style={{ left: `${at(tick, ticksX)}%` }}
              >
                {formatNumberUk(tick)}
              </span>
            ))
          )}
        </div>
      </div>
      <p className="mt-1 text-style-caption text-muted">
        {copy.axes.replace("{y}", axisY.unit).replace("{x}", axisX.unit)}
      </p>
    </div>
  );
}
