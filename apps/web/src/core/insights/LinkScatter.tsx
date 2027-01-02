/**
 * Last validated: 2026-12-22
 * Status: Active
 *
 * Точковий графік звʼязку: одна точка на спільний день. Замінив декоративні
 * смужки доказової смуги, висота яких нічого не означала (рішення власника
 * 2026-12-22): форма йде від записів, тож видно і закономірність, і винятки.
 *
 * Точки днів з однаковими чи близькими значеннями лягали б одна на одну
 * і виглядали одним днем, тому така точка несе число днів (рішення власника 2026-12-28).
 *
 * Сьогоднішній день порожнім кружком, бо він ще триває; якщо він у групі,
 * порожньою стає вся точка, а число враховує й сьогодні. Суми, сховані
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
  /** Усі можливі значення, коли їх кілька: оцінка 1–5 не має поділок 0 і 6. */
  scale?: readonly number[] | undefined;
  /** Підпис поділки, коли число саме по собі не читається: година доби. */
  format?: ((value: number) => string) | undefined;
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

/**
 * Межа осі, коли один-два дні в рази вищі за решту: оренда серед щоденних
 * покупок інакше притискає всі інші дні до нуля. `null`, коли таких немає.
 */
export function axisCap(values: readonly number[]): number | null {
  if (values.length < 10) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const usual = sorted[Math.floor(sorted.length * 0.9) - 1] ?? 0;
  const max = sorted.at(-1) ?? 0;
  if (usual <= 0 || max <= usual * 3) return null;
  return Math.max(...sorted.filter((v) => v <= usual * 3));
}

/** Місце на графіку, % від ширини й висоти. */
interface Place {
  left: number;
  bottom: number;
}

interface Dot extends Place {
  point: ScatterPoint;
  count: number;
  isToday: boolean;
}

/** У межах 2% осей дні на телефоні лежать на тому самому місці. */
const SAME = { left: 2, bottom: 2 };
/** Стільки місця треба колу з числом, щоб сусіднє не закрило цифру. */
const ROOM = { left: 7, bottom: 10 };

const within = (a: Place, b: Place, gap: typeof SAME) =>
  Math.abs(a.left - b.left) <= gap.left &&
  Math.abs(a.bottom - b.bottom) <= gap.bottom;

/** Група стоїть на місці сьогоднішнього дня, а без нього на місці більшої. */
const merge = (a: Dot, b: Dot): Dot => {
  const at = b.isToday || (!a.isToday && b.count > a.count) ? b : a;
  return { ...at, count: a.count + b.count, isToday: a.isToday || b.isToday };
};

/**
 * Дні з близькими значеннями разом, більші групи першими, щоб не накрили
 * сусідню точку. Результат не залежить від порядку днів. Коли точок багато й
 * вони розсипані (гроші, калорії), числа закрили б сам малюнок, тож лишаємо
 * по точці на день.
 */
export function groupDots(
  days: readonly Omit<Dot, "count">[],
  dense: boolean,
): Dot[] {
  const single = days.map((day) => ({ ...day, count: 1 }));
  const dots = [...single].sort(
    (a, b) => a.left - b.left || a.bottom - b.bottom,
  );
  const collapse = (touch: (a: Dot, b: Dot) => boolean) => {
    for (let i = 0; i < dots.length; i += 1) {
      for (let j = i + 1; j < dots.length; j += 1) {
        const [a, b] = [dots[i], dots[j]];
        if (!a || !b || !touch(a, b)) continue;
        dots[i] = merge(a, b);
        dots.splice(j, 1);
        // Група могла зрушити на місце сьогоднішнього дня: перевіряємо знову.
        i = -1;
        break;
      }
    }
  };
  collapse((a, b) => within(a, b, SAME));
  collapse((a, b) => (a.count > 1 || b.count > 1) && within(a, b, ROOM));
  if (dense && dots.length > days.length / 2) return single;
  return dots.sort((a, b) => b.count - a.count);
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
  const scaleOf = (axis: ScatterAxis, values: number[]) => {
    const cap = axis.scale ? null : axisCap(values);
    return {
      capped: cap !== null,
      ticks:
        axis.scale ??
        axisTicks(cap === null ? values : values.filter((v) => v <= cap)),
    };
  };
  const { ticks: ticksX, capped: cappedX } = scaleOf(
    axisX,
    points.map((p) => p.x),
  );
  const { ticks: ticksY, capped: cappedY } = scaleOf(
    axisY,
    points.map((p) => p.y),
  );
  const at = (value: number, ticks: readonly number[]) => {
    const lo = ticks[0] ?? 0;
    const hi = ticks[ticks.length - 1] ?? 1;
    return Math.min(100, ((value - lo) / (hi - lo)) * 100);
  };
  const far = points.reduce<ScatterPoint | null>(
    (best, p) => (best === null || p.x > best.x ? p : best),
    null,
  );
  const dense = points.length > 20;
  const dots = groupDots(
    points.map((point) => ({
      point,
      left: at(point.x, ticksX),
      bottom: at(point.y, ticksY),
      isToday: point.key === today,
    })),
    dense,
  );
  // Дата необовʼязкова: якщо там, де вона стоятиме, вже є точка, лишаємо дані.
  // 32% це її ширина на найвужчому графіку, де вона ще показується (12rem).
  const roomForDate = (left: number, bottom: number) =>
    !dots.some((d) => {
      const away = left > 50 ? left - d.left : d.left - left;
      return away > 0 && away < 32 && Math.abs(d.bottom - bottom) < 9;
    });

  return (
    <div>
      <div
        role="img"
        aria-label={label}
        className="pr-[calc(0.64rem+2px)] pt-2"
      >
        {/* Між поділками й віссю стає половина кола з числом (0,64rem) і 4 px,
            тож з більшим текстом коло не накриває поділку. */}
        <div className="@container relative ml-[calc(max(40px,1.5rem)+0.64rem+4px)] h-[9.375rem]">
          {ticksY.map((tick) => (
            <div
              key={tick}
              className="absolute inset-x-0 border-t border-line"
              style={{ bottom: `${at(tick, ticksY)}%` }}
            >
              {!axisY.hidden && (
                <span className="absolute right-full mr-[calc(0.64rem+4px)] min-w-10 -translate-y-1/2 whitespace-nowrap text-right text-style-caption tnum text-muted">
                  {(axisY.format ?? formatNumberUk)(tick)}
                </span>
              )}
            </div>
          ))}
          {axisY.hidden && (
            <>
              <span className="absolute right-full top-0 mr-[calc(0.64rem+4px)] min-w-10 text-style-caption text-muted">
                {copy.axisMore}
              </span>
              <span className="absolute right-full bottom-0 mr-[calc(0.64rem+4px)] min-w-10 text-style-caption text-muted">
                {copy.axisLess}
              </span>
            </>
          )}
          {dots.map(({ point: p, left, bottom, count, isToday }) => {
            const caption =
              p === far && count === 1 && !isToday && roomForDate(left, bottom)
                ? formatDayKeyUk(p.key, { todayKey: today, relative: false })
                : null;
            return (
              <span
                key={p.key}
                data-testid="link-day"
                data-today={isToday || undefined}
                data-count={count}
                className={cn(
                  "absolute -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-text",
                  isToday ? "z-10 bg-bg text-text" : "bg-text text-bg",
                  count > 1
                    ? "flex h-[1.7em] min-w-[1.7em] items-center justify-center text-style-caption font-bold leading-none tnum ring-1 ring-bg"
                    : dense && !isToday
                      ? "h-1.5 w-1.5"
                      : "h-3 w-3",
                )}
                style={{ left: `${left}%`, bottom: `${bottom}%` }}
              >
                {count > 1 && count}
                {caption && (
                  <span
                    className={cn(
                      "absolute top-1/2 hidden -translate-y-1/2 whitespace-nowrap @min-[12rem]:block bg-bg/80 px-1 text-style-caption font-semibold text-text",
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
        <div className="@container relative ml-[calc(max(40px,1.5rem)+0.64rem+4px)] mt-2 h-[1.25rem] text-style-caption tnum text-muted">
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
                  // Вузький графік або великий текст: лишаються крайні поділки.
                  // Однозначні оцінки шкали вміщаються й там.
                  !axisX.scale &&
                    i > 0 &&
                    i < ticksX.length - 1 &&
                    "hidden @min-[12rem]:block",
                )}
                style={{ left: `${at(tick, ticksX)}%` }}
              >
                {(axisX.format ?? formatNumberUk)(tick)}
              </span>
            ))
          )}
        </div>
      </div>
      <p className="mt-1 text-style-caption text-muted">
        {copy.axes.replace("{y}", axisY.unit).replace("{x}", axisX.unit)}
      </p>
      {dots.some((d) => d.isToday) && (
        // Під графіком, а не біля точки: там підпис накривав сусідні дні, а з
        // великим текстом виходив за край екрана.
        <p className="flex items-center gap-1.5 text-style-caption text-muted">
          <span
            aria-hidden
            className="h-3 w-3 shrink-0 rounded-full border-2 border-text bg-bg"
          />
          {copy.todayPoint}
        </p>
      )}
      {dots.some((d) => d.count > 1) && (
        <p className="text-style-caption text-muted">{copy.sameValues}</p>
      )}
      {(cappedX || cappedY) && (
        <p className="text-style-caption text-muted">{copy.beyondAxis}</p>
      )}
    </div>
  );
}
