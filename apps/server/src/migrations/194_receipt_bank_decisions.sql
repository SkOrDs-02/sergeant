-- 194: відповіді на «Схоже, це та сама покупка».
--
-- Чек, відсканований раніше за операцію банку, створює ручну витрату. Коли
-- операція приходить, людина вирішує, чи це одна покупка. Відповідь живе тут:
-- без неї питання поверталось би після кожної синхронізації, а «Скасувати» не
-- знало б, що повернути. Спека: docs/work/specs/finyk-receipt-bank-duplicate.md.
--
-- Пише лише сервер, у sync_op_log таблиця не їде. `mono_tx_id` без FK, як у
-- finyk_tx_receipt_links: рядки прибирає видалення даних банку (dataDeletion.ts).
--
-- Additive, single-phase: одна нова таблиця, наявні дані не змінюються.

CREATE TABLE IF NOT EXISTS finyk_receipt_bank_decisions (
  user_id           TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  receipt_id        BIGINT NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
  mono_tx_id        TEXT NOT NULL,
  decision          TEXT NOT NULL CHECK (decision IN ('same', 'different')),
  merged_expense_id TEXT,
  previous_state    JSONB,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, receipt_id, mono_tx_id)
);

COMMENT ON TABLE finyk_receipt_bank_decisions IS
  'User answers for (receipt, mono transaction) pairs: same purchase or two purchases. merged_expense_id is the tombstoned manual expense of a "same" pair; previous_state holds the category, note and tags of the bank transaction before the merge, for undo. Server-write-only.';
