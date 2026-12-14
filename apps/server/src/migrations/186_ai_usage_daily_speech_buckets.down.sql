-- Відкат 186 до форми CHECK з 150. Спершу видаляємо speech-рядки, інакше
-- вужче правило не додасться.

DO $$
BEGIN
  DELETE FROM ai_usage_daily WHERE bucket LIKE 'speech:%';

  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ai_usage_daily_bucket_format'
  ) THEN
    ALTER TABLE ai_usage_daily
      DROP CONSTRAINT ai_usage_daily_bucket_format;
  END IF;

  ALTER TABLE ai_usage_daily
    ADD CONSTRAINT ai_usage_daily_bucket_format
      CHECK (
        bucket = 'default'
        OR bucket = 'premium'
        OR bucket = 'standard'
        OR bucket LIKE 'tool:_%'
        OR bucket LIKE 'transcribe:_%'
        OR bucket LIKE 'anthropic:_%'
        OR bucket LIKE 'week:_%'
        OR bucket LIKE 'preset:_%'
      );
END $$;
