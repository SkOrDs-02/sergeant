-- 179: лічильник refine-ів на гранті refine-photo.
--
-- Грант (user_id, SHA-256 кадру, TTL 24 год) з міграції 153 не мав лічильника:
-- після одного платного analyze той самий кадр можна було слати на refine без
-- списання квоти необмежено. `refines_used` рахує БЕЗКОШТОВНІ refine-и під цим
-- грантом; стеля живе в коді (`REFINE_GRANT_MAX_FREE_REFINES`,
-- `modules/nutrition/photoRefineGrant.ts`), а списання робить атомарний
-- `UPDATE … SET refines_used = refines_used + 1 WHERE … AND refines_used < N`.
-- Після вичерпання refine іде у звичайну квоту `week:photo`. Новий analyze
-- того самого кадру перезаписує грант і обнуляє лічильник.
--
-- Additive, single-phase, ідемпотентно. Наявні гранти отримують 0.

-- Inline CHECK у `ADD COLUMN IF NOT EXISTS` робить повторний прогін no-op;
-- на щойно доданій колонці він перевіряє лише дефолт.
ALTER TABLE ai_photo_refine_grants
  ADD COLUMN IF NOT EXISTS refines_used SMALLINT NOT NULL DEFAULT 0
    CONSTRAINT ai_photo_refine_grants_refines_used_check
      CHECK (refines_used >= 0);

COMMENT ON COLUMN ai_photo_refine_grants.refines_used IS
  'Скільки безкоштовних refine-ів уже витрачено під цим грантом (стеля в photoRefineGrant.ts). Скидається новим analyze того самого кадру.';
