import { getTxStatAmount } from "../../../modules/finyk/utils";
import { loadRoutineState } from "../../../modules/routine/lib/routineStorage";
import {
  getKyivDayKey,
  getKyivMondayIndex,
  parseKyivDate,
} from "@shared/lib/time/kyivTime";
import { formatDayKeyUk } from "@shared/lib/time/dayKeyLabel";
import { ls } from "../hubChatUtils";
import { clampDays, normalizeText, round } from "./queryArgs";
import { readFizrukWorkouts } from "./fizrukActions/shared";
import { getVisibleFinykMonoMirrorState } from "../../../modules/finyk/lib/monoMirrorReader";
import { getCachedFinykSqliteState } from "../../../modules/finyk/lib/sqliteReader";
import { buildFinykSpendingUniverse } from "@sergeant/finyk-domain";
import type { ChatAction, ChatActionResult } from "./types";
import {
  deviceDayKey,
  formatNumberUk,
  habitCorrelationMetric,
} from "@sergeant/shared";
import { habitExpectedOn } from "./crossActions/dailySeriesHabits";
import {
  calcRoutinePeriodCompletion,
  dateKeyMinusDays,
  isFlexibleHabit,
  roundedCompletionCounts,
  type Habit,
  type HabitSkip,
} from "@sergeant/routine-domain";

/**
 * Read-only "talk to your data" виконавці для Рутини (PR3 talk-to-your-data).
 * Дзеркало серверних `QUERY_ROUTINE_TOOLS` (`toolDefs/queryRoutine.ts`). Жоден
 * з них НЕ пише — лише читають канонічний стан звичок через `loadRoutineState()`
 * (SQLite-backed, той самий source, що й мутаційний `handleRoutineAction`) і,
 * для кореляцій, журнал тренувань (`readWorkouts`) та банк-кеш транзакцій
 * (`finyk_tx_cache`).
 *
 * Реєструється у `hubChatActions.ts` dispatch-chain окремою гілкою, не
 * чіпаючи мутаційний `handleRoutineAction`. Дні рахуються від `Date.now()`
 * (days-ago cutoff). Вікно звичок і біни тренувань — день-ключі ПРИСТРОЮ
 * (ADR-0078); біни витрат для кореляції поки київські (`getKyivDayKey`).
 */

interface QueryHabitsAction {
  name: "query_habits";
  input: { habit?: string; period_days?: number | string };
}

interface HabitCorrelationAction {
  name: "habit_correlation";
  input: {
    habit?: string;
    against?: string;
    period_days?: number | string;
  };
}

type CorrelationMetric = "spending" | "workouts";

const DAY_MS = 86_400_000;

// Mon-first 0..6 — matches `getKyivMondayIndex` and routine-domain weekday
// indexing. Labels are the Ukrainian short names used across the routine UI.
const WEEKDAY_LABEL_UK: readonly string[] = [
  "Пн",
  "Вт",
  "Ср",
  "Чт",
  "Пт",
  "Сб",
  "Нд",
];

// ─── data source ─────────────────────────────────────────────────────────────

interface RoutineHabit {
  id: string;
  name?: string | undefined;
  emoji?: string | undefined;
  archived?: boolean | undefined;
  paused?: boolean | undefined;
  categoryId?: string | null | undefined;
  tagIds?: string[] | undefined;
}

/**
 * Read-only routine snapshot from the canonical SQLite-backed state.
 *
 * Stage 8 PR #057r-tombstone retired the legacy `hub_routine_v1` LS key — it
 * used to be deleted on boot after a one-time SQLite import
 * (`residualImport.ts`, removed 2026-08 once no pre-beta testers were left
 * with pre-SQLite LS data to migrate) and `saveRoutineState()` (used by the
 * routine write tools) no longer writes it.
 * Reading that key here returned an empty journal in production, so
 * `query_habits` / `habit_correlation` answered "Немає звичок" even for users
 * with habits, and a habit just created via the `create_habit` write tool
 * (which persists through `loadRoutineState`/`saveRoutineState`) was invisible
 * to this read tool. We read `loadRoutineState()` — the same canonical source
 * the routine UI and `handleRoutineAction` use — so reads and writes agree.
 */
function readRoutine(): {
  habits: Habit[];
  completions: Record<string, string[]>;
  skips: Record<string, Record<string, HabitSkip>>;
  categories: { id: string; name: string }[];
  tags: { id: string; name: string }[];
} {
  const state = loadRoutineState();
  const habits = Array.isArray(state.habits) ? state.habits : [];
  const completions =
    state.completions && typeof state.completions === "object"
      ? state.completions
      : {};
  const skips =
    state.skips && typeof state.skips === "object" ? state.skips : {};
  return {
    habits,
    completions,
    skips,
    categories: Array.isArray(state.categories) ? state.categories : [],
    tags: Array.isArray(state.tags) ? state.tags : [],
  };
}

// ─── helpers ────────────────────────────────────────────────────────────────

/** Mon-first weekday index (0=Пн … 6=Нд) for a `YYYY-MM-DD` day key. */
function mondayIndexOfDayKey(dayKey: string): number {
  const date = parseKyivDate(dayKey);
  return date ? getKyivMondayIndex(date) : 0;
}

function activeHabits<T extends RoutineHabit>(habits: T[]): T[] {
  return habits.filter((h) => !h.archived && !h.paused);
}

/**
 * Resolve which habits a query targets: by id, by name substring, or — when
 * no filter is given — all active habits.
 */
function selectHabits<T extends RoutineHabit>(
  habits: T[],
  filter: string,
): T[] {
  if (!filter) return activeHabits(habits);
  const byId = habits.filter((h) => h.id.toLowerCase() === filter);
  if (byId.length > 0) return byId;
  return habits.filter((h) => normalizeText(h.name).includes(filter));
}

/**
 * День-ключі пристрою за останні `days`, сьогодні включно, від нового.
 * ADR-0078: відмітки лежать під ключами ПРИСТРОЮ, тож і вікно теж; київський
 * день після київської півночі вже завтрашній (2026-11-18).
 */
function lastDayKeys(days: number): string[] {
  const today = deviceDayKey();
  const keys: string[] = [];
  for (let i = 0; i < days; i++) {
    keys.push(dateKeyMinusDays(today, i));
  }
  return keys;
}

/**
 * Підпис звички для тексту в чаті.
 *
 * До 2026-08-21 сюди клеївся `h.emoji`. Після переходу Рутини на
 * icon-slug-и (2026-08-03) це поле несе імʼя гліфа, а не емодзі, тож
 * асистент писав «droplet Пити воду». Гліф у текст не клеїться взагалі —
 * у чаті його нема чим намалювати.
 */
function habitLabel(h: RoutineHabit): string {
  return (h.name || h.id).trim();
}

/** Human scope label: single habit by name, else an active-habit count. */
function scopeLabel(targets: RoutineHabit[]): string {
  const only = targets.length === 1 ? targets[0] : undefined;
  return only ? `"${habitLabel(only)}"` : `${targets.length} активних звичок`;
}

// ─── executors ──────────────────────────────────────────────────────────────

export function queryHabits(action: QueryHabitsAction): ChatActionResult {
  const filter = normalizeText(action.input.habit);
  const days = clampDays(action.input.period_days, 30);
  const { habits, completions, skips, categories, tags } = readRoutine();

  if (habits.length === 0) return "Немає звичок у журналі Рутини.";

  const targets = selectHabits(habits, filter);
  if (targets.length === 0) {
    return `Звичку "${action.input.habit}" не знайдено.`;
  }

  const dayKeys = lastDayKeys(days);
  const today = deviceDayKey();
  // Habit-и з розкладом, паузами й `startDate` — той самий конвеєр, що в
  // модулі Рутини (`habit_stats`, Статистика): знаменник = заплановані дні без
  // «не зміг», а не «дні × звички». `RoutineHabit` тут лише вузький вигляд.
  const fullTargets = targets;
  const opts = { pausedFrom: today, todayKey: today, skips };
  const total = calcRoutinePeriodCompletion(
    fullTargets,
    completions,
    dayKeys,
    opts,
  );
  const hasFlexible = fullTargets.some((h) => isFlexibleHabit(h));
  const pct = total.pct;
  const counts = roundedCompletionCounts(total.completed, total.scheduled);

  // Дні тижня й «дні без жодного виконання» — лише за днями, у які щось
  // заплановано. Гнучкі звички не мають «днів»: дробовий знаменник на день
  // нічого не означає, тож у розбивку по днях вони не входять.
  const dayHabits = fullTargets.filter((h) => !isFlexibleHabit(h));
  const doneByWeekday = new Array<number>(7).fill(0);
  const totalByWeekday = new Array<number>(7).fill(0);
  const missedDays: string[] = [];
  for (const dk of dayKeys) {
    const wd = mondayIndexOfDayKey(dk);
    const day = calcRoutinePeriodCompletion(dayHabits, completions, [dk], opts);
    totalByWeekday[wd] = (totalByWeekday[wd] ?? 0) + day.scheduled;
    doneByWeekday[wd] = (doneByWeekday[wd] ?? 0) + day.completed;
    const anyDone = fullTargets.some((h) => completions[h.id]?.includes(dk));
    if (!anyDone && (day.scheduled > 0 || hasFlexible) && missedDays.length < 5)
      missedDays.push(dk);
  }

  // Best / worst weekday by completion rate (only weekdays that occurred).
  const rates = WEEKDAY_LABEL_UK.map((label, i) => {
    const t = totalByWeekday[i] ?? 0;
    const done = doneByWeekday[i] ?? 0;
    return { label, rate: t > 0 ? done / t : null };
  }).filter((r): r is { label: string; rate: number } => r.rate !== null);
  const best = [...rates].sort((a, b) => b.rate - a.rate)[0];
  const worst = [...rates].sort((a, b) => a.rate - b.rate)[0];

  const scope = scopeLabel(targets);

  const lines = [
    `Статистика ${scope} за ${days} днів:`,
    // Гнучкі звички («N разів на тиждень»): лише відсоток, без «N/M»
    // (дробовий знаменник, рішення власника 2026-11-29).
    total.scheduled === 0
      ? "Виконано: у цьому періоді ще нічого не заплановано"
      : hasFlexible
        ? `Виконано: ${formatNumberUk(pct)}%`
        : `Виконано: ${counts.completed}/${counts.scheduled} (${formatNumberUk(pct)}%)`,
  ];
  if (best && worst) {
    lines.push(
      `Найкращий день: ${best.label} (${formatNumberUk(round(best.rate * 100))}%), найгірший: ${worst.label} (${formatNumberUk(round(worst.rate * 100))}%)`,
    );
  }
  const only = targets.length === 1 ? targets[0] : undefined;
  if (only) {
    const catName = categories.find((c) => c.id === only.categoryId)?.name;
    const tagNames = (only.tagIds ?? [])
      .map((id) => tags.find((t) => t.id === id)?.name)
      .filter(Boolean);
    lines.push(
      `Категорія: ${catName ?? "немає"}; теги: ${tagNames.length > 0 ? tagNames.join(", ") : "немає"}`,
    );
  }
  if (missedDays.length > 0) {
    const today = deviceDayKey();
    const labels = missedDays.map((d) =>
      formatDayKeyUk(d, { todayKey: today }),
    );
    lines.push(`Дні без жодного виконання: ${labels.join(", ")}`);
  }
  return lines.join("\n");
}

/** Per-Kyiv-day expense total (грн) from the Mono mirror cache. */
function spendingByDay(days: number): Map<string, number> {
  // Всесвіт витрат — банк + РУЧНІ записи, як вимагає канон finyk §5
  // («банк і ручний світ рівні»).
  //
  // AI-DANGER: до 2026-08-24 тут читалось лише Mono-дзеркало, і для
  // користувача без підключеного банку `habit_correlation` завжди бачив
  // нуль витрат в ОБОХ групах днів. Тул не мовчав — він упевнено відповідав
  // «0 грн/день зі звичкою проти 0 грн/день без неї», модель переказувала це
  // як «звʼязку немає», хоча курований графік на тих самих даних показував
  // r=-0.99 (браузерний QA 2026-08-24, F-10/F-11). Той самий баг уже ловили
  // у `crossActions/dailySeries.ts` (F7 репетиції бета-прогону 2026-08-07) —
  // цей виконавець тоді лишився зі старим всесвітом.
  const txs = buildFinykSpendingUniverse({
    bankTxs: getVisibleFinykMonoMirrorState().transactions,
    manualExpenses: getCachedFinykSqliteState().manualExpenses,
  }).transactions as Array<{
    id: string;
    amount: number;
    time?: number;
  }>;
  const hidden = getCachedFinykSqliteState().hiddenTransactions;
  // eslint-disable-next-line sergeant-design/no-raw-storage-key -- tx splits are a per-tx user annotation; no SQLite canon yet.
  const txSplits = ls<Record<string, unknown>>("finyk_tx_splits", {});
  const byDay = new Map<string, number>();
  const cutoffTs = (Date.now() - days * DAY_MS) / 1000;
  for (const t of txs) {
    if (hidden.includes(t.id || "")) continue;
    if ((t.time || 0) < cutoffTs) continue;
    if (t.amount >= 0) continue; // expenses only (negative amounts)
    const dk = getKyivDayKey((t.time || 0) * 1000);
    const spent = getTxStatAmount(t, txSplits);
    byDay.set(dk, (byDay.get(dk) ?? 0) + spent);
  }
  return byDay;
}

/** Завершені тренування по днях ПРИСТРОЮ (особиста сутність, ADR-0078). */
function workoutsByDay(days: number): Map<string, number> {
  const byDay = new Map<string, number>();
  const cutoff = Date.now() - days * DAY_MS;
  for (const w of readFizrukWorkouts()) {
    if (!w.endedAt) continue;
    const ts = new Date(w.startedAt).getTime();
    if (!Number.isFinite(ts) || ts < cutoff) continue;
    const dk = deviceDayKey(ts);
    byDay.set(dk, (byDay.get(dk) ?? 0) + 1);
  }
  return byDay;
}

export function habitCorrelation(
  action: HabitCorrelationAction,
): ChatActionResult {
  const filter = normalizeText(action.input.habit);
  const metric: CorrelationMetric = habitCorrelationMetric(
    action.input.against,
  );
  const days = clampDays(action.input.period_days, 60);
  const { habits, completions, skips } = readRoutine();

  if (habits.length === 0) return "Немає звичок у журналі Рутини.";
  const targets = selectHabits(habits, filter);
  if (targets.length === 0) {
    return `Звичку "${action.input.habit}" не знайдено.`;
  }
  const targetIds = new Set(targets.map((h) => h.id));

  const dayKeys = lastDayKeys(days);
  const metricByDay =
    metric === "workouts" ? workoutsByDay(days) : spendingByDay(days);

  let withSum = 0;
  let withCount = 0;
  let withoutSum = 0;
  let withoutCount = 0;
  let excludedCount = 0;

  for (const dk of dayKeys) {
    const habitDone = [...targetIds].some((id) => {
      const list = completions[id];
      return Array.isArray(list) && list.includes(dk);
    });
    const value = metricByDay.get(dk) ?? 0;
    if (habitDone) {
      withSum += value;
      withCount += 1;
    } else if (
      !targets.some((h) => habitExpectedOn(h, dk, skips, completions))
    ) {
      // День без плану, на паузі чи з «не зміг» не є днем «без звички»
      // (рішення власника 2026-12-26, той самий відсів, що у «Звʼязках»).
      excludedCount += 1;
    } else {
      withoutSum += value;
      withoutCount += 1;
    }
  }

  const excluded =
    excludedCount > 0
      ? `\nНе враховано днів без плану, на паузі чи з «не зміг»: ${excludedCount}`
      : "";

  if (withCount === 0) {
    return `Немає днів із виконанням звички за останні ${days} днів, нема що корелювати.${excluded}`;
  }
  if (withoutCount === 0) {
    return `Звичка виконувалась в усі заплановані дні за останні ${days} днів, нема днів без неї для порівняння.${excluded}`;
  }

  // Порожній всесвіт метрики — це «нема даних», а не «різниці нема». Без
  // цієї гілки тул повертав «0 грн/день проти 0 грн/день, різниця 0%», і
  // модель переказувала це як упевнене «звʼязку немає» (QA F-10).
  if (withSum === 0 && withoutSum === 0) {
    const what = metric === "workouts" ? "тренування" : "витрати";
    return `Немає даних про ${what} за останні ${days} днів, порівнювати нема що.${excluded}`;
  }

  const withAvg = withSum / withCount;
  const withoutAvg = withoutSum / withoutCount;
  const unit = metric === "workouts" ? "тренувань/день" : "грн/день";
  const metricTitle = metric === "workouts" ? "Тренування" : "Витрати";
  const delta = withAvg - withoutAvg;
  const pct = withoutAvg !== 0 ? (delta / withoutAvg) * 100 : 0;
  const sign = (n: number): string => (n >= 0 ? "+" : "");
  const scope = scopeLabel(targets);

  return (
    [
      `${metricTitle} ↔ ${scope} за ${days} днів:`,
      `Дні зі звичкою (${withCount}): ${formatNumberUk(round(withAvg))} ${unit}`,
      `Дні без неї (${withoutCount}): ${formatNumberUk(round(withoutAvg))} ${unit}`,
      `Різниця: ${sign(delta)}${formatNumberUk(round(delta))} ${unit} (${sign(pct)}${formatNumberUk(pct, { maximumFractionDigits: 1 })}%)`,
    ].join("\n") + excluded
  );
}

/**
 * Доменний router для read-only routine query-tools. Повертає `undefined` для
 * нерелевантних дій, щоб `hubChatActions.dispatch` пішов далі по ланцюгу.
 */
export function handleQueryRoutineAction(
  action: ChatAction,
): ChatActionResult | undefined {
  switch (action.name) {
    case "query_habits":
      return queryHabits(action as QueryHabitsAction);
    case "habit_correlation":
      return habitCorrelation(action as HabitCorrelationAction);
    default:
      return undefined;
  }
}
