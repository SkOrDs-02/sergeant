import { z } from "zod";

// ─────────────── Одноразові нагадування з чату (chat_reminders) ───────────────
// SSOT для `POST/GET/DELETE /api/reminders`. Таблиця `chat_reminders`
// (міграція 182) не має bigint-колонок: `id` — uuid, дати — timestamptz, тож
// у відповіді `id` рядок, а дати ISO-рядки (UTC, `toISOString()`).

/** Дзеркалить CHECK `chat_reminders_body_check` (міграція 182). */
export const CHAT_REMINDER_BODY_MAX_LENGTH = 280;

/** Скільки активних (`pending`) нагадувань може мати одна людина. */
export const CHAT_REMINDER_MAX_PENDING = 50;

/** Найдальший `due_at` від «зараз», у днях. */
export const CHAT_REMINDER_MAX_HORIZON_DAYS = 365;

export const ChatReminderStatusSchema = z.enum([
  "pending",
  "sent",
  "cancelled",
]);
export type ChatReminderStatus = z.infer<typeof ChatReminderStatusSchema>;

export const ChatReminderCreateSchema = z.object({
  body: z.string().trim().min(1).max(CHAT_REMINDER_BODY_MAX_LENGTH),
  // Абсолютний момент: ISO-8601 із поясом (`Z` або `+02:00`). Без пояса
  // сервер не вгадує межу доби людини (ADR-0078), тож це 400.
  due_at: z.string().datetime({ offset: true }),
});
export type ChatReminderCreate = z.infer<typeof ChatReminderCreateSchema>;

export const ChatReminderDtoSchema = z.object({
  id: z.string(),
  body: z.string(),
  due_at: z.string(),
  status: ChatReminderStatusSchema,
  created_at: z.string(),
  sent_at: z.string().nullable(),
});
export type ChatReminderDto = z.infer<typeof ChatReminderDtoSchema>;

export const ChatReminderCreateResponseSchema = z.object({
  reminder: ChatReminderDtoSchema,
  /**
   * `false`, коли в людини немає жодної активної push-підписки чи пристрою:
   * нагадування збережено, але пуш нікуди йти. Чат має сказати це чесно.
   */
  push_ready: z.boolean(),
});
export type ChatReminderCreateResponse = z.infer<
  typeof ChatReminderCreateResponseSchema
>;

export const ChatReminderListQuerySchema = z.object({
  status: ChatReminderStatusSchema.optional(),
});
export type ChatReminderListQuery = z.infer<typeof ChatReminderListQuerySchema>;

export const ChatReminderListResponseSchema = z.object({
  reminders: z.array(ChatReminderDtoSchema),
});
export type ChatReminderListResponse = z.infer<
  typeof ChatReminderListResponseSchema
>;

export const ChatReminderCancelResponseSchema = z.object({
  reminder: ChatReminderDtoSchema,
});
export type ChatReminderCancelResponse = z.infer<
  typeof ChatReminderCancelResponseSchema
>;
