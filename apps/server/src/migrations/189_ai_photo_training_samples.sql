-- 189: датасет «що розпізнала модель на фото страви -> що людина зберегла в
-- журнал» для можливого донавчання власної моделі (спека
-- `docs/work/specs/nutrition-photo-training-dataset.md`).
--
-- 1. `user_preferences.ai_training_consent` - окрема згода. Фото їжі - дані
--    про здоровʼя (GDPR Art. 9), а навчання моделі - нова мета обробки, тож
--    `health_data_consent` її не покриває. Рішення власника 2026-12-14:
--    opt-out, DEFAULT TRUE (фото й так аналізуються лише за
--    `health_data_consent`, тож збір іде тільки з тих, хто її дав).
--    `DEFAULT_PREFERENCES.aiTrainingConsent` у `dataRights.ts` мусить
--    збігатися з цим дефолтом.
-- 2. `ai_photo_training_samples` - один рядок на кадр користувача:
--    відповідь analyze-photo (і останнього refine) пишеться одразу, фото
--    кладеться тоді ж, а версія людини (`final_items`) приходить, коли страву
--    збережено в журнал. Рядки без `final_items` старші за добу підчищає
--    `photoTrainingSamples.ts`: незбережений кадр у датасет не йде.
--
-- FK на "user" з ON DELETE CASCADE обовʼязковий: фото не переживає видалення
-- акаунта (`deleteUserData` покладається на каскад, ADR-0016 §4; гейт
-- `141-142-user-scoped-cascade`). Відкликання згоди стирає рядки кодом.
--
-- Additive, single-phase, ідемпотентно.

ALTER TABLE user_preferences
  ADD COLUMN IF NOT EXISTS ai_training_consent BOOLEAN NOT NULL DEFAULT TRUE;

COMMENT ON COLUMN user_preferences.ai_training_consent IS
  'Opt-out (DEFAULT TRUE, рішення власника 2026-12-14): фото страв і виправлення людини можна зберігати як датасет для навчання моделі. Вимкнення стирає зібране (photoTrainingSamples.ts).';

CREATE TABLE IF NOT EXISTS ai_photo_training_samples (
  id                BIGSERIAL   PRIMARY KEY,
  user_id           TEXT        NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  image_sha256      TEXT        NOT NULL,
  image             BYTEA       NOT NULL,
  image_mime        TEXT        NOT NULL,
  ai_model          TEXT,
  ai_result         JSONB       NOT NULL,
  refined_result    JSONB,
  refine_qna        JSONB,
  refine_count      INTEGER     NOT NULL DEFAULT 0,
  final_items       JSONB,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  corrected_at      TIMESTAMPTZ,
  UNIQUE (user_id, image_sha256)
);

-- Підчищення незбережених кадрів (`WHERE corrected_at IS NULL AND created_at < $1`).
CREATE INDEX IF NOT EXISTS ai_photo_training_samples_pending_idx
  ON ai_photo_training_samples (created_at)
  WHERE corrected_at IS NULL;

-- Експорт іде за `id` keyset-ом лише по збережених зразках.
CREATE INDEX IF NOT EXISTS ai_photo_training_samples_corrected_idx
  ON ai_photo_training_samples (id)
  WHERE corrected_at IS NOT NULL;

COMMENT ON TABLE ai_photo_training_samples IS
  'Датасет для навчання моделі фото страв: кадр, відповідь моделі, версія людини. Лише за user_preferences.ai_training_consent. Код: modules/nutrition/photoTrainingSamples.ts, експорт: src/scripts/exportPhotoDataset.ts.';
