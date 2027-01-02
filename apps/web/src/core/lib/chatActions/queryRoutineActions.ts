import { loadRoutineState } from "../../../modules/routine/lib/routineStorage";
import { getKyivMondayIndex, parseKyivDate } from "@shared/lib/time/kyivTime";
import { formatDayKeyUk } from "@shared/lib/time/dayKeyLabel";
import { clampDays, normalizeText, round } from "./queryArgs";
import type { ChatAction, ChatActionResult } from "./types";
import { MIN_N } from "./crossActions/dailySeries";
import { MIN_GROUP_DAYS } from "./crossActions/dailySeriesStats";
import { compareHabitDays } from "./crossActions/habitComparison";
import {
  deviceDayKey,
  formatNumberUk,
  habitCorrelationMetric,
} from "@sergeant/shared";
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
 * (SQLite-backed, той самий source, що й мутаційний `handleRoutineAction`), а
 * порівняння звички з витратами чи тренуваннями бере ряди `dailySeries.ts`.
 *
 * Реєструється у `hubChatActions.ts` dispatch-chain окремою гілкою, не
 * чіпаючи мутаційний `handleRoutineAction`. Дні рахуються від `Date.now()`
 * (days-ago cutoff). Вікно звичок це день-ключі ПРИСТРОЮ (ADR-0078).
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

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const hi = sorted[mid] ?? 0;
  return sorted.length % 2 ? hi : ((sorted[mid - 1] ?? 0) + hi) / 2;
}

const mean = (values: readonly number[]): number =>
  values.reduce((sum, v) => sum + v, 0) / values.length;

export function habitCorrelation(
  action: HabitCorrelationAction,
): ChatActionResult {
  const filter = normalizeText(action.input.habit);
  const metric = habitCorrelationMetric(action.input.against);
  const days = clampDays(action.input.period_days, 60);
  const { habits, completions, skips } = readRoutine();

  if (habits.length === 0) return "Немає звичок у журналі Рутини.";
  const targets = selectHabits(habits, filter);
  if (targets.length === 0) {
    return `Звичку "${action.input.habit}" не знайдено.`;
  }

  const to = deviceDayKey();
  const c = compareHabitDays(targets, { completions, skips }, metric, {
    from: dateKeyMinusDays(to, days - 1),
    to,
  });
  const note =
    (c.excluded > 0
      ? `\nНе враховано днів без плану, на паузі чи з «не зміг»: ${c.excluded}`
      : "") + "\nСьогодні не враховано: день ще триває";

  const window = `за останні ${days} днів`;
  if (c.doneDays === 0) {
    return `Немає днів із виконанням звички ${window}, нема що порівнювати.${note}`;
  }
  if (c.missedDays === 0) {
    return `Звичка виконувалась в усі заплановані дні ${window}, нема днів без неї для порівняння.${note}`;
  }
  if (c.empty) {
    const what = metric === "workouts" ? "тренування" : "витрати";
    return `Немає даних про ${what} ${window}, порівнювати нема що.${note}`;
  }
  const title = metric === "workouts" ? "Тренування" : "Витрати";
  const head = `${title} ↔ ${scopeLabel(targets)} за ${days} днів:`;
  if (c.verdict === "early") {
    return (
      [
        head,
        `Днів зі звичкою: ${c.done.length}`,
        `Днів без неї: ${c.missed.length}`,
        `Висновок: порівнювати рано. Потрібно щонайменше ${MIN_N} днів разом і ${MIN_GROUP_DAYS} у кожній групі`,
      ].join("\n") + note
    );
  }

  const group = (values: readonly number[]): string =>
    metric === "workouts"
      ? `${formatNumberUk(round(mean(values)))} тренувань/день`
      : `звичайний день ${formatNumberUk(round(median(values)))} грн, середнє ${formatNumberUk(round(mean(values)))} грн`;
  const conclusion = {
    none: "помітної різниці немає, різницю між числами вище може пояснити випадок",
    higher: `у дні зі звичкою ${metric === "workouts" ? "тренувань більше" : "витрат більше"}. Це збіг у записах, не причина`,
    lower: `у дні зі звичкою ${metric === "workouts" ? "тренувань менше" : "витрат менше"}. Це збіг у записах, не причина`,
  }[c.verdict];
  return (
    [
      head,
      `Дні зі звичкою (${c.done.length}): ${group(c.done)}`,
      `Дні без неї (${c.missed.length}): ${group(c.missed)}`,
      `Висновок: ${conclusion}`,
    ].join("\n") + note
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
