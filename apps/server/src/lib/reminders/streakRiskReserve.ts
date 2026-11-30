/**
 * Рішення «берегти слот» кроку «Серія під загрозою» (`./streakRiskSweep.ts`):
 * усе, що читає БД для оцінки, скільки push-ів основний прохід ще надішле
 * людині сьогодні. Чиста арифметика оцінки живе в `./streakRisk.ts`.
 */

import type { Pool } from "pg";

import { isFlexibleHabit, type Habit } from "@sergeant/routine-domain";

import { runWithBypassContext } from "../../dbContext.js";
import { logger, serializeError } from "../../obs/logger.js";
import { budgetSlotKey } from "./budget.js";
import type { NutritionPrefsRow } from "./due.js";
import { selectNudgeCandidates, type NudgeCandidate } from "./nudge.js";
import { loadSentReminderKeys } from "./streakRiskDb.js";
import {
  laterReminderPushes,
  otherModuleReasons,
  plannedReasonsOfDay,
  remainingBudgetSlots,
  shouldReserveForHabits,
  type PlannedReason,
} from "./streakRisk.js";
import type { QuietWindow } from "./time.js";
import type { UserClock } from "./userClock.js";
import {
  isHabitRowSchedulable,
  loadCompleted,
  loadFizrukPlans,
  loadNutritionCandidates,
  loadSkipped,
  loadWeekCompletions,
  toFizrukCandidates,
  toHabit,
  warnPoisonedHabitOnce,
  type FizrukPlanDbRow,
  type RoutineHabitDbRow,
} from "./sweep.js";

/** Людина, для якої читаємо дані «що ще нагадає основний прохід». */
export interface ReserveUser {
  userId: string;
  dayKey: string;
  /** Поточна хвилина людини: слоти до неї прохід уже відпрацював. */
  hm: string;
  cap: number;
  quiet: QuietWindow | null;
}

/** Ледача завантажувалка: результат запам'ятовується, збій ні. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let cached: Promise<T> | null = null;
  return () => {
    if (!cached) {
      cached = load().catch((err: unknown) => {
        cached = null;
        throw err;
      });
    }
    return cached;
  };
}

/**
 * Дані інших модулів, які основний прохід кладе в план людини: Фізрук,
 * Харчування, нудж Сержанта. Ті самі завантажувачі, що в `runReminderSweep`
 * (вони глобальні, без фільтра за людиною), тож читаються ЛЕДАЧЕ і раз на
 * тік: не на пачку й не на людину, а лише коли зведення справді дійшло до
 * рішення про слот.
 */
export interface ReserveSources {
  fizrukPlans: () => Promise<FizrukPlanDbRow[]>;
  nutrition: () => Promise<NutritionPrefsRow[]>;
  nudges: () => Promise<NudgeCandidate[]>;
}

export function createReserveSources(pool: Pool, now: Date): ReserveSources {
  return {
    fizrukPlans: once(() => loadFizrukPlans(pool)),
    nutrition: once(() => loadNutritionCandidates(pool)),
    // Як у проході: `sergeant_nudge_cache` читається без `app.user_id`.
    nudges: once(() =>
      runWithBypassContext(pool, (client) =>
        selectNudgeCandidates(client, now),
      ),
    ),
  };
}

/** Усе, що читає розрахунок «берегти слот» для пачки людей. */
export interface ReserveData {
  /** Звички з будь-яким нагадуванням (разом із гнучкими й разовими). */
  habits: Map<string, Habit[]>;
  /** Приводи Фізрука, Харчування й нуджа на добу людини. */
  others: Map<string, PlannedReason[]>;
  completed: Map<string, Set<string>>;
  skipped: Map<string, Set<string>>;
  week: Map<string, Map<string, string[]>>;
  /** `userId|ключ` слотів стелі, які вже зайняті сьогодні. */
  takenSlots: Set<string>;
  /** `userId -> ключі приводів плану, уже надісланих сьогодні`. */
  sentKeys: Map<string, Set<string>>;
  /** Люди, у яких на добу є хоч один привід будь-якого модуля. */
  active: Set<string>;
}

/**
 * Звички людей з нагадуваннями: той самий відбір, що в основному проході
 * (`loadRoutineCandidates`), але без фільтра підписки (кандидати зведення
 * вже мають куди слати). Окремо від `loadHabits`: той навмисно не бере
 * гнучкі й разові звички, а нагадування вони слати вміють.
 *
 * Умова «є нагадування»: непорожній `reminder_times` або непорожній
 * `time_of_day` (легасі-форма, яку читає `normalizeReminderTimes`). Колонка
 * `time_of_day` NOT NULL DEFAULT '' (міграція 050), тож `IS NOT NULL` була б
 * завжди істинною й нічого не відсікала.
 */
async function loadReminderHabits(
  pool: Pool,
  userIds: readonly string[],
): Promise<Map<string, Habit[]>> {
  const { rows } = await pool.query<RoutineHabitDbRow>(
    `SELECT t.user_id, t.id, t.name, t.emoji, t.archived, t.paused,
            t.pause_intervals, t.recurrence, t.start_date, t.end_date,
            t.time_of_day, t.reminder_times, t.weekdays,
            t.weekly_target_history, NULL::text AS privacy
       FROM routine_habits t
      WHERE t.user_id = ANY($1)
        AND t.deleted_at IS NULL
        AND t.archived = false
        AND (t.reminder_times <> '[]'::jsonb
             OR COALESCE(t.time_of_day, '') <> '')`,
    [userIds],
  );
  const out = new Map<string, Habit[]>();
  for (const row of rows) {
    if (!isHabitRowSchedulable(row)) {
      warnPoisonedHabitOnce(row);
      continue;
    }
    const list = out.get(row.user_id);
    if (list) list.push(toHabit(row));
    else out.set(row.user_id, [toHabit(row)]);
  }
  return out;
}

/** Злити результати окремих доб (людина лежить рівно в одній групі). */
function mergeMaps<T>(parts: readonly Map<string, T>[]): Map<string, T> {
  return new Map(parts.flatMap((part) => [...part]));
}

/**
 * Прочитати джерело іншого модуля. Збій одного джерела не блокує решту:
 * без нього оцінка бачить менше приводів (поведінка як до правила для цього
 * модуля), у лог лише назва джерела без даних людей.
 */
async function readSource<T>(
  name: string,
  load: () => Promise<T[]>,
): Promise<T[]> {
  try {
    return await load();
  } catch (err) {
    logger.warn({
      msg: "routine_streak_risk_reserve_source_failed",
      source: name,
      err: serializeError(err, { includeStack: false }),
    });
    return [];
  }
}

/** Приводи Фізрука, Харчування й нуджа людей пачки (`userId -> приводи`). */
async function loadOtherReasons(
  users: readonly ReserveUser[],
  now: Date,
  sources: ReserveSources,
): Promise<Map<string, PlannedReason[]>> {
  const byId = new Map(users.map((u) => [u.userId, u]));
  const [plans, nutrition, nudges] = await Promise.all([
    readSource("fizruk", sources.fizrukPlans),
    readSource("nutrition", sources.nutrition),
    readSource("nudge", sources.nudges),
  ]);
  const fizruk = new Map(
    toFizrukCandidates(
      plans.filter((r) => byId.has(r.user_id)),
      (id) => byId.get(id)?.dayKey ?? "",
    ).map((r) => [r.userId, r]),
  );
  const nutr = new Map(
    nutrition.filter((r) => byId.has(r.userId)).map((r) => [r.userId, r]),
  );
  const nudge = new Map(
    nudges.filter((r) => byId.has(r.userId)).map((r) => [r.userId, r]),
  );
  const out = new Map<string, PlannedReason[]>();
  for (const u of users) {
    const reasons = otherModuleReasons({
      fizruk: fizruk.get(u.userId),
      nutrition: nutr.get(u.userId),
      nudge: nudge.get(u.userId),
      dayKey: u.dayKey,
      quiet: u.quiet,
      now,
    });
    if (reasons.length > 0) out.set(u.userId, reasons);
  }
  return out;
}

/**
 * Дані для рішення «берегти слот» пачці людей. Кількість запитів НЕ залежить
 * від числа людей: звички (1), журнал (1: зайняті слоти стелі разом із
 * ключами вже надісланих приводів доби; лише коли в когось є приводи), а відмітки,
 * «не зміг» і тиждень гнучких звичок по одному запиту на кожну різну добу
 * пристрою в пачці (на практиці 1-2); тиждень лише коли є гнучкі звички.
 * Фізрук, Харчування й нудж читаються раз на тік (`ReserveSources`). Люди без
 * жодних приводів далі запитів не викликають.
 */
export async function loadReserveData(
  pool: Pool,
  users: readonly ReserveUser[],
  now: Date,
  sources: ReserveSources,
): Promise<ReserveData> {
  const userIds = users.map((u) => u.userId);
  const habits = await loadReminderHabits(pool, userIds);
  const others = await loadOtherReasons(users, now, sources);
  // Далі лише люди, яким справді є що берегти: хоч один привід будь-якого
  // модуля. Решта запитів не викликає.
  const active = new Set(
    users
      .filter((u) => habits.has(u.userId) || others.has(u.userId))
      .map((u) => u.userId),
  );
  const activeUsers = users.filter((u) => active.has(u.userId));
  const withHabits = activeUsers.filter((u) => habits.has(u.userId));

  const byDay = new Map<string, string[]>();
  for (const u of withHabits) {
    const list = byDay.get(u.dayKey);
    if (list) list.push(u.userId);
    else byDay.set(u.dayKey, [u.userId]);
  }
  const allHabits = (ids: readonly string[]): Habit[] =>
    ids.flatMap((id) => habits.get(id) ?? []);
  const days = [...byDay];
  const [completed, skipped, week] = await Promise.all([
    Promise.all(days.map(([dk, ids]) => loadCompleted(pool, ids, dk))),
    Promise.all(
      days.map(([dk, ids]) =>
        loadSkipped(
          pool,
          ids,
          allHabits(ids).map((h) => h.id),
          dk,
        ),
      ),
    ),
    Promise.all(
      days.map(([dk, ids]) =>
        loadWeekCompletions(
          pool,
          ids,
          allHabits(ids)
            .filter(isFlexibleHabit)
            .map((h) => h.id),
          dk,
        ),
      ),
    ),
  ]);
  const weekByUser = mergeMaps(week);

  // Один запит до журналу: слоти стелі й ключі всіх приводів плану (привід
  // міг бути надісланий, наприклад до зсуву плану: тоді слот йому не потрібен).
  const slotPairs = activeUsers.flatMap((u) =>
    Array.from({ length: Math.max(0, u.cap) }, (_, i) => ({
      userId: u.userId,
      key: budgetSlotKey(u.dayKey, i + 1),
    })),
  );
  const reasonPairs = activeUsers.flatMap((u) => {
    try {
      return plannedReasonsOfDay({
        habits: habits.get(u.userId) ?? [],
        dayKey: u.dayKey,
        weekCompletionsByHabitId: weekByUser.get(u.userId) ?? new Map(),
        others: others.get(u.userId) ?? [],
      }).map((r) => ({ userId: u.userId, key: r.dedupKey }));
    } catch {
      // Отруєний розклад однієї людини: оцінка для неї впаде нижче й дасть 0.
      return [];
    }
  });
  const logKeys = await loadSentReminderKeys(pool, [
    ...slotPairs,
    ...reasonPairs,
  ]);
  const sentKeys = new Map<string, Set<string>>();
  for (const { userId, key } of reasonPairs) {
    if (!logKeys.has(`${userId}|${key}`)) continue;
    let set = sentKeys.get(userId);
    if (!set) sentKeys.set(userId, (set = new Set()));
    set.add(key);
  }
  return {
    habits,
    others,
    completed: mergeMaps(completed),
    skipped: mergeMaps(skipped),
    week: weekByUser,
    takenSlots: logKeys,
    sentKeys,
    active,
  };
}

/**
 * Хто з людей пачки має зберегти слот стелі нагадуванням (рішення власника
 * 2026-11-29: власні нагадування мають пріоритет над зведенням; поширено на
 * всі модулі, бо прохід шле їх із тієї самої стелі). Збій читання не блокує
 * зведення: поведінка тоді як до правила, у лог лише попередження без даних
 * людей.
 */
export async function reservedForHabits(
  pool: Pool,
  users: readonly (UserClock & { userId: string })[],
  now: Date = new Date(),
  sources: ReserveSources = createReserveSources(pool, now),
): Promise<Set<string>> {
  const out = new Set<string>();
  if (users.length === 0) return out;
  try {
    const data = await loadReserveData(pool, users, now, sources);
    for (const { userId, dayKey, hm, cap, quiet } of users) {
      if (!data.active.has(userId)) continue;
      const remaining = remainingBudgetSlots(
        userId,
        dayKey,
        cap,
        data.takenSlots,
      );
      // Немає вільного слота: далі це `cap_exhausted`, звичкам нічого берегти.
      if (remaining <= 0) continue;
      let later = 0;
      try {
        later = laterReminderPushes({
          habits: data.habits.get(userId) ?? [],
          dayKey,
          hm,
          cap,
          quiet,
          completedHabitIds: data.completed.get(userId) ?? new Set(),
          skippedHabitIds: data.skipped.get(userId) ?? new Set(),
          weekCompletionsByHabitId: data.week.get(userId) ?? new Map(),
          others: data.others.get(userId) ?? [],
          sentKeys: data.sentKeys.get(userId) ?? new Set(),
        });
      } catch (err) {
        // Отруєний розклад однієї людини не блокує її зведення.
        logger.warn({
          msg: "routine_streak_risk_reserve_user_failed",
          err: serializeError(err, { includeStack: false }),
        });
      }
      if (shouldReserveForHabits(remaining, later)) out.add(userId);
    }
  } catch (err) {
    logger.warn({
      msg: "routine_streak_risk_reserve_failed",
      err: serializeError(err, { includeStack: false }),
    });
  }
  return out;
}
