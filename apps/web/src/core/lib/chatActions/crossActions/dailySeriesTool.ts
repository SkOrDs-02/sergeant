/**
 * Last validated: 2027-01-02
 * Status: Active
 *
 * Чат-тул `get_daily_series`: розбір аргументів і текст для моделі. Самі ряди
 * й кореляції рахує `dailySeries.ts`.
 */
import {
  correlationNotableR,
  deviceDayKey,
  formatNumberUk,
} from "@sergeant/shared";
import { getKyivDayKey } from "@shared/lib/time/kyivTime";
import type { GetDailySeriesAction } from "../types";
import {
  buildDailySeries,
  computePairwiseCorrelations,
  DAILY_SERIES_METRICS,
  DAY_MS,
  isFoodMetric,
  isNotable,
  MAX_PERIOD_DAYS,
  MIN_N,
  pairHolds,
  type DailyMetric,
  type DailySeries,
  type PairCorrelation,
} from "./dailySeries";

const DEFAULT_PERIOD_DAYS = 60;
const MAX_METRICS = 6;
const MAX_TABLE_ROWS = 90;

const METRIC_UNIT: Record<DailyMetric, string> = {
  spending: "грн",
  income: "грн",
  kcal: "ккал",
  protein: "г",
  water: "мл",
  workout_volume: "кг×повт",
  workouts: "шт",
  weight: "кг",
  wellbeing: "1-5",
  habit_rate: "%",
  alcohol_spending: "грн",
  smoking_spending: "грн",
  sleep: "год",
  energy: "1-5",
  eating_out_spending: "грн",
  last_meal_eve: "година доби",
  alcohol_eve: "грн",
};

// ─── Утиліти діапазону/парсингу ──────────────────────────────────────────────

function isoOrUndef(value: unknown): string | undefined {
  const s = String(value ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined;
}

/**
 * Inclusive `[from, to]` day-key window; explicit dates win over period.
 * Кінець за замовчуванням — сьогодні за годинником пристрою (вісь спільна для
 * грошей і решти, межу доби кожної метрики ріже її власний читач).
 */
function resolveRange(
  dateFrom: unknown,
  dateTo: unknown,
  periodDays: unknown,
): { from: string; to: string } {
  const to = isoOrUndef(dateTo) ?? deviceDayKey();
  const explicitFrom = isoOrUndef(dateFrom);
  if (explicitFrom) return { from: explicitFrom, to };
  const raw = Number(periodDays);
  const days =
    Number.isFinite(raw) && raw > 0
      ? Math.min(MAX_PERIOD_DAYS, Math.floor(raw))
      : DEFAULT_PERIOD_DAYS;
  const toMs = Date.parse(`${to}T12:00:00Z`);
  const from = getKyivDayKey(toMs - (days - 1) * DAY_MS);
  return { from, to };
}

// ─── Форматування ────────────────────────────────────────────────────────────

function strength(r: number): string {
  const abs = Math.abs(r);
  const dir = r > 0 ? "прямий" : "зворотній";
  return abs >= 0.7 ? `сильний ${dir}` : `помірний ${dir}`;
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function summariseMetric(
  metric: DailyMetric,
  col: (number | undefined)[],
): string {
  const present = col.filter((v): v is number => v !== undefined);
  if (present.length === 0) return `${metric}: немає даних`;
  const mean = present.reduce((a, b) => a + b, 0) / present.length;
  const mid = Math.floor(present.length / 2);
  let trend = "";
  // Для їжі стрілки немає: вона може показувати зміну повноти журналу.
  if (present.length >= 4 && !isFoodMetric(metric)) {
    const firstHalf = present.slice(0, mid);
    const secondHalf = present.slice(mid);
    const a = firstHalf.reduce((s, v) => s + v, 0) / firstHalf.length;
    const b = secondHalf.reduce((s, v) => s + v, 0) / secondHalf.length;
    trend = b > a ? " ↑" : b < a ? " ↓" : " →";
  }
  return `${metric}: середнє ${formatNumberUk(mean, { maximumFractionDigits: 1 })} ${METRIC_UNIT[metric]} (${present.length} дн)${trend}`;
}

export function formatDailySeries(
  series: DailySeries,
  correlations: PairCorrelation[],
  fill: "zero" | "null",
): string {
  const { days, metrics, raw } = series;
  const lines: string[] = [
    `Ряди метрик ${series.from} – ${series.to} (${days.length} днів; одиниці: ${metrics
      .map((m) => `${m}=${METRIC_UNIT[m]}`)
      .join(", ")})`,
  ];

  // Кореляції — найважливіше, тому першими.
  if (metrics.length >= 2) {
    if (correlations.length === 0) {
      lines.push(
        `Кореляції: недостатньо спільних днів (потрібно ≥${MIN_N} з обома метриками).`,
      );
    } else {
      // Джерело й поріг називаються В САМОМУ тексті блоку навмисно
      // (спека `link-evidence-standard.md`): у системний промпт потрапляють
      // ДВА однаково відформатованих джерела кореляцій - цей живий
      // розрахунок і гейтнутий блок із памʼяті коуча. Без підпису модель не
      // мала як їх розрізнити й зважити.
      lines.push(
        `Кореляції (джерело: розрахунок цього тула просто зараз; рангова кореляція, спільний тренд і сьогоднішній день вилучено; поріг: n ≥ ${MIN_N} спільних днів і r, вищий за поріг для цього n):`,
      );
      for (const c of correlations) {
        if (c.constant.length > 0) {
          lines.push(
            `  ${c.a} ↔ ${c.b}: звʼязок оцінити не можна, n=${c.n}: ${c.constant.join(" і ")} майже без змін на спільних днях`,
          );
          continue;
        }
        if (!pairHolds(c)) {
          lines.push(
            `  ${c.a} ↔ ${c.b}: звʼязок оцінити не можна, n=${c.n}: без днів, де записано мало калорій чи менше трьох типів прийомів, виходить інакше`,
          );
          continue;
        }
        lines.push(
          isNotable(c)
            ? `  ${c.a} ↔ ${c.b}: r=${c.r.toFixed(2)} (n=${c.n}): ${strength(c.r)}`
            : `  ${c.a} ↔ ${c.b}: r=${c.r.toFixed(2)} (n=${c.n}): звʼязку не видно, для ${c.n} днів потрібно від ${correlationNotableR(c.n).toFixed(2)}`,
        );
      }
    }
  }

  if (metrics.some(isFoodMetric)) {
    lines.push(
      "kcal і protein показують записане, про зʼїдене з них не суди: журнал може бути неповним. Кореляції з ними перевірено ще й без днів, де записано мало; порожня клітинка означає, що калорій чи білка того дня не записано.",
    );
  }

  // Підсумки по метриці.
  lines.push("Підсумки:");
  for (const m of metrics) lines.push(`  ${summariseMetric(m, raw[m] ?? [])}`);

  // Таблиця (fill-застосована), обрізана до останніх MAX_TABLE_ROWS днів.
  const start = Math.max(0, days.length - MAX_TABLE_ROWS);
  const shownDays = days.slice(start);
  if (start > 0) {
    lines.push(`Таблиця (останні ${shownDays.length} з ${days.length} днів):`);
  } else {
    lines.push("Таблиця:");
  }
  lines.push(`day,${metrics.join(",")}`);
  for (let i = start; i < days.length; i++) {
    const cells = metrics.map((m) => {
      const v = (raw[m] ?? [])[i];
      if (v === undefined) {
        // Дня без запису їжі нулем не показуємо: людина не голодувала,
        // просто не записала (nutrition §5.2).
        return fill === "zero" && !isFoodMetric(m) ? "0" : "";
      }
      return fmt(v);
    });
    lines.push(`${days[i]},${cells.join(",")}`);
  }

  return lines.join("\n");
}

// ─── Екзекутор ───────────────────────────────────────────────────────────────

function parseMetrics(input: unknown): DailyMetric[] {
  const arr = Array.isArray(input) ? input : [];
  const seen = new Set<DailyMetric>();
  for (const raw of arr) {
    const m = String(raw).trim() as DailyMetric;
    if ((DAILY_SERIES_METRICS as readonly string[]).includes(m)) seen.add(m);
    if (seen.size >= MAX_METRICS) break;
  }
  return [...seen];
}

export function getDailySeries(action: GetDailySeriesAction): string {
  const input = action.input || { metrics: [] };
  const metrics = parseMetrics(input.metrics);
  if (metrics.length === 0) {
    return `Вкажи 1-${MAX_METRICS} метрик зі списку: ${DAILY_SERIES_METRICS.join(", ")}.`;
  }
  const { from, to } = resolveRange(
    input.date_from,
    input.date_to,
    (input as { period_days?: number | string }).period_days,
  );
  const habitId =
    typeof input.habit_id === "string" && input.habit_id.trim()
      ? input.habit_id.trim()
      : undefined;
  const fill: "zero" | "null" = input.fill === "null" ? "null" : "zero";

  const series = buildDailySeries(metrics, {
    from,
    to,
    ...(habitId ? { habitId } : {}),
  });
  const correlations = computePairwiseCorrelations(series);
  return formatDailySeries(series, correlations, fill);
}
