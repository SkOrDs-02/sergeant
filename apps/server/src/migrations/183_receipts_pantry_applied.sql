-- 183: позначка «чек уже застосовано до комори» на сервері.
--
-- Досі захист від повторного застосування чека Фініка до комори жив лише в
-- localStorage пристрою (`nutrition_receipt_pantry_applied_v1`), тож той самий
-- чек можна було додати вдруге з іншого пристрою. Колонка несе момент першого
-- застосування: клієнт читає її разом із чеком і ставить через
-- `POST /api/finyk/receipts/:id/pantry-applied` після успішного запису в комору.
--
-- Additive, single-phase: одна nullable-колонка без дефолту, наявні рядки
-- лишаються NULL («ще не застосовано»).

ALTER TABLE receipts
  ADD COLUMN IF NOT EXISTS pantry_applied_at TIMESTAMPTZ;

COMMENT ON COLUMN receipts.pantry_applied_at IS
  'Момент, коли продукти чека вперше поклали в комору (аркуш «Додати з чека» або тул apply_receipt_to_pantry). NULL = ще не застосовано. Ставить POST /api/finyk/receipts/:id/pantry-applied, повторний виклик значення не змінює.';
