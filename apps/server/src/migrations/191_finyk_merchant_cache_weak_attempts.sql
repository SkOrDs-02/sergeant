-- 191: лічильник слабких відповідей у спільному кеші категорій мерчантів
-- (спека `docs/work/specs/finyk-smart-categorization.md`, етап 2;
-- рішення власника 2026-12-16).
--
-- Слабка відповідь моделі («Інше» або впевненість нижче 0,5) більше не
-- лежить у кеші назавжди: через 14 днів сервер питає модель ще раз і
-- перезаписує рядок. Після трьох слабких відповідей поспіль мерчант
-- вважається непрозорим і більше не перепитується. `weak_attempts` рахує
-- ці відповіді; сильна відповідь скидає його в 0.
--
-- Additive: нова колонка з дефолтом. Наявні рядки отримують 1, тобто
-- їхня поточна відповідь рахується першою спробою; для сильних рядків
-- значення не читається.

ALTER TABLE finyk_merchant_category_cache
  ADD COLUMN IF NOT EXISTS weak_attempts SMALLINT NOT NULL DEFAULT 1;

ALTER TABLE finyk_merchant_category_cache
  DROP CONSTRAINT IF EXISTS finyk_merchant_category_cache_weak_attempts_check;

ALTER TABLE finyk_merchant_category_cache
  ADD CONSTRAINT finyk_merchant_category_cache_weak_attempts_check
  CHECK (weak_attempts >= 0);
