-- 186: спільний кеш рішень моделі про категорію мерчанта Фініка (етап 2 спеки
-- `docs/work/specs/finyk-smart-categorization.md`).
--
-- Модель питається лише про банківські витрати, яких уся автоматика (правило
-- мерчанта, MCC, ключові слова) лишила «Іншим». Відповідь на ключ мерчанта
-- приходить ОДИН раз за все життя ключа і лежить тут як дані: та сама
-- «ТОВ Вектор Плюс» не може дати різні категорії в різні дні, і другий
-- користувач того самого мерчанта моделі вже не коштує.
--
-- ─── Ключ: мерчант плюс версія каталогу ──────────────────────────────
--
-- `merchant_key` рахує застосунок (`normalizeMerchantKey` з
-- `@sergeant/finyk-domain`, та сама нормалізація, що в правилах мерчантів),
-- не `lower()`: під ctype C `lower()` не згортає кирилицю (шапка 123).
-- `catalog_version` (`MERCHANT_MODEL_CATALOG_VERSION`) входить у ключ: коли
-- набір категорій змінюється, старі рішення відповідали на інше питання.
--
-- ─── Жодного посилання на користувача ───────────────────────────────
--
-- Як і `pantry_category_cache` (184): немає `user_id`, суми, дати чи id
-- операції, FK на "user" немає навмисно. «ТОВ Вектор Плюс це Дім» це знання
-- про мерчанта, а не про людину. Перекази людям (MCC 4829, поповнення банки)
-- сюди не потрапляють: каскад дає їм категорію раніше, і сервер модель про них
-- не питає. Тому й RLS немає: власника в таблиці нема.
--
-- ─── Значення ────────────────────────────────────────────────────────
--
-- `category_id`: id категорії витрат або `other` (модель чесно не знає; це
-- теж відповідь, і вона зберігається, щоб не питати модель про того самого
-- мерчанта знову). `confidence` 0..1: клієнт ставить категорію сам від 0,8,
-- нижче показує підказку (рішення власника 2026-12-14). `model_response`
-- це сира відповідь для аудиту; клієнту не віддається.
--
-- Additive, одна фаза, ідемпотентно (`IF NOT EXISTS`).

CREATE TABLE IF NOT EXISTS finyk_merchant_category_cache (
  merchant_key    TEXT NOT NULL,
  catalog_version INTEGER NOT NULL,

  category_id     TEXT NOT NULL,
  confidence      REAL NOT NULL,
  source          TEXT NOT NULL,
  model_response  JSONB,
  resolved_at     TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

  PRIMARY KEY (merchant_key, catalog_version),

  CONSTRAINT finyk_merchant_category_cache_key_check
    CHECK (char_length(btrim(merchant_key)) BETWEEN 1 AND 200),
  CONSTRAINT finyk_merchant_category_cache_version_check
    CHECK (catalog_version >= 1),
  CONSTRAINT finyk_merchant_category_cache_category_check
    CHECK (category_id ~ '^[a-z][a-z_0-9]{1,31}$'),
  CONSTRAINT finyk_merchant_category_cache_confidence_check
    CHECK (confidence >= 0 AND confidence <= 1),
  CONSTRAINT finyk_merchant_category_cache_source_check
    CHECK (source IN ('ai', 'human'))
);

COMMENT ON TABLE finyk_merchant_category_cache IS
  'Спільний кеш рішень моделі про категорію мерчанта Фініка. Без посилань на користувача за дизайном (спека finyk-smart-categorization, етап 2).';
