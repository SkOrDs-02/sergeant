/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Стан Аналізу в параметрах URL: період (`p=week|month|year|range`,
 * `from=YYYY-MM-DD`, для діапазону ще `to=`), фільтри рахунку (`acc`) і тегу
 * (`tag`). Поточний місяць без фільтрів не пишеться взагалі — чиста адреса
 * `/finyk/analytics` лишається канонічною. Див. `hooks/useUrlStateSync.ts`.
 */
import {
  periodOf,
  rangePeriod,
  type AnalyticsPeriod,
  type CalendarPeriodKind,
} from "@sergeant/finyk-domain/domain/analyticsPeriod";
import { classifyDateBound } from "@shared/lib/time/dateBounds";

export interface AnalyticsUrlState {
  period: AnalyticsPeriod;
  accountFilter: string | null;
  tagFilter: string | null;
}

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const CALENDAR_KINDS = new Set<string>(["week", "month", "year"]);

/**
 * Справжній календарний день у межах вибору дат (`HARD_MIN/HARD_MAX_DAY_KEY`).
 * `Date.parse` пропускав «30 лютого», а без меж ручна адреса з
 * `from=0001-01-01` тягнула окремий запит за кожен місяць періоду й
 * порівняння.
 */
function validDay(value: string | null, todayKey: string): value is string {
  return (
    value !== null &&
    DAY_KEY.test(value) &&
    classifyDateBound(value, todayKey) !== "invalid"
  );
}

export function parseAnalyticsUrl(
  params: URLSearchParams,
  todayKey: string,
): AnalyticsUrlState {
  const kind = params.get("p");
  const from = params.get("from");
  const to = params.get("to");
  const fallback = periodOf("month", todayKey);
  let period = fallback;
  // Майбутні періоди відкидаємо (як і в «Операціях»): початок після сьогодні
  // повертає поточний місяць.
  if (kind !== null && CALENDAR_KINDS.has(kind) && validDay(from, todayKey)) {
    const candidate = periodOf(kind as CalendarPeriodKind, from);
    if (candidate.fromKey <= todayKey) period = candidate;
  } else if (
    kind === "range" &&
    validDay(from, todayKey) &&
    validDay(to, todayKey)
  ) {
    const candidate = rangePeriod(from, to);
    if (candidate.fromKey <= todayKey) period = candidate;
  }
  return {
    period,
    accountFilter: params.get("acc") || null,
    tagFilter: params.get("tag") || null,
  };
}

export function applyAnalyticsUrl(
  params: URLSearchParams,
  state: AnalyticsUrlState,
  todayKey: string,
): void {
  const { period } = state;
  const def = periodOf("month", todayKey);
  const isDefault = period.kind === "month" && period.fromKey === def.fromKey;
  for (const key of ["p", "from", "to"]) params.delete(key);
  if (!isDefault) {
    params.set("p", period.kind);
    params.set("from", period.fromKey);
    if (period.kind === "range") params.set("to", period.toKey);
  }
  if (state.accountFilter) params.set("acc", state.accountFilter);
  else params.delete("acc");
  if (state.tagFilter) params.set("tag", state.tagFilter);
  else params.delete("tag");
}

export function analyticsUrlStateEqual(
  a: AnalyticsUrlState,
  b: AnalyticsUrlState,
): boolean {
  return (
    a.period.kind === b.period.kind &&
    a.period.fromKey === b.period.fromKey &&
    a.period.toKey === b.period.toKey &&
    a.accountFilter === b.accountFilter &&
    a.tagFilter === b.tagFilter
  );
}

/** Зміна періоду — крок в історії; фільтри рахунку й тегу — `replace`. */
export function analyticsHistoryMode(
  prev: AnalyticsUrlState,
  next: AnalyticsUrlState,
): "push" | "replace" {
  return prev.period.kind !== next.period.kind ||
    prev.period.fromKey !== next.period.fromKey ||
    prev.period.toKey !== next.period.toKey
    ? "push"
    : "replace";
}
