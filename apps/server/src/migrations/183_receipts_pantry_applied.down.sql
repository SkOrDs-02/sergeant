-- Відкат 183: знімає позначку «чек уже застосовано до комори».

ALTER TABLE receipts
  DROP COLUMN IF EXISTS pantry_applied_at;
