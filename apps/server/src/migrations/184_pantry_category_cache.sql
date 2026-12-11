-- 184: спільний кеш рішень моделі про категорію товару комори (фаза Б спеки
-- `docs/work/specs/pantry-categorization-ai.md`).
--
-- Детермінований шар (`categorizeFood`) не розуміє назву, коли категорію дали
-- лише ключові слова чи не дав ніхто («Пампушка часникова» їде в овочі).
-- Модель відповідає на таку назву ОДИН раз за все життя назви, і відповідь
-- лежить тут як дані: далі всі читання беруть кеш, тож та сама назва не може
-- дати різні категорії в різні дні, а рендер мережі не чекає.
--
-- ─── Ключ: назва плюс версія каталогу ────────────────────────────────
--
-- `name_norm` рахує застосунок (`buildProductSearchKey`), не `lower()`: під
-- ctype C `lower()` не згортає кирилицю (див. шапку 123). `catalog_version`
-- (`PANTRY_CATALOG_VERSION` у `@sergeant/shared`) обовʼязкова частина ключа:
-- коли склад категорій змінюється, старі рішення відповідали на інше
-- питання, і без версії кеш законсервував би вчорашню таксономію.
--
-- ─── Жодного посилання на користувача (рішення founder-а 2026-09-01) ──
--
-- Кеш СПІЛЬНИЙ: одна назва коштує один виклик моделі на весь продукт. Тут
-- немає `user_id`, ідентифікатора чека чи кількості, і FK на "user" немає
-- навмисно: «Молоко Яготинське 2.5%» це знання про товар, а «купив
-- користувач X» це знання про людину. `encounters` лічить зустрічі без
-- памʼяті, ким саме. Залишковий ризик: рідкісна назва в спільній таблиці
-- опосередковано свідчить, що хтось її купував; прийнято, бо без привʼязки
-- «хтось» не звужується. Тому й RLS немає: політики ізоляції (спека
-- rls-ai-tables-and-isolation-gate) відсікають чужі рядки за власником, а
-- власника в цій таблиці нема.
--
-- ─── Значення ────────────────────────────────────────────────────────
--
-- `source`: `ai` (відповідь моделі, іде в чергу кураторства від 3 зустрічей
-- або ручним прогоном) чи `human` (підтверджено або виправлено людиною).
-- `model_response` це сирий JSON відповіді моделі для аудиту: людині, яка
-- вирішує, чи комітити рішення в корпус, треба бачити, на чому воно стоїть.
-- `resolved_at` (TIMESTAMPTZ(3): Postgres сам округлює до мілісекунд, тож
-- курсор клієнта в мілісекундах збігається із збереженим значенням) задає порядок дельта-читання
-- дзеркала клієнта: ставиться при створенні запису й при зміні категорії, а
-- НЕ при кожній зустрічі, інакше кожне читання перетягувало б усе.
--
-- Additive, одна фаза, ідемпотентно (`IF NOT EXISTS`).

CREATE TABLE IF NOT EXISTS pantry_category_cache (
  name_norm       TEXT NOT NULL,
  catalog_version INTEGER NOT NULL,

  category_id     TEXT NOT NULL,
  source          TEXT NOT NULL,
  encounters      INTEGER NOT NULL DEFAULT 1,
  model_response  JSONB,
  resolved_at     TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

  PRIMARY KEY (name_norm, catalog_version),

  CONSTRAINT pantry_category_cache_name_check
    CHECK (char_length(btrim(name_norm)) BETWEEN 1 AND 200),
  CONSTRAINT pantry_category_cache_version_check
    CHECK (catalog_version >= 1),
  CONSTRAINT pantry_category_cache_category_check
    CHECK (category_id ~ '^[a-z][a-z_]{1,31}$'),
  CONSTRAINT pantry_category_cache_source_check
    CHECK (source IN ('ai', 'human')),
  CONSTRAINT pantry_category_cache_encounters_check
    CHECK (encounters >= 1)
);

-- Дельта-читання дзеркала: «що змінилось після (resolved_at, name_norm)».
CREATE INDEX IF NOT EXISTS pantry_category_cache_delta_idx
  ON pantry_category_cache (catalog_version, resolved_at, name_norm);

-- Черга кураторства: записи `ai`, найчастіші першими.
CREATE INDEX IF NOT EXISTS pantry_category_cache_promotion_idx
  ON pantry_category_cache (catalog_version, encounters DESC)
  WHERE source = 'ai';

COMMENT ON TABLE pantry_category_cache IS
  'Спільний кеш рішень моделі про категорію товару комори. Без посилань на користувача за дизайном (спека pantry-categorization-ai, §3).';
