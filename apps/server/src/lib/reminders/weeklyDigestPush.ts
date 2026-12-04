/**
 * Крок проходу нагадувань: пуш «Тижневий підсумок» у понеділок вранці.
 *
 * Сервер звіт НЕ генерує: дані живуть на пристрої, звіт збирає клієнт
 * (`POST /api/weekly-digest`) і лишає в `coach_memory.weeklyDigests`
 * (`modules/digest/storedDigest.ts`). Тож пуш - це запрошення, а не доставка
 * цифр: якщо збережений звіт за минулий тиждень є, тіло каже «готовий»; якщо
 * ні - просить відкрити застосунок, щоб його зібрати.
 *
 * ── Адресат і opt-in ────────────────────────────────────────────────────
 *
 * Нової колонки немає (рішення власника). Опт-ін - наявне
 * `user_preferences.sergeant_nudges` (міграція 100, дефолт FALSE): це згода
 * на проактивні пуші Сержанта «поза застосунком», і тижневий підсумок - той
 * самий вид повідомлення. Окремого перемикача під нього немає: якщо власник
 * захоче вимикати нудж і підсумок незалежно, це вже нова колонка.
 * Право `ai.proactive` (`billing/entitlements.ts`) досі зарезервоване й тут
 * не перевіряється. Рубильник: `WEEKLY_DIGEST_PUSH_ENABLED` (дефолт off).
 *
 * ── Час ─────────────────────────────────────────────────────────────────
 *
 * Понеділок за годинником ПРИСТРОЮ людини (ADR-0078, `userClock.ts`), час -
 * 09:00 або кінець тихих годин, якщо 09:00 у них потрапляє (`nudgeAtHm`).
 * Вікно довибору 3 години: збій чи рестарт о 09:00 наздожене наступна
 * хвилина; тихі години, що закінчуються пізніше за вікно, глушать підсумок
 * цього понеділка (тихі години поважаємо, на відміну від явних нагадувань).
 *
 * ── Стеля й дедуп ───────────────────────────────────────────────────────
 *
 * Займає слот `push_daily_cap` (як нудж). Ключ `digest-<weekKey>` у
 * `push_reminder_log`, де `weekKey` - понеділок ЗВІТНОГО (минулого) тижня:
 * той самий формат, що в `coach_memory.weeklyDigests[].weekKey`. Порядок:
 * слот -> ключ; якщо слота немає, ключ не займаємо (наступна хвилина вікна
 * спробує знову), якщо ключ програно - слот повертаємо.
 *
 * ── Приватність (GDPR Art. 9) ───────────────────────────────────────────
 *
 * Пуш видно на заблокованому екрані: ні цифр про здоров'я чи гроші, ні
 * назв звичок. Тіло - один нейтральний рядок. У лог іде лише userId у
 * попередженні про збій і лічильники.
 */

import { weekStartKeyForDateKey } from "@sergeant/routine-domain";
import type { Pool } from "pg";

import { env } from "../../env/env.js";
import { readStoredDigest } from "../../modules/digest/storedDigest.js";
import { logger, serializeError } from "../../obs/logger.js";
import { weeklyDigestPushTotal } from "../../obs/metrics.js";
import { sendToUserQuietly } from "../../push/send.js";
import { claimBudgetSlot, releaseBudgetSlot } from "./budgetSlots.js";
import { nudgeAtHm } from "./nudge.js";
import { hmToMinute, isInQuietWindow } from "./time.js";
import {
  userClockFromRow,
  type UserClock,
  type UserClockRow,
} from "./userClock.js";

export const WEEKLY_DIGEST_TITLE = "Тижневий підсумок";
export const WEEKLY_DIGEST_READY_BODY = "Підсумок минулого тижня готовий";
export const WEEKLY_DIGEST_INVITE_BODY =
  "Відкрий застосунок, щоб зібрати підсумок тижня";
/** Глибоке посилання на вкладку звітів хаба. */
export const WEEKLY_DIGEST_URL = "/?tab=reports";
/** Скільки хвилин після планового часу триває вікно довибору. */
export const WEEKLY_DIGEST_WINDOW_MIN = 180;

export type WeeklyDigestOutcome =
  | "sent_ready"
  | "sent_invite"
  | "cap_exhausted"
  | "quiet_hours"
  | "deduped"
  | "error";

export interface WeeklyDigestPushResult {
  inWindow: number;
  sent: number;
}

export interface WeeklyDigestPushOpts {
  enabled?: boolean;
}

function count(outcome: WeeklyDigestOutcome): void {
  try {
    weeklyDigestPushTotal.inc({ outcome });
  } catch {
    /* метрика ніколи не ламає прохід */
  }
}

function utcNoon(dayKey: string): Date {
  const [y = 1970, m = 1, d = 1] = dayKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12));
}

/** Чи понеділок (ISO) у цивільній даті `dayKey`. */
export function isMondayKey(dayKey: string): boolean {
  return utcNoon(dayKey).getUTCDay() === 1;
}

/** Ключ звітного тижня: понеділок тижня, що закінчився (`weekKey` дайджесту). */
export function previousWeekKey(dayKey: string): string {
  const d = utcNoon(dayKey);
  d.setUTCDate(d.getUTCDate() - 7);
  return weekStartKeyForDateKey(d.toISOString().slice(0, 10));
}

export function digestDedupKey(weekKey: string): string {
  return `digest-${weekKey}`;
}

/** Чи цей годинник у вікні довибору підсумку (понеділок, від планового часу). */
export function inDigestWindow(clock: UserClock): boolean {
  if (!isMondayKey(clock.dayKey)) return false;
  const at = hmToMinute(nudgeAtHm(clock.quiet));
  const now = hmToMinute(clock.hm);
  return now >= at && now < at + WEEKLY_DIGEST_WINDOW_MIN;
}

interface CandidateRow extends UserClockRow {
  user_id: string;
}

async function loadCandidates(pool: Pool): Promise<CandidateRow[]> {
  const { rows } = await pool.query<CandidateRow>(
    `SELECT p.user_id, p.push_daily_cap, p.time_zone, p.quiet_hours_enabled,
            p.quiet_hours_start_min, p.quiet_hours_end_min
       FROM user_preferences p
      WHERE p.sergeant_nudges = TRUE
        AND (
          EXISTS (SELECT 1 FROM push_subscriptions s
                   WHERE s.user_id = p.user_id AND s.deleted_at IS NULL)
          OR EXISTS (SELECT 1 FROM push_devices d
                      WHERE d.user_id = p.user_id AND d.deleted_at IS NULL)
        )`,
  );
  return rows;
}

async function claimKey(
  pool: Pool,
  userId: string,
  dedupKey: string,
  dayKey: string,
): Promise<boolean> {
  const { rowCount } = await pool.query(
    `INSERT INTO push_reminder_log (user_id, dedup_key, module, day_key)
          VALUES ($1, $2, 'sergeant', $3)
     ON CONFLICT (user_id, dedup_key) DO NOTHING`,
    [userId, dedupKey, dayKey],
  );
  return (rowCount ?? 0) > 0;
}

async function alreadySent(
  pool: Pool,
  pairs: { userId: string; key: string }[],
): Promise<Set<string>> {
  if (pairs.length === 0) return new Set();
  const { rows } = await pool.query<{ user_id: string }>(
    `SELECT l.user_id
       FROM push_reminder_log l
       JOIN unnest($1::text[], $2::text[]) AS t(user_id, dedup_key)
         ON t.user_id = l.user_id AND t.dedup_key = l.dedup_key`,
    [pairs.map((p) => p.userId), pairs.map((p) => p.key)],
  );
  return new Set(rows.map((r) => r.user_id));
}

/** Один прохід кроку. Не кидає: збої логує, основний прохід уже відпрацював. */
export async function runWeeklyDigestPush(
  pool: Pool,
  now: Date,
  lastSweepAt: Date | null,
  opts: WeeklyDigestPushOpts = {},
): Promise<WeeklyDigestPushResult> {
  const result: WeeklyDigestPushResult = { inWindow: 0, sent: 0 };
  if (!(opts.enabled ?? env.WEEKLY_DIGEST_PUSH_ENABLED)) return result;
  try {
    const rows = await loadCandidates(pool);
    const due: { userId: string; clock: UserClock; weekKey: string }[] = [];
    for (const row of rows) {
      const clock = userClockFromRow(row, now, lastSweepAt);
      if (!inDigestWindow(clock)) continue;
      result.inWindow++;
      if (
        clock.quiet &&
        isInQuietWindow(hmToMinute(clock.hm), { enabled: true, ...clock.quiet })
      ) {
        continue;
      }
      due.push({
        userId: row.user_id,
        clock,
        weekKey: previousWeekKey(clock.dayKey),
      });
    }
    if (due.length === 0) return result;

    const sentBefore = await alreadySent(
      pool,
      due.map((d) => ({ userId: d.userId, key: digestDedupKey(d.weekKey) })),
    );
    for (const d of due) {
      if (sentBefore.has(d.userId)) continue;
      try {
        await deliverOne(pool, d, result);
      } catch (err) {
        count("error");
        logger.warn({
          msg: "weekly_digest_push_user_failed",
          userId: d.userId,
          err: serializeError(err, { includeStack: false }),
        });
      }
    }
    if (result.sent > 0) {
      logger.info({
        msg: "weekly_digest_push",
        inWindow: result.inWindow,
        sent: result.sent,
      });
    }
  } catch (err) {
    count("error");
    logger.warn({
      msg: "weekly_digest_push_failed",
      err: serializeError(err, { includeStack: false }),
    });
  }
  return result;
}

async function deliverOne(
  pool: Pool,
  d: { userId: string; clock: UserClock; weekKey: string },
  result: WeeklyDigestPushResult,
): Promise<void> {
  const { dayKey, cap } = d.clock;
  const slot = await claimBudgetSlot(pool, d.userId, dayKey, cap);
  if (!slot) {
    // Ключ не займаємо: наступна хвилина вікна спробує знову (стеля могла
    // звільнитись). Рахуємо лише в першу хвилину вікна, щоб не роздувати.
    if (d.clock.hm === nudgeAtHm(d.clock.quiet)) count("cap_exhausted");
    return;
  }
  if (!(await claimKey(pool, d.userId, digestDedupKey(d.weekKey), dayKey))) {
    await releaseBudgetSlot(pool, d.userId, slot);
    count("deduped");
    return;
  }
  let ready = false;
  try {
    ready = (await readStoredDigest(d.userId, d.weekKey)) !== null;
  } catch {
    ready = false; // читання памʼяті не має губити запрошення
  }
  await sendToUserQuietly(
    d.userId,
    {
      title: WEEKLY_DIGEST_TITLE,
      body: ready ? WEEKLY_DIGEST_READY_BODY : WEEKLY_DIGEST_INVITE_BODY,
      tag: `weekly-digest-${d.weekKey}`,
      url: WEEKLY_DIGEST_URL,
      data: { module: "sergeant" },
    },
    { module: "sergeant" },
  );
  result.sent++;
  count(ready ? "sent_ready" : "sent_invite");
}
