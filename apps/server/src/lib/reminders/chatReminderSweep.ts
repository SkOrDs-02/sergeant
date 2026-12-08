/**
 * Крок проходу нагадувань: доставка одноразових нагадувань з чату
 * (`chat_reminders`, міграція 182; REST - `routes/reminders.ts`).
 *
 * Кличе планувальник (`./scheduler.ts`) щохвилини ПІСЛЯ `runReminderSweep`.
 * Окремий файл, бо `./sweep.ts` уже за межею `max-lines` (Hard Rule #18).
 *
 * ── Рішення власника (2026-12-04) ───────────────────────────────────────
 *
 * Явне нагадування людина поставила САМА на названий нею момент, тож воно
 * НЕ глушиться ні тихими годинами, ні денною стелею `push_daily_cap`, і
 * слота стелі НЕ займає (інакше людина, яка вже дістала два автонагадування,
 * не отримала б власне «сплатити оренду»). Це свідома відмінність від
 * автоматичних нагадувань звичок/їжі/нуджа, які шле сервер на власний розсуд.
 *
 * ── Claim -> send ───────────────────────────────────────────────────────
 *
 * Атомарний `UPDATE ... SET status='sent' ... WHERE id=$1 AND status='pending'
 * RETURNING`: виграє рівно один процес (реплікам не потрібен окремий lock).
 * Дедуп-рядок у `push_reminder_log` тут зайвий: сам статус рядка і є
 * «рівно один раз». Ціна, як і в основному проході, - збій відправки ПІСЛЯ
 * claim-у не повторюється (дубль гірший за пропуск).
 *
 * ── Прострочені (сервер лежав) ──────────────────────────────────────────
 *
 * Схема статусів без `missed` (міграцію не чіпаємо), тому:
 *  - запізнення <= LATE_AFTER_MS (6 год): звичайний пуш;
 *  - LATE_AFTER_MS..EXPIRE_AFTER_MS (7 діб): пуш із заголовком
 *    «Пропущене нагадування» - людина бачить, що це запізніле;
 *  - старше за EXPIRE_AFTER_MS: пуш уже не має сенсу, рядок -> `cancelled`
 *    без відправки (метрика `expired`).
 *
 * Людина без жодної push-підписки/пристрою: рядок лишається `pending` (не
 * «з'їдаємо» нагадування, яке нікому показати); з'являться підписка в межах
 * 7 діб, пуш піде з позначкою «Пропущене».
 *
 * Hard Rule #21: `body` у лог і метрики не йде, лише id і статуси.
 */

import type { Pool } from "pg";

import { logger, serializeError } from "../../obs/logger.js";
import { chatReminderPushTotal } from "../../obs/metrics.js";
import { sendToUserQuietly } from "../../push/send.js";

export const LATE_AFTER_MS = 6 * 60 * 60_000;
export const EXPIRE_AFTER_MS = 7 * 24 * 60 * 60_000;
/** Одночасно обслуговуваних людей (як `SEND_CONCURRENCY` проходу). */
const SEND_CONCURRENCY = 10;

export const CHAT_REMINDER_TITLE = "Нагадування";
export const CHAT_REMINDER_LATE_TITLE = "Пропущене нагадування";

export interface ChatReminderSweepResult {
  sent: number;
  late: number;
  expired: number;
  deduped: number;
}

type Outcome = "sent" | "late" | "expired" | "deduped" | "error";

function count(outcome: Outcome, by = 1): void {
  try {
    chatReminderPushTotal.inc({ outcome }, by);
  } catch {
    /* метрика ніколи не ламає прохід */
  }
}

interface DueRow {
  id: string;
  user_id: string;
}

export async function runChatReminderSweep(
  pool: Pool,
  now: Date = new Date(),
): Promise<ChatReminderSweepResult> {
  const result: ChatReminderSweepResult = {
    sent: 0,
    late: 0,
    expired: 0,
    deduped: 0,
  };
  try {
    // Давно прострочені закриваємо без пуша.
    const expired = await pool.query(
      `UPDATE chat_reminders SET status = 'cancelled'
        WHERE status = 'pending' AND due_at < $1`,
      [new Date(now.getTime() - EXPIRE_AFTER_MS)],
    );
    result.expired = expired.rowCount ?? 0;
    if (result.expired > 0) {
      count("expired", result.expired);
      logger.info({ msg: "chat_reminder_expired", count: result.expired });
    }

    const { rows } = await pool.query<DueRow>(
      `SELECT r.id, r.user_id
         FROM chat_reminders r
        WHERE r.status = 'pending' AND r.due_at <= $1
          AND (
            EXISTS (SELECT 1 FROM push_subscriptions s
                     WHERE s.user_id = r.user_id AND s.deleted_at IS NULL)
            OR EXISTS (SELECT 1 FROM push_devices d
                        WHERE d.user_id = r.user_id AND d.deleted_at IS NULL)
          )
        ORDER BY r.due_at ASC -- беремо до 200 за прохід, решта - наступної хвилини
        LIMIT 200`,
      [now],
    );

    for (let i = 0; i < rows.length; i += SEND_CONCURRENCY) {
      await Promise.all(
        rows
          .slice(i, i + SEND_CONCURRENCY)
          .map((row) => deliver(pool, row, now, result)),
      );
    }
    if (result.sent > 0 || result.deduped > 0) {
      logger.info({ msg: "chat_reminder_sweep", ...result });
    }
  } catch (err) {
    count("error");
    logger.warn({
      msg: "chat_reminder_sweep_failed",
      err: serializeError(err, { includeStack: false }),
    });
  }
  return result;
}

async function deliver(
  pool: Pool,
  row: DueRow,
  now: Date,
  result: ChatReminderSweepResult,
): Promise<void> {
  try {
    const { rows } = await pool.query<{ body: string; due_at: Date }>(
      `UPDATE chat_reminders SET status = 'sent', sent_at = now()
        WHERE id = $1 AND status = 'pending'
        RETURNING body, due_at`,
      [row.id],
    );
    const claimed = rows[0];
    if (!claimed) {
      result.deduped++;
      count("deduped");
      return;
    }
    const lateMs = now.getTime() - new Date(claimed.due_at).getTime();
    const isLate = lateMs > LATE_AFTER_MS;
    await sendToUserQuietly(
      row.user_id,
      {
        title: isLate ? CHAT_REMINDER_LATE_TITLE : CHAT_REMINDER_TITLE,
        body: claimed.body,
        tag: `chat-reminder-${row.id}`,
        url: "/",
        data: { module: "sergeant" },
      },
      { module: "sergeant" },
    );
    result.sent++;
    count("sent");
    if (isLate) {
      result.late++;
      count("late");
    }
  } catch (err) {
    count("error");
    logger.warn({
      msg: "chat_reminder_deliver_failed",
      reminderId: row.id,
      err: serializeError(err, { includeStack: false }),
    });
  }
}
