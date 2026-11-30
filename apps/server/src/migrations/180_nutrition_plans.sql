-- 180: плани харчування (AI-вихід «денний» і «тижневий») як sync-таблиця.
--
-- До цього плани жили лише в localStorage пристрою (`nutrition_day_plan_v1`,
-- `nutrition_week_plan_v1`, `lib/planStorage.ts`): на другому пристрої плану не
-- було, а чистка сховища браузера стирала його без сліду (канон nutrition §5.3).
--
-- Одна таблиця, до двох рядків на користувача: `kind = 'day'` (денний план) і
-- `kind = 'week'` (тижневий). Рядок = ВЕСЬ план одним JSONB-документом; це
-- разовий AI-вихід без полів, що конфліктують, тож LWW за `updated_at` на рівні
-- рядка (як `nutrition_shopping_list`), без field-merge.
--
-- `plan_key` - device-local ключ, для якого план згенеровано (ADR-0078): для
-- 'day' це `YYYY-MM-DD` дня пристрою на момент генерації, для 'week' -
-- `YYYY-MM-DD` понеділка тижня. Сервер ключ не перевиводить і не перезаписує,
-- лише перевіряє форму. NULL допустимий: план, перенесений зі старого
-- localStorage, ключа не мав.
--
-- Розмір документа обмежено CHECK-ом (64 КБ як текст): це верхня межа від
-- роздутого клієнта, а не очікуваний розмір (реальний план - кілька КБ). Точну
-- форму й розмір перевіряє apply-хендлер `applyNutritionPlans`.
--
-- Additive, ідемпотентно (`IF NOT EXISTS`). FK на "user"(id) з ON DELETE CASCADE:
-- видалення акаунта (GDPR) прибирає плани разом з рештою даних Їжі.

CREATE TABLE IF NOT EXISTS nutrition_plans (
  user_id     TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  plan_key    TEXT,
  data        JSONB NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind),
  CONSTRAINT nutrition_plans_kind_check
    CHECK (kind IN ('day', 'week')),
  CONSTRAINT nutrition_plans_plan_key_format_check
    CHECK (plan_key IS NULL OR plan_key ~ '^\d{4}-\d{2}-\d{2}$'),
  CONSTRAINT nutrition_plans_data_size_check
    CHECK (octet_length(data::text) <= 65536)
);

COMMENT ON TABLE nutrition_plans IS
  'AI-плани харчування: kind=day (денний) і kind=week (тижневий), один JSONB-документ на рядок, LWW за updated_at (sync v2).';
COMMENT ON COLUMN nutrition_plans.plan_key IS
  'Device-local ключ YYYY-MM-DD (ADR-0078): день, для якого згенеровано денний план, або понеділок тижня для тижневого. Сервер не перевиводить.';
