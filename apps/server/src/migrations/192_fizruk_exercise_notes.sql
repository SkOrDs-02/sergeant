-- 192: постійна нотатка людини до вправи, `fizruk_exercise_notes`.
--
-- Спека: docs/work/specs/fizruk-warmup-notes-program-weeks.md, § 2.
-- Рішення власника 2026-12-30: одна нотатка на вправу, їде між пристроями.
--
-- Форма за зразком `fizruk_exercise_prefs` (173): PK `(user_id, id)`, `id` =
-- id вправи каталогу чи власної, LWW по `updated_at`, soft-delete через
-- `deleted_at` (= нотатку прибрали). Окрема таблиця, а не колонка у prefs:
-- там `measure` обовʼязковий, а видалення рядка означає «повернути дефолт
-- каталогу».
--
-- Additive, single-phase (Hard Rule #4): нова порожня таблиця, старий код
-- її не читає. Окремого індексу немає, PK покриває обидві вибірки.
-- Повторний прогін no-op.

CREATE TABLE IF NOT EXISTS fizruk_exercise_notes (
  id          TEXT NOT NULL,
  user_id     TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  note        TEXT NOT NULL
    CONSTRAINT fizruk_exercise_notes_note_check CHECK (char_length(note) BETWEEN 1 AND 200),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at  TIMESTAMPTZ,
  PRIMARY KEY (user_id, id)
);

COMMENT ON TABLE fizruk_exercise_notes IS
  'Постійна нотатка людини до вправи (спека fizruk-warmup-notes-program-weeks, § 2). id = id вправи. LWW по updated_at, soft-delete = нотатку прибрали.';
