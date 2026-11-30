-- 181: мітки LWW по ключах для злиття `nutrition_prefs` (prefs_merge).
--
-- Раніше патч prefs (`prefs_merge: true`) порівнювався з `updated_at` РЯДКА, тож
-- старіший за рядок патч відхилявся цілком, навіть якщо торкався ключів, яких
-- ніхто новіший не чіпав (пристрій A офлайн ставить ціль, пристрій B пізніше
-- міняє інший ключ і пушить першим: ціль A губиться).
--
-- `prefs_key_ts`    - jsonb: ключ prefs_json -> epoch мс останньої прийнятої
--                     правки ключа; зарезервований ключ "@active_pantry_id" веде
--                     мітку колонки `active_pantry_id`.
-- `prefs_key_ts_at` - значення `updated_at`, при якому карта узгоджена. Карта
--                     дійсна лише коли `prefs_key_ts_at = updated_at`; інакше
--                     (рядок до цієї міграції, запис старим кодом) сервер
--                     матеріалізує її з `updated_at` для кожного ключа.
--
-- Лише адитивно, обидві колонки NULL-able, бекфілу немає. Колонки суто серверні:
-- у pull, журнал, snapshot і експорт користувача вони не потрапляють.
ALTER TABLE nutrition_prefs ADD COLUMN IF NOT EXISTS prefs_key_ts jsonb NULL;
ALTER TABLE nutrition_prefs ADD COLUMN IF NOT EXISTS prefs_key_ts_at timestamptz NULL;
