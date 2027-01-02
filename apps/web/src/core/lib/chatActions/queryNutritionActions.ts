import { getKyivDayKey } from "@shared/lib/time/kyivTime";
import { formatDayRangeUk } from "@shared/lib/time/dayKeyLabel";
import {
  clamp,
  clampDays,
  isoOrUndef,
  normalizeText,
  round,
} from "./queryArgs";

/**
 * Людський підпис періоду для текстів, які бачить користувач.
 *
 * Локальна обгортка, щоб `todayKey` не дублювався в кожному рядку: без нього
 * «сьогодні» не вживається, і запит за поточний день читався б як
 * «за 6 серп — 6 серп».
 */
const range = (from: string, to: string): string =>
  formatDayRangeUk(from, to, { todayKey: getKyivDayKey() });
import {
  loadNutritionLog,
  loadPantries,
} from "@nutrition/lib/nutritionStorage";
import { loadShoppingList } from "@nutrition/lib/shoppingListStorage";
import { loadWaterLog } from "@nutrition/lib/waterStorage";
import {
  addDeviceDays,
  buildPlacedItems,
  matchFoodName,
} from "@sergeant/nutrition-domain";
import { formatNumberUk, isCalendarDayKey } from "@sergeant/shared";
import type {
  ChatAction,
  ChatActionResult,
  NutritionDay,
  NutritionMeal,
} from "./types";

/**
 * Read-only "talk to your data" виконавці для Харчування (PR3
 * talk-to-your-data). Дзеркало серверних `QUERY_NUTRITION_TOOLS`
 * (`toolDefs/queryNutrition.ts`). Жоден з них НЕ пише — лише читають журнал
 * їжі (`nutrition_log_v1`) і повертають числові відповіді / агрегації.
 *
 * Реєструється у `hubChatActions.ts` dispatch-chain окремою гілкою, не
 * чіпаючи мутаційний `handleNutritionAction`. Діапазон визначається або
 * парою `date_from`/`date_to`, або `period_days` до кінцевої дати включно.
 * Типова кінцева дата — сьогодні за Києвом.
 */

interface QueryNutritionAction {
  name: "query_nutrition";
  input: {
    query?: string;
    date_from?: string;
    date_to?: string;
    period_days?: number | string;
    limit?: number | string;
  };
}

interface NutritionAveragesAction {
  name: "nutrition_averages";
  input: {
    date_from?: string;
    date_to?: string;
    period_days?: number | string;
  };
}

interface DatedMeal extends NutritionMeal {
  day: string;
}

// ─── helpers ────────────────────────────────────────────────────────────────

const INVALID_CALENDAR_DATE =
  "Некоректна дата. Укажи дійсну дату у форматі YYYY-MM-DD.";

/**
 * Resolve the inclusive `[from, to]` day-key window. Without a start date,
 * count `period_days` backwards from the resolved end date.
 */
function resolveRange(
  dateFrom: unknown,
  dateTo: unknown,
  periodDays: unknown,
): { from: string; to: string } | null {
  const explicitFrom = isoOrUndef(dateFrom);
  const explicitTo = isoOrUndef(dateTo);
  if (
    (explicitFrom && !isCalendarDayKey(explicitFrom)) ||
    (explicitTo && !isCalendarDayKey(explicitTo))
  ) {
    return null;
  }
  const to = explicitTo ?? getKyivDayKey();
  if (explicitFrom) return { from: explicitFrom, to };
  const days = clampDays(periodDays, 7);
  const from = addDeviceDays(to, 1 - days);
  return { from, to };
}

function readLog(): Record<string, NutritionDay> {
  // Canonical meal log — SQLite warm cache (`nutrition_log_v1` is tombstoned
  // and drained on boot). Mirrors recommendationEngine / briefingHandlers,
  // which read via the nutritionStorage wrappers, not the dead LS key.
  // Normalize the domain `Meal` shape (nullable macros, no `addedAt`) into the
  // local query shape — macro nulls collapse to 0 (executors only sum macros).
  const out: Record<string, NutritionDay> = {};
  for (const [day, data] of Object.entries(loadNutritionLog())) {
    out[day] = {
      meals: (data?.meals ?? []).map((m) => ({
        id: m.id,
        name: m.name,
        macros: {
          kcal: m.macros?.kcal ?? 0,
          protein_g: m.macros?.protein_g ?? 0,
          fat_g: m.macros?.fat_g ?? 0,
          carbs_g: m.macros?.carbs_g ?? 0,
        },
      })),
    };
  }
  return out;
}

/** Flattened meals within `[from, to]`, each tagged with its day key. */
function mealsInRange(from: string, to: string): DatedMeal[] {
  const log = readLog();
  const meals: DatedMeal[] = [];
  for (const [day, data] of Object.entries(log)) {
    if (day < from || day > to) continue;
    const dayMeals = Array.isArray(data?.meals) ? data.meals : [];
    for (const m of dayMeals) {
      meals.push({ ...m, day });
    }
  }
  return meals.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
}

function mealKcal(m: NutritionMeal): number {
  return m?.macros?.kcal ?? 0;
}

// ─── executors ──────────────────────────────────────────────────────────────

/**
 * Випита вода по днях періоду (лише дні з записом, до 7 останніх): модель
 * бере з неї суму дня для `log_water` з відʼємним значенням. Порожньо, якщо
 * води за період не записано.
 */
function waterNote(from: string, to: string): string {
  const days = Object.entries(loadWaterLog())
    .filter(([day, ml]) => day >= from && day <= to && Number(ml) > 0)
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .slice(0, 7)
    .map(([day, ml]) => `${day} ${formatNumberUk(Number(ml))} мл`);
  return days.length > 0 ? ` Вода: ${days.join("; ")}.` : "";
}

export function queryNutrition(action: QueryNutritionAction): ChatActionResult {
  const input = action.input;
  const query = normalizeText(input.query);
  const dates = resolveRange(input.date_from, input.date_to, input.period_days);
  if (!dates) return INVALID_CALENDAR_DATE;
  const { from, to } = dates;
  const limit = clamp(input.limit, 20, 100);

  const matched = mealsInRange(from, to).filter((m) => {
    if (!query) return true;
    return normalizeText(m.name).includes(query);
  });

  if (matched.length === 0) {
    const flt = query ? ` (${query})` : "";
    return `Прийомів їжі${flt} за ${range(from, to)} не знайдено.${waterNote(from, to)}`;
  }

  const totals = matched.reduce(
    (acc, m) => {
      acc.kcal += m?.macros?.kcal ?? 0;
      acc.protein += m?.macros?.protein_g ?? 0;
      acc.fat += m?.macros?.fat_g ?? 0;
      acc.carbs += m?.macros?.carbs_g ?? 0;
      return acc;
    },
    { kcal: 0, protein: 0, fat: 0, carbs: 0 },
  );

  const shown = matched.slice(0, limit);
  const list = shown
    .map(
      (m) =>
        // id першим у формі `<id>: <дата> · …`: модель бере його для
        // delete_meal/update_meal, а `stripTechnicalIds` ховає від людини.
        `${m.id ? `${m.id}: ` : ""}${m.day} · ${m.name || "Без назви"} · ${formatNumberUk(round(mealKcal(m)))} ккал`,
    )
    .join("; ");
  const more =
    matched.length > shown.length
      ? ` (показано ${shown.length} з ${matched.length})`
      : "";

  const water = waterNote(from, to);
  const waterTail = water ? `.${water}` : "";
  return `Прийомів за ${range(from, to)}: ${matched.length}, разом ${formatNumberUk(round(totals.kcal))} ккал (Б ${formatNumberUk(round(totals.protein))}г · Ж ${formatNumberUk(round(totals.fat))}г · В ${formatNumberUk(round(totals.carbs))}г)${more}: ${list}${waterTail}`;
}

export function nutritionAverages(
  action: NutritionAveragesAction,
): ChatActionResult {
  const input = action.input;
  const dates = resolveRange(input.date_from, input.date_to, input.period_days);
  if (!dates) return INVALID_CALENDAR_DATE;
  const { from, to } = dates;

  // Aggregate per day, then average across days that actually have meals.
  const log = readLog();
  const days = Object.entries(log)
    .filter(([day]) => day >= from && day <= to)
    .map(([day, data]) => {
      const meals = Array.isArray(data?.meals) ? data.meals : [];
      const totals = meals.reduce(
        (acc, m) => {
          acc.kcal += m?.macros?.kcal ?? 0;
          acc.protein += m?.macros?.protein_g ?? 0;
          acc.fat += m?.macros?.fat_g ?? 0;
          acc.carbs += m?.macros?.carbs_g ?? 0;
          return acc;
        },
        { kcal: 0, protein: 0, fat: 0, carbs: 0 },
      );
      return { day, ...totals };
    })
    .filter((d) => d.kcal > 0)
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));

  if (days.length === 0) {
    return `Немає записів їжі за ${range(from, to)}.`;
  }

  const n = days.length;
  const sum = days.reduce(
    (acc, d) => {
      acc.kcal += d.kcal;
      acc.protein += d.protein;
      acc.fat += d.fat;
      acc.carbs += d.carbs;
      return acc;
    },
    { kcal: 0, protein: 0, fat: 0, carbs: 0 },
  );

  const avg = {
    kcal: sum.kcal / n,
    protein: sum.protein / n,
    fat: sum.fat / n,
    carbs: sum.carbs / n,
  };

  const lines = [
    `Середнє харчування за ${range(from, to)} (${n} ${n === 1 ? "день" : "днів"} із записами):`,
    `Калорії: ${formatNumberUk(round(avg.kcal))} ккал/день`,
    `Макроси/день: Б ${formatNumberUk(round(avg.protein))}г · Ж ${formatNumberUk(round(avg.fat))}г · В ${formatNumberUk(round(avg.carbs))}г`,
  ];

  // Trend: first half vs second half kcal/day (needs ≥2 days).
  if (n >= 2) {
    const mid = Math.floor(n / 2);
    const firstHalf = days.slice(0, mid);
    const secondHalf = days.slice(mid);
    const avgOf = (arr: typeof days): number =>
      arr.reduce((s, d) => s + d.kcal, 0) / arr.length;
    const a = avgOf(firstHalf);
    const b = avgOf(secondHalf);
    const trend = b > a ? "зростає" : b < a ? "спадає" : "стабільно";
    lines.push(
      `Тренд калорій: ${trend} (${formatNumberUk(round(a))} → ${formatNumberUk(round(b))} ккал/день)`,
    );
  }

  return lines.join("\n");
}

interface QueryPantryAction {
  name: "query_pantry";
  input: { query?: string; place?: string };
}

/** Стеля рядків у відповіді: комора може бути на сотні позицій. */
const PANTRY_LIST_LIMIT = 60;

export function queryPantry(action: QueryPantryAction): ChatActionResult {
  const query = matchFoodName(action.input?.query ?? "");
  const place = String(action.input?.place ?? "").trim();
  const pantries = loadPantries();
  if (place && !pantries.some((p) => p.id === place)) {
    return `Місце "${place}" не знайдено в коморі. Доступні: ${pantries.map((p) => p.id).join(", ")}.`;
  }
  const names = new Map(pantries.map((p) => [p.id, p.name]));
  const items = buildPlacedItems(pantries).filter(
    (it) =>
      (!place || it.pantryId === place) &&
      (!query || matchFoodName(it.name).includes(query)),
  );
  if (items.length === 0) {
    return query || place
      ? "У коморі за цим запитом нічого немає."
      : "Комора порожня.";
  }
  const shown = items.slice(0, PANTRY_LIST_LIMIT);
  const lines = shown.map((it) => {
    const qty =
      it.qty != null && Number.isFinite(it.qty)
        ? ` ${formatNumberUk(it.qty)}${it.unit ? ` ${it.unit}` : ""}`
        : "";
    return `${it.name}${qty} [${names.get(it.pantryId) ?? it.pantryId}]`;
  });
  const more =
    items.length > shown.length
      ? ` (показано ${shown.length} з ${items.length})`
      : "";
  return `У коморі ${items.length} поз.${more}: ${lines.join("; ")}`;
}

export function queryShoppingList(): ChatActionResult {
  const { categories } = loadShoppingList();
  const total = categories.reduce((n, c) => n + c.items.length, 0);
  if (total === 0) return "Список покупок порожній.";
  const left = categories.reduce(
    (n, c) => n + c.items.filter((it) => !it.checked).length,
    0,
  );
  const parts = categories.map((c) => {
    const items = c.items
      .map(
        (it) =>
          `${it.checked ? "[✓] " : ""}${it.name}${it.quantity ? ` (${it.quantity})` : ""}`,
      )
      .join(", ");
    return `${c.name}: ${items}`;
  });
  return `Список покупок: ${total} поз., лишилось купити ${left}. ${parts.join("; ")}`;
}

/**
 * Доменний router для read-only nutrition query-tools. Повертає `undefined` для
 * нерелевантних дій, щоб `hubChatActions.dispatch` пішов далі по ланцюгу.
 */
export function handleQueryNutritionAction(
  action: ChatAction,
): ChatActionResult | undefined {
  switch (action.name) {
    case "query_nutrition":
      return queryNutrition(action as QueryNutritionAction);
    case "nutrition_averages":
      return nutritionAverages(action as NutritionAveragesAction);
    case "query_pantry":
      return queryPantry(action as QueryPantryAction);
    case "query_shopping_list":
      return queryShoppingList();
    default:
      return undefined;
  }
}
