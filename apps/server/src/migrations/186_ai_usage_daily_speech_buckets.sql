-- 186: бакети `speech:<model>` для денної стелі витрат на озвучку.
--
-- `POST /api/speech` (озвучка відповідей чату через ElevenLabs, спека
-- `docs/work/specs/hubchat-voice-reply-elevenlabs.md`) резервує оцінку
-- вартості у `ai_usage_daily` під бакетом `speech:<model>`. Без цієї
-- родини в CHECK кожна вставка падала б на `ai_usage_daily_bucket_format`,
-- стеля мовчки йшла б у fail-open і не діяла (рівно так уже було з
-- `transcribe:` до 049 і з `preset:` до 150).
--
-- Форма як у 049/077/078/149/150: зняти CHECK і повернути надмножину.
-- Однофазно й ідемпотентно.

DO $$
BEGIN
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
        OR bucket LIKE 'speech:_%'
      );
END $$;
