/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Стан «Операцій» у параметрах URL: місяць (`m=YYYY-MM`), пошук (`q`),
 * вкладка-фільтр чи категорія (`f`), «показати приховані» (`hidden=1`) та
 * фільтри аркуша (`min`/`max` у копійках, `acc`, `tag`). Усе за замовчуванням
 * (поточний місяць, «Всі», порожньо) у адресу не пишеться. Чужі параметри
 * (`date`, `tx`) цей кодек не чіпає. Див. `hooks/useUrlStateSync.ts`.
 */
import type { TxAdvancedFilters } from "../pages/transactions/transactionAdvancedFilters";

export interface TransactionsUrlState {
  /** `month` 0-based, як у `Date#getMonth()` (формат `selMonth`). */
  month: { year: number; month: number };
  query: string;
  filter: string;
  showHidden: boolean;
  advanced: TxAdvancedFilters;
}

const MONTH_KEY = /^(\d{4})-(\d{2})$/;
const URL_KEYS = ["m", "q", "f", "hidden", "min", "max", "acc", "tag"];

function parseKop(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

export function parseTransactionsUrl(
  params: URLSearchParams,
  nowMonth: { year: number; month: number },
): TransactionsUrlState {
  let month = nowMonth;
  const m = MONTH_KEY.exec(params.get("m") ?? "");
  if (m) {
    const year = Number(m[1]);
    const month0 = Number(m[2]) - 1;
    const notFuture =
      year < nowMonth.year ||
      (year === nowMonth.year && month0 <= nowMonth.month);
    if (month0 >= 0 && month0 <= 11 && year >= 2000 && notFuture) {
      month = { year, month: month0 };
    }
  }
  return {
    month,
    query: params.get("q") ?? "",
    filter: params.get("f") || "all",
    showHidden: params.get("hidden") === "1",
    advanced: {
      minKop: parseKop(params.get("min")),
      maxKop: parseKop(params.get("max")),
      accountKey: params.get("acc") || null,
      tagKey: params.get("tag") || null,
    },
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
  if (state.showHidden) params.set("hidden", "1");
  if (advanced.minKop !== null) params.set("min", String(advanced.minKop));
  if (advanced.maxKop !== null) params.set("max", String(advanced.maxKop));
  if (advanced.accountKey) params.set("acc", advanced.accountKey);
  if (advanced.tagKey) params.set("tag", advanced.tagKey);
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
    a.showHidden === b.showHidden &&
    a.advanced.minKop === b.advanced.minKop &&
    a.advanced.maxKop === b.advanced.maxKop &&
    a.advanced.accountKey === b.advanced.accountKey &&
    a.advanced.tagKey === b.advanced.tagKey
  );
}

/** Місяць і вкладка-фільтр — кроки історії; пошук, приховані, фільтри аркуша — `replace`. */
export function transactionsHistoryMode(
  prev: TransactionsUrlState,
  next: TransactionsUrlState,
): "push" | "replace" {
  return prev.month.year !== next.month.year ||
    prev.month.month !== next.month.month ||
    prev.filter !== next.filter
    ? "push"
    : "replace";
}
