-- Відкат 179: прибирає лічильник refine-ів з грантів refine-photo.
--
-- Локальний відкат: прод ніколи не виконує down.sql (Hard Rule #4).
-- Перед відкатом поверни код, що не читає `refines_used`: сам код стійкий
-- (збій UPDATE = «гранту немає» = звичайне списання квоти), але ліміт refine-ів
-- на грант зникає. CHECK іде разом із колонкою.

ALTER TABLE ai_photo_refine_grants
  DROP COLUMN IF EXISTS refines_used;
