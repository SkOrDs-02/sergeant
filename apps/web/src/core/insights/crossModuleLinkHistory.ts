/**
 * Last validated: 2027-01-02
 * Status: Active
 *
 * Історія тижневих перевірок крос-модульних пар - доказова база для другого
 * і третього ступенів впевненості (`crossModuleLinkTiers.ts`).
 *
 * Спека: `docs/work/specs/link-evidence-standard.md`; рішення і межі -
 * [ADR-0097](../../../../../docs/governance/adr/0097-link-evidence-standard.md).
 *
 * AI-CONTEXT: до цього модуля ступінь читався з ОДНОГО заміру - `n` і `r`
 * усередині 60-денного вікна. Тобто «Тримається стабільно» означало «сильна
 * кореляція просто зараз», і пара, що трималась на кількох днях-викидах,
 * отримувала найвище слово з першого ж погляду. Тепер сила лишається умовою
 * ступеня, а повторюваність стає другою: пара мусить пройти перевірку двічі
 * поспіль, у два сусідні тижні. З 2026-12-26 сам календар нічого не додає:
 * перевірка нового тижня рахується, лише коли з минулої перевірки зʼявився
 * новий спільний день (рішення власника).
 *
 * AI-DANGER: сусідні перевірки НЕ незалежні. Вікно ковзне, тож два сусідні
 * тижні ділять 53 дні з 60 - множити ймовірності не можна, і жодне
 * формулювання в інтерфейсі не сміє обіцяти «подвійну перевірку». Реальна
 * користь вужча й чесно названа в ADR-0097: відсів пар, що трималися на
 * кількох днях-викидах. Не підсилюй копію під це сховище.
 */
import { z } from "zod";
import { getWeekKey, STORAGE_KEYS } from "@sergeant/shared";
import { safeReadLSValidated, safeWriteLS } from "@shared/lib/storage/storage";
import {
  isClosedDay,
  type DailyMetric,
  type DailySeries,
} from "../lib/chatActions/crossActions/dailySeries";
import { shiftDayKey } from "./digestCorrelations";

/**
 * Скільки перевірок поспіль потрібно, щоб пара піднялась вище першого
 * ступеня. Дві, не три: на трьох частина справжніх звʼязків не дожила б до
 * показу (рішення власника, ADR-0097).
 */
export const REQUIRED_CONSECUTIVE_CHECKS = 2;

/**
 * Скільки тижнів тримаємо. Лічильник ніколи не дивиться далі за поточну
 * серію, тож глибша історія нічого не вирішує, а запис росте.
 */
const MAX_WEEKS_KEPT = 8;

/** Не-дата кинула б `RangeError` у `shiftDayKey` просто під час рендеру. */
const DayKeySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((key) => !Number.isNaN(Date.parse(key)));
/** До 2026-12-26 перевірка зберігалась самим ключем тижня, без дня. */
const CheckSchema = z.union([
  DayKeySchema,
  z.object({ week: DayKeySchema, lastDay: DayKeySchema }),
]);
const HistorySchema = z.record(z.string(), z.array(CheckSchema));

type LinkCheck = z.infer<typeof CheckSchema>;
export type LinkCheckHistory = Record<string, LinkCheck[]>;

interface MetricPair {
  a: DailyMetric;
  b: DailyMetric;
}

function checkWeek(check: LinkCheck): string {
  return typeof check === "string" ? check : check.week;
}

/**
 * Останній спільний день, на якому стояла перевірка. Старий запис його не
 * знає, тож беремо неділю того тижня: новим вважатиметься лише день із
 * наступного.
 */
function checkLastDay(check: LinkCheck): string {
  return typeof check === "string" ? shiftDayKey(check, 6) : check.lastDay;
}

/**
 * Найновіший спільний день пари, у якому людина справді щось записала.
 *
 * AI-DANGER: день, де обидва значення нулі, не рахується. Після півночі
 * структурні нулі (`ABSENCE_MEANS`) одразу заповнюють порожній новий день, і
 * без цієї умови зміна дати знову виглядала б як новий доказ.
 */
export function newestSharedDay(
  series: DailySeries,
  { a, b }: MetricPair,
  closedOnly = false,
): string | null {
  const colA = series.raw[a] ?? [];
  const colB = series.raw[b] ?? [];
  for (let i = series.days.length - 1; i >= 0; i -= 1) {
    if (closedOnly && !isClosedDay(series, i)) continue;
    const va = colA[i];
    const vb = colB[i];
    if (va === undefined || vb === undefined) continue;
    if (va !== 0 || vb !== 0) return series.days[i] ?? null;
  }
  return null;
}

/**
 * Ключ пари, незалежний від порядку метрик: `notablePairsFromSeries` віддає
 * пару в порядку курованого набору, а `computePairwiseCorrelations` - у
 * порядку `METRICS`. Без сортування та сама пара мала б дві різні серії.
 */
export function pairHistoryKey(a: DailyMetric, b: DailyMetric): string {
  return [a, b].sort().join("|");
}

export function readLinkCheckHistory(): LinkCheckHistory {
  return safeReadLSValidated<LinkCheckHistory>(
    STORAGE_KEYS.CROSS_MODULE_LINK_HISTORY,
    HistorySchema,
    {},
  );
}

function writeLinkCheckHistory(history: LinkCheckHistory): void {
  safeWriteLS(STORAGE_KEYS.CROSS_MODULE_LINK_HISTORY, history);
}

/**
 * Записує, що перелічені пари пройшли перевірку на тижні `now`, і повертає
 * оновлену історію.
 *
 * Ідемпотентно в межах тижня: повторний виклик того самого тижня нічого не
 * додає, тож десять відкриттів сторінки за тиждень це одна перевірка, а не
 * десять. Саме тому лічильник міряє тижні, а не візити.
 *
 * Новий тиждень без нового спільного дня не записується: ті самі дані не є
 * другою перевіркою. Щойно день зʼявиться, наступний виклик її додасть.
 */
export function recordWeeklyChecks(
  pairs: ReadonlyArray<MetricPair>,
  series: DailySeries,
  now: number = Date.now(),
): LinkCheckHistory {
  const weekKey = getWeekKey(new Date(now));
  const history = readLinkCheckHistory();
  let changed = false;

  for (const pair of pairs) {
    const key = pairHistoryKey(pair.a, pair.b);
    const checks = history[key] ?? [];
    const last = checks[0];
    if (last && checkWeek(last) === weekKey) continue;
    const lastDay = newestSharedDay(series, pair);
    if (lastDay === null) continue;
    // У порівняння входять лише завершені дні, тож і новим доказом є лише
    // такий. Зберігаємо ж останній день разом із сьогоднішнім: інакше неділя о
    // 23:59 і понеділок о 00:01 на тих самих записах дали б дві перевірки.
    const closed = newestSharedDay(series, pair, true);
    if (closed === null) continue;
    if (last && closed <= checkLastDay(last)) continue;
    history[key] = [{ week: weekKey, lastDay }, ...checks].slice(
      0,
      MAX_WEEKS_KEPT,
    );
    changed = true;
  }

  if (changed) writeLinkCheckHistory(history);
  return history;
}

/**
 * Скільки тижнів поспіль пара проходила перевірку.
 *
 * Поточний тиждень ще може чекати нового спільного дня. Тоді серія лишається
 * такою, як була минулого тижня: понеділок без записів не піднімає ступінь і
 * не скидає вже зароблений. Повний тиждень без перевірки серію обриває:
 * «тримається» про безперервність.
 */
export function consecutiveChecks(
  history: LinkCheckHistory,
  a: DailyMetric,
  b: DailyMetric,
  now: number = Date.now(),
): number {
  const seen = new Set((history[pairHistoryKey(a, b)] ?? []).map(checkWeek));
  let cursor = getWeekKey(new Date(now));
  if (!seen.has(cursor)) cursor = shiftDayKey(cursor, -7);
  let streak = 0;
  while (seen.has(cursor)) {
    streak += 1;
    cursor = shiftDayKey(cursor, -7);
  }
  return streak;
}

/**
 * Записує перевірку й одразу віддає серії по всіх переданих парах.
 *
 * Одним кроком навмисно: якби запис жив в ефекті, а оцінка ступеня - у
 * рендері, перший показ тижня рахував би поточну перевірку відсутньою й
 * рівно раз на тиждень показував би ступінь нижчий за справжній.
 */
export function recordAndCountChecks(
  pairs: ReadonlyArray<MetricPair>,
  series: DailySeries,
  now: number = Date.now(),
): Map<string, number> {
  const history = recordWeeklyChecks(pairs, series, now);
  const counts = new Map<string, number>();
  for (const pair of pairs) {
    counts.set(
      pairHistoryKey(pair.a, pair.b),
      consecutiveChecks(history, pair.a, pair.b, now),
    );
  }
  return counts;
}
