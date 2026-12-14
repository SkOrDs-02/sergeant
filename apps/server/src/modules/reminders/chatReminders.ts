/**
 * Одноразові нагадування з чату (`chat_reminders`, міграція 182).
 *
 * Рядок = один пуш у заданий абсолютний момент. Створює людина (через чат чи
 * REST), доставляє серверний прохід (`lib/reminders/chatReminderSweep.ts`).
 *
 * Hard Rule #21: `body` - вільний текст людини, у логи не потрапляє; логуємо
 * лише id і статуси. Hard Rule #1: bigint-колонок у таблиці немає, `id` - uuid,
 * дати - `Date` з pg, у відповідь йдуть ISO-рядками.
 */

import {
  CHAT_REMINDER_MAX_HORIZON_DAYS,
  CHAT_REMINDER_MAX_PENDING,
  type ChatReminderDto,
  type ChatReminderStatus,
} from "@sergeant/shared";
import type { Pool, PoolClient } from "pg";

import { AppError, NotFoundError, ValidationError } from "../../obs/errors.js";

/** Допуск «у минулому»: запит із легким розсинхроном годинника не падає. */
export const PAST_TOLERANCE_MS = 60_000;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ChatReminderRow {
  id: string;
  user_id: string;
  body: string;
  due_at: Date;
  status: string;
  created_at: Date;
  sent_at: Date | null;
}

/** Серіалізатор рядка БД у форму API (дати ISO, `id` рядком). */
export function serializeChatReminder(row: ChatReminderRow): ChatReminderDto {
  return {
    id: String(row.id),
    body: row.body,
    due_at: new Date(row.due_at).toISOString(),
    status: row.status as ChatReminderStatus,
    created_at: new Date(row.created_at).toISOString(),
    sent_at: row.sent_at ? new Date(row.sent_at).toISOString() : null,
  };
}

/** Чи є куди слати: активна web-підписка або native-пристрій. */
export async function hasPushTarget(
  pool: Pick<Pool, "query">,
  userId: string,
): Promise<boolean> {
  const { rows } = await pool.query<{ ok: boolean }>(
    `SELECT (
        EXISTS (SELECT 1 FROM push_subscriptions s
                 WHERE s.user_id = $1 AND s.deleted_at IS NULL)
        OR EXISTS (SELECT 1 FROM push_devices d
                    WHERE d.user_id = $1 AND d.deleted_at IS NULL)
      ) AS ok`,
    [userId],
  );
  return rows[0]?.ok === true;
}

export interface CreateChatReminderInput {
  userId: string;
  body: string;
  dueAt: Date;
  now?: Date;
}

/**
 * Транзакційний advisory-лок на ліміт активних нагадувань людини. Простір
 * ключів `(hashtext('chat_reminders'), hashtext(userId))` окремий від
 * `mono_user` і `sync_op_log`; знімається на COMMIT/ROLLBACK сам.
 */
export async function lockChatRemindersUser(
  client: Pick<PoolClient, "query">,
  userId: string,
): Promise<void> {
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('chat_reminders'), hashtext($1))",
    [userId],
  );
}

/**
 * Створити нагадування. Перевіряє вікно `due_at` і ліміт активних.
 *
 * AI-CONTEXT: сам `INSERT ... SELECT ... WHERE count < ліміт` під READ
 * COMMITTED НЕ атомарний: два паралельні запити бачать однаковий знімок
 * `count` і обидва вставляють, стеля пробивається. Тому вставка йде в
 * транзакції після advisory-лока на людину (`lockChatRemindersUser`):
 * друга транзакція чекає COMMIT першої і рахує вже з її рядком.
 */
export async function createChatReminder(
  pool: Pick<Pool, "query" | "connect">,
  input: CreateChatReminderInput,
): Promise<{ reminder: ChatReminderDto; pushReady: boolean }> {
  const now = input.now ?? new Date();
  const due = input.dueAt.getTime();
  if (due < now.getTime() - PAST_TOLERANCE_MS) {
    throw new ValidationError("Час нагадування вже минув", {
      cause: { details: [{ path: "due_at", message: "Час уже минув" }] },
    });
  }
  const horizonMs = CHAT_REMINDER_MAX_HORIZON_DAYS * 24 * 60 * 60_000;
  if (due > now.getTime() + horizonMs) {
    throw new ValidationError(
      "Нагадування можна поставити не далі ніж на рік",
      {
        cause: {
          details: [
            { path: "due_at", message: "Не далі ніж за рік від зараз" },
          ],
        },
      },
    );
  }

  const row = await insertUnderCap(pool, input);
  if (!row) {
    throw new AppError(
      `Забагато активних нагадувань (максимум ${CHAT_REMINDER_MAX_PENDING}). Скасуй якесь і спробуй ще раз.`,
      { status: 409, code: "REMINDER_LIMIT" },
    );
  }
  return {
    reminder: serializeChatReminder(row),
    pushReady: await hasPushTarget(pool, input.userId),
  };
}

async function insertUnderCap(
  pool: Pick<Pool, "connect">,
  input: CreateChatReminderInput,
): Promise<ChatReminderRow | undefined> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await lockChatRemindersUser(client, input.userId);
    const { rows } = await client.query<ChatReminderRow>(
      `INSERT INTO chat_reminders (user_id, body, due_at)
       SELECT $1, $2, $3
        WHERE (SELECT count(*) FROM chat_reminders
                WHERE user_id = $1 AND status = 'pending') < $4
       RETURNING id, user_id, body, due_at, status, created_at, sent_at`,
      [input.userId, input.body, input.dueAt, CHAT_REMINDER_MAX_PENDING],
    );
    await client.query("COMMIT");
    return rows[0];
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Початкова помилка важливіша за збій відкату.
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Список нагадувань людини, до 200. Активні йдуть першими за `due_at` від
 * найближчого, історія (`sent`/`cancelled`) після них від найновішого: без
 * фільтра стеля 200 інакше з'їдалась найстарішою історією.
 */
export async function listChatReminders(
  pool: Pick<Pool, "query">,
  userId: string,
  status: ChatReminderStatus | undefined,
): Promise<ChatReminderDto[]> {
  const { rows } = await pool.query<ChatReminderRow>(
    `SELECT id, user_id, body, due_at, status, created_at, sent_at
       FROM chat_reminders
      WHERE user_id = $1 AND ($2::text IS NULL OR status = $2)
      ORDER BY (status <> 'pending') ASC,
               CASE WHEN status = 'pending' THEN due_at END ASC,
               due_at DESC, id ASC
      LIMIT 200`,
    [userId, status ?? null],
  );
  return rows.map(serializeChatReminder);
}

/**
 * Скасувати своє нагадування. `pending -> cancelled`; повторний виклик
 * повертає той самий `cancelled` (ідемпотентно). Чуже чи неіснуюче - 404
 * (не розкриваємо, що id існує); уже надіслане - 409.
 */
export async function cancelChatReminder(
  pool: Pick<Pool, "query">,
  userId: string,
  id: string,
): Promise<ChatReminderDto> {
  if (!UUID_RE.test(id)) throw new NotFoundError("Нагадування не знайдено");
  const updated = await pool.query<ChatReminderRow>(
    `UPDATE chat_reminders SET status = 'cancelled'
      WHERE id = $1 AND user_id = $2 AND status = 'pending'
      RETURNING id, user_id, body, due_at, status, created_at, sent_at`,
    [id, userId],
  );
  if (updated.rows[0]) return serializeChatReminder(updated.rows[0]);

  const { rows } = await pool.query<ChatReminderRow>(
    `SELECT id, user_id, body, due_at, status, created_at, sent_at FROM chat_reminders WHERE id = $1 AND user_id = $2`,
    [id, userId],
  );
  const row = rows[0];
  if (!row) throw new NotFoundError("Нагадування не знайдено");
  if (row.status === "cancelled") return serializeChatReminder(row);
  throw new AppError("Нагадування вже надіслано, скасувати його не можна", {
    status: 409,
    code: "REMINDER_ALREADY_SENT",
  });
}
