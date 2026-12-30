/**
 * Status: Active
 *
 * «Схоже, це та сама покупка»: список пар, відповідь людини і скасування.
 * Правила й причини: docs/work/specs/finyk-receipt-bank-duplicate.md.
 *
 * AI-DANGER: відповідь змінює гроші. Усе йде однією транзакцією під
 * `lockUserSyncOpLog`, збіг перевіряється наново, і будь-яка розбіжність з тим,
 * що бачила людина, дає 409 без жодної зміни.
 */
import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import type { PoolClient } from "pg";
import pool from "../../../db.js";
import { parseBody } from "../../../http/validate.js";
import {
  ReceiptBankDecisionRequestSchema,
  ReceiptBankDecisionResponseSchema,
  ReceiptBankMatchesResponseSchema,
  ReceiptBankUndoRequestSchema,
} from "../../../http/schemas.js";
import type {
  ReceiptBankDecisionRequest,
  ReceiptBankMatch,
} from "../../../http/schemas.js";
import {
  AppError,
  NotFoundError,
  ValidationError,
} from "../../../obs/errors.js";
import {
  emitServerSyncOps,
  lockUserSyncOpLog,
} from "../../sync/serverOpLog.js";
import {
  MANUAL_EXPENSES_TABLE,
  buildManualExpenseInsertOpWithKey,
  serverManualExpenseOpKey,
} from "../import/syncOps.js";
import { findBankMatchRows } from "./bankMatchQuery.js";
import {
  expenseKeys,
  hasSplitOrDebt,
  mergeNote,
  noteFits,
  readExtras,
  writeExtras,
} from "./bankMatchTransfer.js";
import type { TransferState, TxExtras } from "./bankMatchTransfer.js";

type WithSessionUser = Request & { user?: { id: string } };
type Link = { tx_kind: "mono" | "manual"; tx_ref: string };

/** Записи змінились, відколи людина їх бачила: клієнт оновлює список. */
export const RECEIPT_BANK_MATCH_STALE_CODE = "RECEIPT_BANK_MATCH_STALE";
/** На витраті є поділ чи борг, або нотатки разом задовгі. */
export const RECEIPT_BANK_MATCH_BLOCKED_CODE = "RECEIPT_BANK_MATCH_BLOCKED";

const stale = () =>
  new AppError("Записи змінились, перевір ще раз.", {
    status: 409,
    code: RECEIPT_BANK_MATCH_STALE_CODE,
  });
const blocked = () =>
  new AppError(
    "Витрату з чека поділено або привʼязано до боргу, тож обʼєднати її не можна.",
    { status: 409, code: RECEIPT_BANK_MATCH_BLOCKED_CODE },
  );

const noteTooLong = () =>
  new AppError("Нотатки разом задовгі, скороти одну з них", {
    status: 409,
    code: "RECEIPT_BANK_MATCH_NOTE_TOO_LONG",
  });

function sessionUserId(req: Request): string {
  return (req as WithSessionUser).user!.id;
}

function receiptIdOf(req: Request): number {
  const id = Number(req.params["id"]);
  if (!Number.isInteger(id) || id <= 0) {
    throw new ValidationError("Некоректний id чека");
  }
  return id;
}

/** GET /api/finyk/receipts/bank-matches */
export async function listReceiptBankMatchesHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const userId = sessionUserId(req);
  const rows = await findBankMatchRows(pool, userId);
  const { rows: merged } = await pool.query<{
    receipt_id: string;
    mono_tx_id: string;
  }>(
    `SELECT receipt_id, mono_tx_id FROM finyk_receipt_bank_decisions
      WHERE user_id = $1 AND decision = 'same'
      ORDER BY updated_at DESC LIMIT 500`,
    [userId],
  );
  const byPair = new Map<string, ReceiptBankMatch>();
  for (const r of rows) {
    const key = `${r.receipt_id} ${r.expense_id}`;
    const match = byPair.get(key) ?? {
      receiptId: Number(r.receipt_id),
      store: r.store_name,
      totalKopiykas: Number(r.total_kopiykas),
      purchasedAt: r.purchased_at.toISOString(),
      timeKnown: r.time_known,
      expenseId: r.expense_id,
      expenseUpdatedAt: r.expense_updated_at.toISOString(),
      candidates: [],
    };
    match.candidates.push({
      monoTxId: r.mono_tx_id,
      time: r.mono_time.toISOString(),
      description: r.mono_description ?? "",
    });
    byPair.set(key, match);
  }
  res.status(200).json(
    ReceiptBankMatchesResponseSchema.parse({
      matches: [...byPair.values()],
      merged: merged.map((m) => ({
        receiptId: Number(m.receipt_id),
        monoTxId: m.mono_tx_id,
      })),
    }),
  );
}

/** POST /api/finyk/receipts/:id/bank-match */
export async function decideReceiptBankMatchHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const userId = sessionUserId(req);
  const receiptId = receiptIdOf(req);
  const body = parseBody(ReceiptBankDecisionRequestSchema, req);
  const link = await inLockedTransaction(userId, (client) =>
    decide(client, userId, receiptId, body),
  );
  respondWithLink(res, link);
}

/** POST /api/finyk/receipts/:id/bank-match/undo */
export async function undoReceiptBankMatchHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const userId = sessionUserId(req);
  const receiptId = receiptIdOf(req);
  const { monoTxId } = parseBody(ReceiptBankUndoRequestSchema, req);
  const link = await inLockedTransaction(userId, (client) =>
    undo(client, userId, receiptId, monoTxId),
  );
  respondWithLink(res, link);
}

function respondWithLink(res: Response, link: Link | null): void {
  res.status(200).json(
    ReceiptBankDecisionResponseSchema.parse({
      link: link ? { txKind: link.tx_kind, txRef: link.tx_ref } : null,
    }),
  );
}

async function inLockedTransaction<T>(
  userId: string,
  run: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await lockUserSyncOpLog(client, userId);
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    // Операцію щойно зайняв інший чек (UNIQUE (tx_kind, tx_ref)).
    if ((err as { code?: string } | null)?.code === "23505") throw stale();
    throw err;
  } finally {
    client.release();
  }
}

interface ReceiptState {
  storeName: string;
  link: Link | null;
}

async function lockReceipt(
  client: PoolClient,
  userId: string,
  receiptId: number,
): Promise<ReceiptState> {
  const { rows } = await client.query<{
    store_name: string;
    tx_kind: Link["tx_kind"] | null;
    tx_ref: string | null;
  }>(
    `SELECT r.store_name, l.tx_kind, l.tx_ref
       FROM receipts r
       LEFT JOIN finyk_tx_receipt_links l ON l.receipt_id = r.id
      WHERE r.id = $1 AND r.user_id = $2
        FOR UPDATE OF r`,
    [receiptId, userId],
  );
  const row = rows[0];
  if (!row) throw new NotFoundError("Чек не знайдено");
  return {
    storeName: row.store_name,
    link:
      row.tx_kind && row.tx_ref
        ? { tx_kind: row.tx_kind, tx_ref: row.tx_ref }
        : null,
  };
}

interface DecisionRow {
  decision: "same" | "different";
  merged_expense_id: string | null;
  previous_state: TransferState | null;
}

async function readDecision(
  client: PoolClient,
  userId: string,
  receiptId: number,
  monoTxId: string,
): Promise<DecisionRow | null> {
  const { rows } = await client.query<DecisionRow>(
    `SELECT decision, merged_expense_id, previous_state
       FROM finyk_receipt_bank_decisions
      WHERE user_id = $1 AND receipt_id = $2 AND mono_tx_id = $3`,
    [userId, receiptId, monoTxId],
  );
  return rows[0] ?? null;
}

async function saveDecision(
  client: PoolClient,
  userId: string,
  receiptId: number,
  monoTxId: string,
  row: DecisionRow,
): Promise<void> {
  await client.query(
    `INSERT INTO finyk_receipt_bank_decisions
       (user_id, receipt_id, mono_tx_id, decision, merged_expense_id, previous_state)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     ON CONFLICT (user_id, receipt_id, mono_tx_id) DO UPDATE
       SET decision = EXCLUDED.decision,
           merged_expense_id = EXCLUDED.merged_expense_id,
           previous_state = EXCLUDED.previous_state,
           updated_at = NOW()`,
    [
      userId,
      receiptId,
      monoTxId,
      row.decision,
      row.merged_expense_id,
      row.previous_state ? JSON.stringify(row.previous_state) : null,
    ],
  );
}

interface ExpenseRow {
  data_json: Record<string, unknown>;
  updated_at: Date;
  deleted_at: Date | null;
}

async function lockExpense(
  client: PoolClient,
  userId: string,
  expenseId: string,
): Promise<ExpenseRow | null> {
  const { rows } = await client.query<ExpenseRow>(
    `SELECT data_json, updated_at, deleted_at FROM finyk_manual_expenses
      WHERE id = $1 AND user_id = $2 FOR UPDATE`,
    [expenseId, userId],
  );
  return rows[0] ?? null;
}

async function decide(
  client: PoolClient,
  userId: string,
  receiptId: number,
  body: ReceiptBankDecisionRequest,
): Promise<Link | null> {
  const { monoTxId, expenseId } = body;
  const receipt = await lockReceipt(client, userId, receiptId);
  const prior = await readDecision(client, userId, receiptId, monoTxId);
  const expense = await lockExpense(client, userId, expenseId);

  // Повтор після обриву зв'язку: відповідь уже записано, повертаємо той самий стан.
  if (prior?.decision === body.decision) {
    if (body.decision === "different") return receipt.link;
    if (prior.merged_expense_id === expenseId && expense?.deleted_at) {
      return receipt.link;
    }
  }
  if (prior?.decision === "different") throw stale();

  const rows = await findBankMatchRows(client, userId, receiptId);
  const match = rows.find(
    (r) => r.mono_tx_id === monoTxId && r.expense_id === expenseId,
  );
  if (
    !match ||
    !expense ||
    match.expense_updated_at.getTime() !== Date.parse(body.expenseUpdatedAt)
  ) {
    throw stale();
  }

  if (body.decision === "different") {
    // Витрата ожила після «Та сама»: повертаємо чек і стан операції до об'єднання.
    if (prior) return undo(client, userId, receiptId, monoTxId);
    await saveDecision(client, userId, receiptId, monoTxId, {
      decision: "different",
      merged_expense_id: null,
      previous_state: null,
    });
    return receipt.link;
  }

  if (await hasSplitOrDebt(client, userId, expenseId)) throw blocked();

  const bank = await readExtras(client, userId, [monoTxId]);
  const own = await readExtras(client, userId, expenseKeys(expenseId));
  const text = (key: string) => {
    const value = expense.data_json[key];
    return typeof value === "string" && value.trim() ? value.trim() : null;
  };
  const name = text("description");
  const merged: TxExtras = {
    category: bank.category ?? own.category ?? text("category"),
    // Назва магазину вже є в чеку; переносимо лише ту, яку людина змінила.
    note: mergeNote(
      bank.note,
      name === receipt.storeName.trim() ? null : name,
      own.note,
    ),
    tags: [...new Set([...bank.tags, ...own.tags])],
  };
  if (!noteFits(merged.note)) throw noteTooLong();
  await writeExtras(client, userId, monoTxId, bank, merged);

  await deleteExpense(client, userId, expenseId, expense.updated_at);
  const link: Link = { tx_kind: "mono", tx_ref: monoTxId };
  await setLink(client, receiptId, link);
  await saveDecision(client, userId, receiptId, monoTxId, {
    decision: "same",
    merged_expense_id: expenseId,
    previous_state: {
      before: beforeMerge(bank, prior?.previous_state ?? null),
      after: merged,
    },
  });
  return link;
}

/**
 * Стан операції, який поверне скасування. Після повторного об'єднання поле, що
 * його людина не чіпала, повертається до стану перед першим, а змінене нею
 * лишається зміненим.
 */
function beforeMerge(
  bank: TxExtras,
  prior: DecisionRow["previous_state"],
): TxExtras {
  if (!prior) return bank;
  const untouched = (field: keyof TxExtras) =>
    JSON.stringify(bank[field]) === JSON.stringify(prior.after[field]);
  return {
    category: untouched("category") ? prior.before.category : bank.category,
    note: untouched("note") ? prior.before.note : bank.note,
    tags: untouched("tags") ? prior.before.tags : bank.tags,
  };
}

async function undo(
  client: PoolClient,
  userId: string,
  receiptId: number,
  monoTxId: string,
): Promise<Link | null> {
  const receipt = await lockReceipt(client, userId, receiptId);
  const prior = await readDecision(client, userId, receiptId, monoTxId);
  if (!prior) throw new NotFoundError("Обʼєднання не знайдено");
  if (prior.decision === "different") return receipt.link;

  const oldId = prior.merged_expense_id;
  const expense = oldId ? await lockExpense(client, userId, oldId) : null;
  if (!oldId || !expense) throw stale();

  let expenseId = oldId;
  if (expense.deleted_at) {
    // Новий id, як у повторному збереженні чека: видалений рядок не воскрешаємо.
    expenseId = randomUUID();
    await insertExpense(client, userId, expenseId, expense.data_json);
    const own = await readExtras(client, userId, expenseKeys(oldId));
    const none: TxExtras = { category: null, note: null, tags: [] };
    await writeExtras(client, userId, `manual_${expenseId}`, none, own);
  }

  const state = prior.previous_state;
  if (state) {
    const now = await readExtras(client, userId, [monoTxId]);
    const same = (field: keyof TxExtras) =>
      JSON.stringify(now[field]) === JSON.stringify(state.after[field]);
    // Те, що людина змінила після об'єднання, лишається як є.
    await writeExtras(client, userId, monoTxId, now, {
      category: same("category") ? state.before.category : now.category,
      note: same("note") ? state.before.note : now.note,
      tags: same("tags") ? state.before.tags : now.tags,
    });
  }

  const link: Link = { tx_kind: "manual", tx_ref: expenseId };
  await setLink(client, receiptId, link);
  await saveDecision(client, userId, receiptId, monoTxId, {
    decision: "different",
    merged_expense_id: null,
    previous_state: null,
  });
  return link;
}

async function setLink(
  client: PoolClient,
  receiptId: number,
  link: Link,
): Promise<void> {
  await client.query(
    `INSERT INTO finyk_tx_receipt_links (receipt_id, tx_kind, tx_ref)
     VALUES ($1, $2, $3)
     ON CONFLICT (receipt_id) DO UPDATE
       SET tx_kind = EXCLUDED.tx_kind, tx_ref = EXCLUDED.tx_ref`,
    [receiptId, link.tx_kind, link.tx_ref],
  );
}

async function deleteExpense(
  client: PoolClient,
  userId: string,
  expenseId: string,
  updatedAt: Date,
): Promise<void> {
  // Новіша за рядок: інакше пристрій, чий годинник поспішає, відкине видалення.
  const at = new Date(Math.max(Date.now(), updatedAt.getTime() + 1));
  await client.query(
    `UPDATE finyk_manual_expenses SET deleted_at = $3, updated_at = $3
      WHERE id = $1 AND user_id = $2`,
    [expenseId, userId, at],
  );
  await emitServerSyncOps(client, userId, MANUAL_EXPENSES_TABLE, [
    {
      idempotencyKey: `srv-rbm-${randomUUID()}`,
      op: "delete",
      row: {
        id: expenseId,
        user_id: userId,
        deleted_at: at.toISOString(),
        updated_at: at.toISOString(),
      },
      clientTs: at,
    },
  ]);
}

async function insertExpense(
  client: PoolClient,
  userId: string,
  id: string,
  data: Record<string, unknown>,
): Promise<void> {
  const blob = { ...data, id };
  const { rows } = await client.query<{ created_at: Date; updated_at: Date }>(
    `INSERT INTO finyk_manual_expenses (id, user_id, data_json)
     VALUES ($1, $2, $3::jsonb)
     RETURNING created_at, updated_at`,
    [id, userId, JSON.stringify(blob)],
  );
  await emitServerSyncOps(client, userId, MANUAL_EXPENSES_TABLE, [
    buildManualExpenseInsertOpWithKey(serverManualExpenseOpKey(id), userId, {
      id,
      dataJson: blob,
      createdAt: rows[0]!.created_at,
      updatedAt: rows[0]!.updated_at,
    }),
  ]);
}
