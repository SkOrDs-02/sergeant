-- 193: проходження активної програми, `fizruk_programs.program_run`.
--
-- Спека: docs/work/specs/fizruk-warmup-notes-program-weeks.md, § 3.
-- Рішення власника 2026-12-30: програма має тижні, легший тиждень і кінець.
--
-- Форма: JSON-рядок {"programId","startedAt","lighterWeeks":{"5":true}}.
-- Одне поле, а не кілька: початок і відповіді про легші тижні мають сенс лише
-- разом і лише для названої в них програми. `programId` усередині потрібен,
-- бо старий клієнт міняє `active_program_id`, не знаючи про це поле; тоді
-- проходження чужої програми просто не читається.
-- NULL = програму активували до появи тижнів.
--
-- Additive, single-phase (Hard Rule #4): nullable без дефолту. Повторний
-- прогін no-op.

ALTER TABLE fizruk_programs
  ADD COLUMN IF NOT EXISTS program_run TEXT
    CONSTRAINT fizruk_programs_program_run_check CHECK (char_length(program_run) <= 1000);

COMMENT ON COLUMN fizruk_programs.program_run IS
  'Проходження програми: JSON programId, startedAt, lighterWeeks (спека fizruk-warmup-notes-program-weeks, § 3). NULL = без дати початку.';
