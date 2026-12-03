-- Відкат 181: прибирає мітки LWW по ключах `nutrition_prefs`.
--
-- Локальний відкат: прод ніколи не виконує down.sql (Hard Rule #4). Дані карти
-- губляться; старий код працює з LWW по рядку.
ALTER TABLE nutrition_prefs DROP COLUMN IF EXISTS prefs_key_ts_at;
ALTER TABLE nutrition_prefs DROP COLUMN IF EXISTS prefs_key_ts;
