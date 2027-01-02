/** Status: Active */
import { deviceDayKey, formatMoney, toKyivISODate } from "@sergeant/shared";
import { accountAmountOf } from "@sergeant/finyk-domain/lib/foreignAccountTx";
import { CURRENCY_SYMBOL } from "@sergeant/finyk-domain/constants";
import { manualExpenseToTransaction } from "@sergeant/finyk-domain/domain/transactions";
import { getVisibleFinykMonoMirrorState } from "@finyk/lib/monoMirrorReader";
import { getCachedFinykSqliteState } from "@finyk/lib/sqliteReader";
import { finykTransactionPath } from "@finyk/lib/finykRouter";
import { getCachedFizrukSqliteState } from "@fizruk/lib/sqliteReader";
import { loadRoutineState } from "@routine/lib/routineStorage";
import { loadNutritionLog } from "@nutrition/lib/nutritionStorage";

export interface RecentRecord {
  id: string;
  day: string;
  name: string;
  detail: string;
  path?: string;
}

export function recentRecords(
  modules: readonly string[],
  today: string,
  kyiv: string,
): RecentRecord[] {
  // Достатньо останнього запису кожного модуля. Не сортуємо всю історію.
  const rows: RecentRecord[] = [];
  if (modules.includes("routine")) {
    const state = loadRoutineState();
    let latest: RecentRecord | undefined;
    for (const habit of state.habits) {
      for (const day of state.completions[habit.id] ?? []) {
        if (day === today) return [];
        if (day < today && (!latest || day > latest.day))
          latest = {
            id: "routine-" + habit.id,
            day,
            name: habit.name,
            detail: "Звичку виконано",
          };
      }
    }
    if (latest) rows.push(latest);
  }
  if (modules.includes("nutrition")) {
    const log = loadNutritionLog();
    if (log[today]?.meals.length) return [];
    let last = "";
    for (const day of Object.keys(log))
      if (day < today && day > last && log[day]?.meals.length) last = day;
    const meal =
      last && log[last]?.meals.reduce((a, b) => (b.time > a.time ? b : a));
    if (meal)
      rows.push({
        id: "nutrition-" + meal.id,
        day: last,
        name: meal.name || "Прийом їжі",
        detail:
          [
            meal.time,
            meal.macros?.kcal != null ? meal.macros.kcal + " ккал" : "",
          ]
            .filter(Boolean)
            .join(" · ") || "Прийом їжі",
      });
  }
  if (modules.includes("fizruk")) {
    let last = 0;
    let latest: RecentRecord | undefined;
    for (const workout of getCachedFizrukSqliteState().workouts) {
      if (!workout.endedAt) continue;
      const start = new Date(workout.startedAt);
      if (!(start.getTime() > last)) continue;
      const day = deviceDayKey(start);
      if (day === today) return [];
      if (day < today) {
        last = start.getTime();
        latest = {
          id: "fizruk-" + workout.id,
          day,
          name: workout.note || "Тренування",
          detail:
            workout.items.map((item) => item.nameUk).join(", ") ||
            "Тренування завершено",
        };
      }
    }
    if (latest) rows.push(latest);
  }
  if (modules.includes("finyk")) {
    let latest: RecentRecord | undefined;
    let last = 0;
    const cache = getCachedFinykSqliteState();
    // Не показуємо банківські дані, доки не прочитано список прихованих.
    const hidden = new Set(cache.hiddenTransactions);
    const consider = (tx: {
      id: string;
      time: number;
      description?: string;
      amount: number;
      currencyCode?: number;
      accountCurrencyCode?: unknown;
      operationAmount?: number | undefined;
      amountUah?: unknown;
    }) => {
      if (cache.refreshedAt === null || hidden.has(tx.id)) return false;
      if (!tx.id || tx.time <= last || !Number.isFinite(tx.time)) return false;
      const instant = new Date(tx.time * 1000);
      // Не даємо нечитаній даті стати 01.01.1970 і витіснити справжній запис.
      if (Number.isNaN(instant.getTime())) return false;
      const day = toKyivISODate(instant);
      if (day === kyiv) return true;
      if (day < kyiv) {
        last = tx.time;
        const { minor, currencyCode } = accountAmountOf(tx);
        latest = {
          id: "finyk-" + tx.id,
          day,
          name: tx.description || "Операція",
          detail: formatMoney(minor / 100, {
            symbol:
              currencyCode === null
                ? "¤"
                : (CURRENCY_SYMBOL[currencyCode] ?? "¤"),
            signed: true,
            minFractionDigits: minor % 100 !== 0 ? 2 : 0,
            maxFractionDigits: 2,
          }),
          path: finykTransactionPath(tx.id),
        };
      }
      return false;
    };
    for (const entry of cache.manualExpenses)
      if (consider(manualExpenseToTransaction(entry))) return [];
    for (const tx of getVisibleFinykMonoMirrorState().transactions)
      if (consider(tx)) return [];
    if (latest) rows.push(latest);
  }
  return rows.sort((a, b) => b.day.localeCompare(a.day));
}
