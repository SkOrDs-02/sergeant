-- Відкат 187: прибирає датасет фото страв і згоду на нього. Код без таблиці
-- деградує мовчки: запис зразка ловить помилку і нічого не ламає.

DROP INDEX IF EXISTS ai_photo_training_samples_corrected_idx;
DROP INDEX IF EXISTS ai_photo_training_samples_pending_idx;
DROP TABLE IF EXISTS ai_photo_training_samples;
ALTER TABLE user_preferences DROP COLUMN IF EXISTS ai_training_consent;
