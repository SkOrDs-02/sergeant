/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Стан «Операцій» у параметрах URL: місяць (`m=YYYY-MM`), пошук (`q`),
 * вкладка-фільтр чи категорія (`f`), діапазон дрил-дауну з Аналізу
 * (`from`/`to`, дні `YYYY-MM-DD`), «показати приховані» (`hidden=1`) та
 * фільтри аркуша (`min`/`max` у копійках, `acc`, `tag`). Усе за замовчуванням
 * та `scope=all` («Шукати в усіх місяцях»). Усе за замовчуванням
 * (поточний місяць, «Всі», порожньо) у адресу не пишеться. Чужі параметри
 * (`date`, `tx`) цей кодек не чіпає. Див. `hooks/useUrlStateSync.ts`.
 */
import type { TxAdvancedFilters } from "../pages/transactions/transactionAdvancedFilters";

export interface TransactionsUrlState {
  /** `month` 0-based, як у `Date#getMonth()` (формат `selMonth`). */
  month: { year: number; month: number };
  query: string;
  filter: string;
  /** Діапазон дрил-дауну з Аналізу («Рік», тиждень, власний): замість місяця. */
  range: { fromKey: string; toKey: string } | null;
  showHidden: boolean;
  advanced: TxAdvancedFilters;
  /** `all` — пошук і список по всіх локально наявних операціях, не лише по місяцю. */
  scope: "month" | "all";
}

const MONTH_KEY = /^(\d{4})-(\d{2})$/;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const URL_KEYS = [
  "m",
  "q",
  "f",
  "from",
  "to",
  "hidden",
  "min",
  "max",
  "acc",
  "tag",
  "scope",
];

/** Вбудовані вкладки-фільтри; категорії (включно з власними) перевіряє викликач. */
const BUILT_IN_FILTERS = new Set(["all", "expense", "income", "credit"]);

function isFutureMonth(
  year: number,
  month0: number,
  nowMonth: { year: number; month: number },
): boolean {
  return (
    year > nowMonth.year || (year === nowMonth.year && month0 > nowMonth.month)
  );
}

function validDay(value: string | null): value is string {
  if (value === null || !DAY_KEY.test(value)) return false;
  const [y = 0, mo = 0, d = 0] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === mo - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Діапазон дрил-дауну: обидва дні справжні, `from <= to`, початок не в
 * майбутньому місяці (як і `m`: майбутні періоди відкидаємо). Кінець може
 * бути в майбутньому: «Рік» поточного року закінчується 31 грудня.
 */
function parseRange(
  params: URLSearchParams,
  nowMonth: { year: number; month: number },
): { fromKey: string; toKey: string } | null {
  const from = params.get("from");
  const to = params.get("to");
  if (!validDay(from) || !validDay(to) || from > to) return null;
  const year = Number(from.slice(0, 4));
  const month0 = Number(from.slice(5, 7)) - 1;
  if (year < 2000 || isFutureMonth(year, month0, nowMonth)) return null;
  return { fromKey: from, toKey: to };
}

function parseKop(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

export function parseTransactionsUrl(
  params: URLSearchParams,
  nowMonth: { year: number; month: number },
  /** Чи є `id` відомою категорією (з власними). Без нього приймаються лише вбудовані вкладки. */
  isKnownCategory: (id: string) => boolean = () => false,
): TransactionsUrlState {
  let month = nowMonth;
  const m = MONTH_KEY.exec(params.get("m") ?? "");
  if (m) {
    const year = Number(m[1]);
    const month0 = Number(m[2]) - 1;
    if (
      month0 >= 0 &&
      month0 <= 11 &&
      year >= 2000 &&
      !isFutureMonth(year, month0, nowMonth)
    ) {
      month = { year, month: month0 };
    }
  }
  const rawFilter = params.get("f") || "all";
  const filter =
    BUILT_IN_FILTERS.has(rawFilter) || isKnownCategory(rawFilter)
      ? rawFilter
      : "all";
  return {
    month,
    query: params.get("q") ?? "",
    filter,
    range: parseRange(params, nowMonth),
    showHidden: params.get("hidden") === "1",
    advanced: {
      minKop: parseKop(params.get("min")),
      maxKop: parseKop(params.get("max")),
      accountKey: params.get("acc") || null,
      tagKey: params.get("tag") || null,
    },
    scope: params.get("scope") === "all" ? "all" : "month",
  };
}

export function applyTransactionsUrl(
  params: URLSearchParams,
  state: TransactionsUrlState,
  nowMonth: { year: number; month: number },
): void {
  for (const key of URL_KEYS) params.delete(key);
  const { month, advanced } = state;
  if (month.year !== nowMonth.year || month.month !== nowMonth.month) {
    params.set(
      "m",
      `${month.year}-${String(month.month + 1).padStart(2, "0")}`,
    );
  }
  if (state.query !== "") params.set("q", state.query);
  if (state.filter !== "all") params.set("f", state.filter);
  if (state.range) {
    params.set("from", state.range.fromKey);
    params.set("to", state.range.toKey);
  }
  if (state.showHidden) params.set("hidden", "1");
  if (advanced.minKop !== null) params.set("min", String(advanced.minKop));
  if (advanced.maxKop !== null) params.set("max", String(advanced.maxKop));
  if (advanced.accountKey) params.set("acc", advanced.accountKey);
  if (advanced.tagKey) params.set("tag", advanced.tagKey);
  if (state.scope === "all") params.set("scope", "all");
}

export function transactionsUrlStateEqual(
  a: TransactionsUrlState,
  b: TransactionsUrlState,
): boolean {
  return (
    a.month.year === b.month.year &&
    a.month.month === b.month.month &&
    a.query === b.query &&
    a.filter === b.filter &&
    a.range?.fromKey === b.range?.fromKey &&
    a.range?.toKey === b.range?.toKey &&
    a.showHidden === b.showHidden &&
    a.scope === b.scope &&
    a.advanced.minKop === b.advanced.minKop &&
    a.advanced.maxKop === b.advanced.maxKop &&
    a.advanced.accountKey === b.advanced.accountKey &&
    a.advanced.tagKey === b.advanced.tagKey
  );
}

/** Місяць, вкладка-фільтр і режим пошуку — кроки історії; пошук, приховані, фільтри аркуша — `replace`. */
export function transactionsHistoryMode(
  prev: TransactionsUrlState,
  next: TransactionsUrlState,
): "push" | "replace" {
  return prev.month.year !== next.month.year ||
    prev.month.month !== next.month.month ||
    prev.filter !== next.filter ||
    prev.scope !== next.scope ||
    prev.range?.fromKey !== next.range?.fromKey ||
    prev.range?.toKey !== next.range?.toKey
    ? "push"
    : "replace";
}
