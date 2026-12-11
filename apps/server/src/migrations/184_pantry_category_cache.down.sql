-- Відкат 184: прибирає спільний кеш рішень моделі про категорію товару.
--
-- Локальний відкат: прод ніколи не виконує down.sql (Hard Rule #4). Рішення
-- моделі губляться й перераховуються наступними запитами; детермінований шар
-- про таблицю не знає.
DROP INDEX IF EXISTS pantry_category_cache_promotion_idx;
DROP INDEX IF EXISTS pantry_category_cache_delta_idx;
DROP TABLE IF EXISTS pantry_category_cache;
