-- 185: памʼять зіставлень назв вправ з інших застосунків, `fizruk_exercise_aliases`.
--
-- Спека: docs/work/specs/hubchat-attachments.md, § Тренування, PR-3 (там
-- номер 181, який тим часом зайняла інша міграція). Рішення власника
-- 2026-12-03: вибір людини для назви зі скріна («Тяга верхнего блока к
-- груди» → обрана вправа) запамʼятовується і їде між пристроями, тож
-- наступного разу назва зіставляється без питання, ще до моделі.
--
-- Форма за зразком `fizruk_exercise_prefs` (173): PK `(user_id, id)`, LWW по
-- `updated_at`, soft-delete через `deleted_at` (= «забути зіставлення»).
-- `id` = нормалізована назва зі скріна (нижній регістр, згорнуті апострофи,
-- стиснуті пробіли): у спеці це `alias_key`, але sync-рушій ідентифікує
-- рядок саме за `id`. `exercise_id` = id вправи каталогу чи власної; FK
-- немає, бо власні вправи живуть у `fizruk_custom_exercises` з іншим
-- ключем, а вправа каталогу в базі не живе зовсім.
--
-- Additive, single-phase (Hard Rule #4): нова порожня таблиця, старий код
-- її не читає. Окремого індексу немає: PK `(user_id, id)` покриває і
-- вибірку всіх рядків людини, і точковий lookup. Повторний прогін no-op.

CREATE TABLE IF NOT EXISTS fizruk_exercise_aliases (
  id           TEXT NOT NULL
    CONSTRAINT fizruk_exercise_aliases_id_check CHECK (char_length(id) BETWEEN 1 AND 200),
  user_id      TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  exercise_id  TEXT NOT NULL
    CONSTRAINT fizruk_exercise_aliases_exercise_check CHECK (char_length(exercise_id) BETWEEN 1 AND 100),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at   TIMESTAMPTZ,
  PRIMARY KEY (user_id, id)
);

COMMENT ON TABLE fizruk_exercise_aliases IS
  'Зіставлення назви вправи з іншого застосунку з вправою Фізрука (спека hubchat-attachments, PR-3). id = нормалізована назва. LWW по updated_at, soft-delete = забути зіставлення.';
