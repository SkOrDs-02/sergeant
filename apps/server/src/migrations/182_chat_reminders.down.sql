-- Відкат 182: прибирає чергу одноразових нагадувань з чату.
--
-- Локальний відкат: прод ніколи не виконує down.sql (Hard Rule #4). Непрочитані
-- нагадування губляться; старий код про таблицю не знає.
DROP INDEX IF EXISTS chat_reminders_user_status_idx;
DROP INDEX IF EXISTS chat_reminders_due_pending_idx;
DROP TABLE IF EXISTS chat_reminders;
