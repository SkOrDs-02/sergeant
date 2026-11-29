/**
 * Крок проходу нагадувань: push «Серія під загрозою» при закритому застосунку.
 *
 * Рішення власника 2026-11-29 (канон `routine.md` § Журнал рішень): вечірнє
 * попередження, яке вкладка показує сама (`streakAtRiskNotify.ts`), тепер
 * дублює сервер, щоб воно приходило й тоді, коли застосунок закритий.
 *
 * Кличе планувальник (`./scheduler.ts`) ПІСЛЯ `runReminderSweep` і push
 * Фініка. Порядок важливий для стелі: нагадування звичок цієї хвилини вже
 * застовпили свої слоти `push_daily_cap`, тож зведенню дістається те, що
 * лишилось, а не навпаки (пріоритет рішення власника).
 *
 * ── Правило часу ────────────────────────────────────────────────────────
 *
 * 20:00 за годинником ПРИСТРОЮ людини (`user_preferences.time_zone`,
 * ADR-0078), день для вибірки теж її (`clock.dayKey`). Вікно довибору
 * [20:00, 20:15]: якщо хвилину 20:00 пропущено (рестарт, збій), наступна
 * хвилина вікна наздожене. Історію читаємо рівно ОДИН раз на людину за добу:
 * після оцінки ключ дня застовплено в `push_reminder_log`, а наступні
 * хвилини вікна відсіює дешевий пакетний запит ключів до читання історії.
 *
 * ── Ідемпотентність ─────────────────────────────────────────────────────
 *
 * Ключ дедупу = `routine_notify_streak_risk_<день>`, той самий рядок, що
 * `Notification.tag` вкладки (`streakAtRiskNotifyKey`), тож в ОС сповіщення
 * вкладки і push склеюються. Claim-before-send, як у решти проходу:
 * `INSERT ... ON CONFLICT DO NOTHING`, виграв лише один процес. Окремого
 * advisory-lock прохід нагадувань не має і тут не потрібен: другу репліку
 * відсікає саме claim.
 *
 * ── Стеля й тихі години ─────────────────────────────────────────────────
 *
 * Push займає слот спільної стелі (`claimBudgetSlot`). Слота немає: ключ дня
 * лишається зайнятим, push не йде, зведення цього дня не буде (відповідь
 * власника). Тихі години людини глушать push зовсім, без відкладення:
 * 20:00 людини в її тихих годинах означає, що вона сама так обрала.
 *
 * Hard Rule #21: у лог і метрики не йдуть назви звичок і тексти; userId лише
 * у попередженні про збій, як у сусідніх логах цього каталогу.
 */

import type { Pool } from "pg";

import {
  isStreakAtRiskAlertActive,
  parseHabitSkipKey,
  streakAtRiskNotificationContent,
  streakAtRiskNotifyKey,
  STREAK_AT_RISK_HM,
  STREAK_AT_RISK_URL,
  type Habit,
  type HabitSkip,
  type RoutinePrefs,
  type SkipReason,
  type StreakAtRisk,
} from "@sergeant/routine-domain";

import { env } from "../../env/env.js";
import { logger, serializeError } from "../../obs/logger.js";
import { routineStreakRiskPushTotal } from "../../obs/metrics.js";
import { sendToUserQuietly } from "../../push/send.js";
import { claimBudgetSlot } from "./budgetSlots.js";
import {
  isHabitRowSchedulable,
  toHabit,
  warnPoisonedHabitOnce,
  type RoutineHabitDbRow,
} from "./sweep.js";
import {
  habitIdsNeedingFullHistory,
  inStreakRiskWindow,
  lookbackStartKey,
  notAfter,
  streaksAtRiskFor,
  withoutRecentOwnReminders,
  type FullHistory,
  type UserStreakHistory,
} from "./streakRisk.js";
import { hmToMinute, isInQuietWindow } from "./time.js";
import {
  userClockFromRow,
  type UserClock,
  type UserClockRow,
} from "./userClock.js";

/** Скільки людей відправляємо одночасно (як `SEND_CONCURRENCY` проходу). */
const SEND_CONCURRENCY = 10;

export type StreakRiskOutcome =
  | "sent"
  | "nobody"
  | "cap_exhausted"
  | "quiet_hours"
  | "no_target"
  | "deduped"
  | "error";

export interface StreakRiskSweepResult {
  /** Скільки людей потрапило у вікно 20:00-20:15 цього проходу. */
  inWindow: number;
  /** Скільки з них оцінено (історію прочитано). */
  evaluated: number;
  sent: number;
}

function count(outcome: StreakRiskOutcome): void {
  try {
    routineStreakRiskPushTotal.inc({ outcome });
  } catch {
    /* метрика ніколи не ламає прохід */
  }
}

interface CandidateRow extends UserClockRow {
  user_id: string;
  reminders_enabled: string | null;
  risk_enabled: string | null;
  privacy: string | null;
  has_target: boolean;
}

interface Candidate {
  userId: string;
  clock: UserClock;
  privacyMinimal: boolean;
}

/**
 * Люди з увімкненими нагадуваннями й тумблером зведення, у яких є хоч одна
 * активна звичка. `has_target` не фільтр, а колонка: «немає підписки» має
 * лишитись видимою причиною в метриці.
 */
async function loadCandidates(pool: Pool): Promise<CandidateRow[]> {
  const { rows } = await pool.query<CandidateRow>(
    `SELECT p.user_id,
            p.data->>'routineRemindersEnabled' AS reminders_enabled,
            p.data->>'routineStreakAtRiskEnabled' AS risk_enabled,
            p.data->>'routineReminderPrivacy' AS privacy,
            u.push_daily_cap, u.time_zone, u.quiet_hours_enabled,
            u.quiet_hours_start_min, u.quiet_hours_end_min,
            (EXISTS (SELECT 1 FROM push_subscriptions s
                      WHERE s.user_id = p.user_id AND s.deleted_at IS NULL)
             OR EXISTS (SELECT 1 FROM push_devices d
                         WHERE d.user_id = p.user_id AND d.deleted_at IS NULL)
            ) AS has_target
       FROM routine_prefs p
       LEFT JOIN user_preferences u ON u.user_id = p.user_id
      WHERE (p.data->>'routineRemindersEnabled') = 'true'
        AND COALESCE(p.data->>'routineStreakAtRiskEnabled', 'true') <> 'false'
        AND EXISTS (SELECT 1 FROM routine_habits h
                     WHERE h.user_id = p.user_id AND h.deleted_at IS NULL
                       AND h.archived = false)`,
  );
  return rows;
}

/** Ті з `keys`, що вже застовплені: дешевий пакетний пошук за PK журналу. */
async function loadClaimedKeys(
  pool: Pool,
  candidates: readonly Candidate[],
): Promise<Set<string>> {
  const { rows } = await pool.query<{ user_id: string }>(
    `SELECT user_id
       FROM push_reminder_log
      WHERE (user_id, dedup_key) IN (
        SELECT * FROM unnest($1::text[], $2::text[]))`,
    [
      candidates.map((c) => c.userId),
      candidates.map((c) => streakAtRiskNotifyKey(c.clock.dayKey)),
    ],
  );
  return new Set(rows.map((r) => r.user_id));
}

/** Активні денні звички людей (не flexible, не once, не архівні). */
async function loadHabits(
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
        AND COALESCE(t.recurrence, 'daily') NOT IN ('flexible', 'once')`,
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

/** Остання подія дня виграє; `undone` знімає відмітку (як у `loadCompleted`). */
async function loadCompletions(
  pool: Pool,
  userIds: readonly string[],
  habitIds: readonly string[],
  fromKey: string,
): Promise<Map<string, Record<string, string[]>>> {
  const out = new Map<string, Record<string, string[]>>();
  if (userIds.length === 0 || habitIds.length === 0) return out;
  const { rows } = await pool.query<{
    user_id: string;
    habit_id: string;
    date_key: string;
    state: string;
  }>(
    `SELECT DISTINCT ON (user_id, habit_id, date_key)
            user_id, habit_id, date_key, state
       FROM routine_completion_events
      WHERE user_id = ANY($1) AND habit_id = ANY($2) AND date_key >= $3
      ORDER BY user_id, habit_id, date_key, occurred_at DESC`,
    [userIds, habitIds, fromKey],
  );
  for (const row of rows) {
    if (row.state === "undone") continue;
    let byHabit = out.get(row.user_id);
    if (!byHabit) out.set(row.user_id, (byHabit = {}));
    (byHabit[row.habit_id] ??= []).push(row.date_key);
  }
  return out;
}

const SKIP_REASONS: ReadonlySet<string> = new Set([
  "sick",
  "travel",
  "busy",
  "rest",
  "other",
]);

/**
 * Усі активні «не зміг» людей. Без обмеження за датою: рядків мало (це
 * свідома заява користувача), а повна історія пропусків потрібна точному
 * розрахунку серії (`skip` скидає лічильник мовчазних пропусків).
 */
async function loadSkips(
  pool: Pool,
  userIds: readonly string[],
): Promise<Map<string, Record<string, Record<string, HabitSkip>>>> {
  const out = new Map<string, Record<string, Record<string, HabitSkip>>>();
  const { rows } = await pool.query<{
    user_id: string;
    skip_key: string;
    reason: string;
    at: Date | string;
  }>(
    `SELECT user_id, skip_key, reason, "at"
       FROM routine_habit_skips
      WHERE user_id = ANY($1) AND deleted_at IS NULL`,
    [userIds],
  );
  for (const row of rows) {
    const parsed = parseHabitSkipKey(row.skip_key);
    if (!parsed) continue;
    const at = row.at instanceof Date ? row.at.toISOString() : String(row.at);
    const reason = (
      SKIP_REASONS.has(row.reason) ? row.reason : "other"
    ) as SkipReason;
    let byHabit = out.get(row.user_id);
    if (!byHabit) out.set(row.user_id, (byHabit = {}));
    (byHabit[parsed.habitId] ??= {})[parsed.dateKey] = { reason, at };
  }
  return out;
}

/** Застовпити ключ дня. `true`: цей процес виграв. */
async function claimKey(
  pool: Pool,
  userId: string,
  dayKey: string,
): Promise<boolean> {
  const { rowCount } = await pool.query(
    `INSERT INTO push_reminder_log (user_id, dedup_key, module, day_key)
          VALUES ($1, $2, 'routine', $3)
     ON CONFLICT (user_id, dedup_key) DO NOTHING`,
    [userId, streakAtRiskNotifyKey(dayKey), dayKey],
  );
  return (rowCount ?? 0) > 0;
}

function toCandidate(
  row: CandidateRow,
  now: Date,
  lastSweepAt: Date | null,
): Candidate | null {
  const prefs = {
    routineRemindersEnabled: row.reminders_enabled === "true",
    ...(row.risk_enabled === null
      ? {}
      : { routineStreakAtRiskEnabled: row.risk_enabled !== "false" }),
  } as RoutinePrefs;
  if (!isStreakAtRiskAlertActive(prefs)) return null;
  return {
    userId: row.user_id,
    clock: userClockFromRow(row, now, lastSweepAt),
    privacyMinimal: row.privacy === "minimal",
  };
}

interface Pending {
  userId: string;
  tag: string;
  title: string;
  body: string;
}

/**
 * Один прохід кроку. Збій однієї людини не зупиняє решту; збій усього
 * кроку лише логується: основний прохід нагадувань уже відпрацював.
 */
export async function runStreakRiskPushSweep(
  pool: Pool,
  now: Date,
  lastSweepAt: Date | null,
  opts: { enabled?: boolean } = {},
): Promise<StreakRiskSweepResult> {
  const result: StreakRiskSweepResult = { inWindow: 0, evaluated: 0, sent: 0 };
  if (!(opts.enabled ?? env.ROUTINE_STREAK_RISK_PUSH_ENABLED)) return result;
  try {
    const rows = await loadCandidates(pool);
    // Фільтр вікна й тихих годин у JS: годинники різні, SQL їх не знає.
    const inWindow: Candidate[] = [];
    for (const row of rows) {
      const c = toCandidate(row, now, lastSweepAt);
      if (!c || !inStreakRiskWindow(c.clock.hm)) continue;
      result.inWindow++;
      // Причини мовчання рахуємо лише в першу хвилину вікна: ці люди ключа не
      // застовплюють, тож їх бачить кожна хвилина вікна, і лічильник
      // роздувся б у ~16 разів.
      const first = c.clock.hm === STREAK_AT_RISK_HM;
      if (!row.has_target) {
        if (first) count("no_target");
        continue;
      }
      const { quiet, hm } = c.clock;
      if (
        quiet &&
        isInQuietWindow(hmToMinute(hm), { enabled: true, ...quiet })
      ) {
        if (first) count("quiet_hours");
        continue;
      }
      inWindow.push(c);
    }
    if (inWindow.length === 0) return result;

    const claimed = await loadClaimedKeys(pool, inWindow);
    const fresh = inWindow.filter((c) => !claimed.has(c.userId));
    if (fresh.length === 0) return result;

    const pending = await evaluate(pool, fresh, result);
    for (let i = 0; i < pending.length; i += SEND_CONCURRENCY) {
      await Promise.all(
        pending.slice(i, i + SEND_CONCURRENCY).map((p) =>
          sendToUserQuietly(
            p.userId,
            {
              title: p.title,
              body: p.body,
              tag: p.tag,
              url: STREAK_AT_RISK_URL,
              data: { module: "routine" },
            },
            { module: "routine" },
          ),
        ),
      );
    }
    result.sent = pending.length;
    if (result.evaluated > 0) {
      logger.info({
        msg: "routine_streak_risk_sweep",
        inWindow: result.inWindow,
        evaluated: result.evaluated,
        sent: result.sent,
      });
    }
  } catch (err) {
    count("error");
    logger.warn({
      msg: "routine_streak_risk_sweep_failed",
      err: serializeError(err, { includeStack: false }),
    });
  }
  return result;
}

/**
 * Прочитати історію пакетно (один запит на вид даних на ВЕСЬ прохід, не по
 * людині), порахувати вибірку, застовпити ключ і слот. Повертає готові до
 * відправки сповіщення.
 */
async function evaluate(
  pool: Pool,
  fresh: readonly Candidate[],
  result: StreakRiskSweepResult,
): Promise<Pending[]> {
  const userIds = fresh.map((c) => c.userId);
  const [habitsByUser, skipsByUser] = await Promise.all([
    loadHabits(pool, userIds),
    loadSkips(pool, userIds),
  ]);
  const habitIds = [
    ...new Set([...habitsByUser.values()].flatMap((hs) => hs.map((h) => h.id))),
  ];
  // Нижня межа одна на всіх: найраніша доба серед людей проходу (різниця
  // поясів дає зайву добу в когось, що безпечно).
  const fromKey = fresh
    .map((c) => lookbackStartKey(c.clock.dayKey))
    .reduce((a, b) => (a < b ? a : b));
  const completionsByUser = await loadCompletions(
    pool,
    userIds,
    habitIds,
    fromKey,
  );

  const histories = new Map<string, UserStreakHistory>();
  const escalate = new Map<string, string[]>();
  for (const c of fresh) {
    const completions: Record<string, string[]> = {};
    for (const [id, keys] of Object.entries(
      completionsByUser.get(c.userId) ?? {},
    )) {
      completions[id] = notAfter(keys, c.clock.dayKey);
    }
    const history: UserStreakHistory = {
      todayKey: c.clock.dayKey,
      habits: habitsByUser.get(c.userId) ?? [],
      completions,
      skips: skipsByUser.get(c.userId) ?? {},
    };
    histories.set(c.userId, history);
    const ids = habitIdsNeedingFullHistory(history);
    if (ids.length > 0) escalate.set(c.userId, ids);
  }

  // Другий рівень: повна історія лише звичок, чия серія могла дійти до краю.
  const fullByUser = new Map<string, FullHistory>();
  if (escalate.size > 0) {
    const ids = [...new Set([...escalate.values()].flat())];
    const full = await loadCompletions(
      pool,
      [...escalate.keys()],
      ids,
      "0000-01-01",
    );
    for (const [userId, habits] of escalate) {
      const history = histories.get(userId)!;
      const completions: Record<string, string[]> = {};
      for (const id of habits) {
        completions[id] = notAfter(
          full.get(userId)?.[id] ?? [],
          history.todayKey,
        );
      }
      fullByUser.set(userId, { completions, skips: {} });
    }
  }

  const pending: Pending[] = [];
  for (const c of fresh) {
    try {
      const items = risksOf(c, histories.get(c.userId)!, fullByUser);
      const outcome = await decide(pool, c, items.length > 0);
      result.evaluated++;
      if (outcome === "sent") {
        // Текст складається тут, де відомі назви; у лог він не потрапляє.
        pending.push(buildPending(c, items));
      }
      count(outcome);
    } catch (err) {
      count("error");
      logger.warn({
        msg: "routine_streak_risk_user_failed",
        userId: c.userId,
        err: serializeError(err, { includeStack: false }),
      });
    }
  }
  return pending;
}

function risksOf(
  c: Candidate,
  history: UserStreakHistory,
  fullByUser: ReadonlyMap<string, FullHistory>,
): StreakAtRisk[] {
  return withoutRecentOwnReminders(
    streaksAtRiskFor(history, fullByUser.get(c.userId)),
    history.habits,
    c.clock.hm,
  );
}

function buildPending(c: Candidate, items: readonly StreakAtRisk[]): Pending {
  const { title, body } = streakAtRiskNotificationContent(
    items,
    c.privacyMinimal ? "minimal" : "full",
  );
  return {
    userId: c.userId,
    tag: streakAtRiskNotifyKey(c.clock.dayKey),
    title,
    body,
  };
}

/**
 * Рішення для однієї людини: застовпити ключ дня й слот стелі. `sent`
 * означає «слати» (ключ і слот уже за нами).
 */
async function decide(
  pool: Pool,
  c: Candidate,
  hasItems: boolean,
): Promise<StreakRiskOutcome> {
  // Ключ дня займаємо в усіх підсумках оцінки, і коли нікого, і коли немає
  // слота: так історію читаємо раз на добу, а не кожну хвилину вікна.
  if (!(await claimKey(pool, c.userId, c.clock.dayKey))) return "deduped";
  if (!hasItems) return "nobody";
  const slot = await claimBudgetSlot(
    pool,
    c.userId,
    c.clock.dayKey,
    c.clock.cap,
  );
  return slot ? "sent" : "cap_exhausted";
}
