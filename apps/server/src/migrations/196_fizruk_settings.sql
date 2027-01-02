-- 196: вибір людини у Фізруку, `fizruk_settings` (ключ -> JSON).
--
-- Спека: docs/work/specs/fizruk-ten-improvements.md, § Спільне сховище.
-- Рішення власника 2027-01-02 (усі 10 пунктів за макетами).
--
-- Форма за зразком `fizruk_exercise_notes` (192): PK `(user_id, id)`, `id` =
-- ключ налаштування (`target:quadriceps`, `equipment`), LWW по `updated_at`,
-- soft-delete через `deleted_at`. Рядок на ключ, тож зміна одного
-- налаштування не затирає інше з другого пристрою. Зміст `value` читає
-- клієнт, сервер перевіряє лише довжину і що це JSON.
--
-- Additive, single-phase (Hard Rule #4): нова порожня таблиця, старий код
-- її не читає. Окремого індексу немає, PK покриває обидві вибірки.
-- Повторний прогін no-op.

CREATE TABLE IF NOT EXISTS fizruk_settings (
  id          TEXT NOT NULL,
  user_id     TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  value       TEXT NOT NULL
    CONSTRAINT fizruk_settings_value_check CHECK (char_length(value) BETWEEN 1 AND 2000),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at  TIMESTAMPTZ,
  PRIMARY KEY (user_id, id)
);

COMMENT ON TABLE fizruk_settings IS
  'Вибір людини у Фізруку, ключ -> JSON (спека fizruk-ten-improvements). LWW по updated_at, soft-delete = налаштування прибрали.';
