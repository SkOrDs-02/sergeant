-- 188: спільна база продуктів зі штрихкодом, які люди ввели з етикетки
-- (спека `docs/work/specs/nutrition-shared-products.md`).
--
-- ─── Чому окремі таблиці, а не рядки 'user' у product_catalog ─────────
--
-- `product_catalog` має PK `(barcode, source)`: по рядку на джерело. Внесків
-- для одного коду багато (по одному від кожної людини), і видача обирає
-- між ними голосуванням (Р4 спеки): діє версія, яку ввело більше різних
-- людей, за нічиєї перша. Для цього кожен внесок мусить жити окремо зі
-- своїм автором, а `product_catalog` навмисно не має `user_id`.
--
-- ─── Версія ───────────────────────────────────────────────────────────
--
-- `version_key` рахує застосунок (`contributionVersionKey`): ккал до цілого,
-- білки/жири/вуглеводи до 0,1 г, як друкує етикетка. Однаковий ключ = та
-- сама версія; назва й марка в ключ не входять.
--
-- ─── Автор ────────────────────────────────────────────────────────────
--
-- `user_id` потрібен лише для голосування, скарг і відкликання (Р7, Р8) і у
-- відповідь API не потрапляє. FK з ON DELETE CASCADE: видалений акаунт
-- забирає свої внески й скарги.
CREATE TABLE IF NOT EXISTS product_contributions (
  barcode             TEXT NOT NULL,
  user_id             TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  name                TEXT NOT NULL,
  brand               TEXT,
  kcal_100g           REAL,
  protein_100g        REAL,
  fat_100g            REAL,
  carbs_100g          REAL,
  fiber_100g          REAL,
  sugars_100g         REAL,
  saturated_fat_100g  REAL,
  salt_100g           REAL,
  version_key         TEXT NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Відкликаний внесок лишається рядком, щоб повторна галочка не
  -- переставляла його в кінець черги за нічиєї.
  withdrawn_at        TIMESTAMPTZ,

  CONSTRAINT product_contributions_pkey PRIMARY KEY (barcode, user_id),
  CONSTRAINT product_contributions_barcode_check
    CHECK (barcode ~ '^[0-9]{8,14}$'),
  CONSTRAINT product_contributions_name_check
    CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  CONSTRAINT product_contributions_version_check
    CHECK (char_length(version_key) BETWEEN 1 AND 100),
  CONSTRAINT product_contributions_kcal_check
    CHECK (kcal_100g IS NULL OR (kcal_100g >= 0 AND kcal_100g <= 1000)),
  CONSTRAINT product_contributions_macros_check
    CHECK (
      (protein_100g IS NULL OR protein_100g BETWEEN 0 AND 100)
      AND (fat_100g IS NULL OR fat_100g BETWEEN 0 AND 100)
      AND (carbs_100g IS NULL OR carbs_100g BETWEEN 0 AND 100)
      AND (fiber_100g IS NULL OR fiber_100g BETWEEN 0 AND 100)
      AND (sugars_100g IS NULL OR sugars_100g BETWEEN 0 AND 100)
      AND (saturated_fat_100g IS NULL OR saturated_fat_100g BETWEEN 0 AND 100)
      AND (salt_100g IS NULL OR salt_100g BETWEEN 0 AND 100)
    )
);

CREATE INDEX IF NOT EXISTS product_contributions_active_idx
  ON product_contributions (barcode, version_key)
  WHERE withdrawn_at IS NULL;

CREATE INDEX IF NOT EXISTS product_contributions_user_idx
  ON product_contributions (user_id);

-- Скарга «Неправильні дані» на версію (Р5). Три скарги від різних людей
-- ховають версію: це рахує читач, окремого прапорця немає.
CREATE TABLE IF NOT EXISTS product_contribution_reports (
  barcode       TEXT NOT NULL,
  version_key   TEXT NOT NULL,
  user_id       TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT product_contribution_reports_pkey
    PRIMARY KEY (barcode, version_key, user_id),
  CONSTRAINT product_contribution_reports_barcode_check
    CHECK (barcode ~ '^[0-9]{8,14}$')
);

CREATE INDEX IF NOT EXISTS product_contribution_reports_user_idx
  ON product_contribution_reports (user_id);
