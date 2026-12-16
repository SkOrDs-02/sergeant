-- Відкат 191: прибирає лічильник слабких відповідей. Код без колонки
-- перестає перепитувати й пише рядки без неї.

ALTER TABLE finyk_merchant_category_cache
  DROP CONSTRAINT IF EXISTS finyk_merchant_category_cache_weak_attempts_check;
ALTER TABLE finyk_merchant_category_cache
  DROP COLUMN IF EXISTS weak_attempts;
