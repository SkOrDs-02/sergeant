-- 182: одноразові нагадування, створені з чату («нагадай у п'ятницю о 18:00
-- сплатити оренду»).
--
-- `create_reminder` умів лише час нагадування звички; таблицю
-- `openclaw_reminders` знято міграцією 167. Ця таблиця - нова черга
-- одноразових пушів: рядок = одне нагадування з довільним текстом і точним
-- моментом спрацювання. Читає й пише лише сервер (інструмент чату створює,
-- reminder-sweep вибирає прострочені `pending` і шле пуш), тож у sync-схему
-- клієнта вона не входить.
--
-- `due_at` - абсолютний момент (TIMESTAMPTZ); перетворення «п'ятниця 18:00» у
-- момент робить сервер за часовим поясом користувача на етапі створення
-- (ADR-0078: межа доби пристрою, не Київ).
--
-- `body` ≤ 280 символів: це текст пуш-сповіщення, а не нотатка.
--
-- Статуси: pending -> sent | cancelled. `sent_at` лишається NULL, доки не
-- надіслано.
--
-- FK на "user"(id) з ON DELETE CASCADE: видалення акаунта (GDPR) прибирає
-- нагадування разом з рештою даних. Additive, ідемпотентно (`IF NOT EXISTS`).

CREATE TABLE IF NOT EXISTS chat_reminders (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  body        TEXT NOT NULL,
  due_at      TIMESTAMPTZ NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at     TIMESTAMPTZ,
  CONSTRAINT chat_reminders_body_check
    CHECK (char_length(body) BETWEEN 1 AND 280),
  CONSTRAINT chat_reminders_status_check
    CHECK (status IN ('pending', 'sent', 'cancelled'))
);

-- Прохід розкладу: «pending, час настав» - лише живі рядки в індексі.
CREATE INDEX IF NOT EXISTS chat_reminders_due_pending_idx
  ON chat_reminders (due_at)
  WHERE status = 'pending';

-- Перелік нагадувань користувача за статусом.
CREATE INDEX IF NOT EXISTS chat_reminders_user_status_idx
  ON chat_reminders (user_id, status);
