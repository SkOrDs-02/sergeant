import type { Request, Response } from "express";
import { query } from "../../db.js";
import { bankProxyFetch } from "../../lib/bankProxy.js";
import { RateLimitError } from "../../obs/errors.js";
import { logger } from "../../obs/logger.js";
import {
  MonoBackfillResponseSchema,
  MonoBackfillProgressSchema,
} from "../../http/schemas.js";
import {
  monoKeyRing,
  decryptAndLazyReencrypt,
  type MonoTokenRow,
} from "./tokenStore.js";
import {
  acquireBackfillLease,
  BackfillAbortedError,
  releaseBackfillLease,
  throwIfAborted,
  type BackfillLease,
} from "./backfillGuard.js";
import {
  MONO_STATEMENT_PAGE_SIZE,
  monoHistoryWindows,
  nextStatementPageTo,
} from "./statementWindows.js";
import { reconcileCancelledHolds } from "./holdReconcile.js";
import { storableRow } from "./storableText.js";
import {
  newestStatementRow,
  refreshAccountBalanceFromTx,
  type StatementHead,
} from "./accountBalance.js";

interface AuthedRequest extends Request {
  user?: { id: string };
}

const PACING_MS = 60_000;
const MAX_PAGES = 20;

type Sleeper = (ms: number) => Promise<void>;
const defaultSleep: Sleeper = (ms) => new Promise((r) => setTimeout(r, ms));
let _sleep: Sleeper = defaultSleep;

export function __setBackfillSleep(fn: Sleeper | null): void {
  _sleep = fn ?? defaultSleep;
}

/**
 * In-memory per-user backfill state. Survives only within the lifetime of
 * one server process — that's intentional: the canonical "backfill complete"
 * marker lives in `mono_connection.last_backfill_at`. This map is purely a
 * UX hint so the client can render a progress bar while the job is running
 * without flooding the DB with status writes.
 *
 * `running === true` is the legacy "is in progress" signal preserved for
 * the existing 429 rate-limit guard.
 */
type BackfillStatus = "idle" | "running" | "completed" | "failed";
interface BackfillProgress {
  status: BackfillStatus;
  startedAt: Date | null;
  completedAt: Date | null;
  accountsTotal: number;
  accountsProcessed: number;
  currentAccountId: string | null;
  transactionsProcessed: number;
  lastError: string | null;
}

const progressByUser = new Map<string, BackfillProgress>();

// ──────────────────────────────────────────────────────────
// TTL cleanup — prevent memory leak from completed/failed entries.
// ──────────────────────────────────────────────────────────
const PROGRESS_TTL_MS = 5 * 60 * 1000; // 5 min

function scheduleProgressCleanup(userId: string): void {
  const p = progressByUser.get(userId);
  if (!p || !p.completedAt) return;
  const completedAtMs = p.completedAt.getTime();
  const delay = Math.max(0, PROGRESS_TTL_MS - (Date.now() - completedAtMs));
  setTimeout(() => {
    const current = progressByUser.get(userId);
    if (current && current.completedAt?.getTime() === completedAtMs) {
      progressByUser.delete(userId);
    }
  }, delay).unref();
}

/** Скидає прогрес користувача (відключення банку). */
export function clearBackfillProgress(userId: string): void {
  progressByUser.delete(userId);
}

function emptyProgress(): BackfillProgress {
  return {
    status: "idle",
    startedAt: null,
    completedAt: null,
    accountsTotal: 0,
    accountsProcessed: 0,
    currentAccountId: null,
    transactionsProcessed: 0,
    lastError: null,
  };
}

/**
 * Прогрес фонового бекфілу після `connect` (`historyFetch.ts`): той самий слот
 * `progressByUser` і та сама форма відповіді, що в ручного бекфілу, тож
 * `GET /api/mono/backfill-progress` показує `running`, а «Синхронізувати»
 * не вдає, що бекфілу немає. Усі функції no-op, якщо оренда `lease` уже
 * скасована (відключення / повторний `connect`): прогрес нового запуску
 * старий цикл чіпати не повинен.
 */
export function beginBackgroundBackfillProgress(
  userId: string,
  accountsTotal: number,
  lease: BackfillLease,
): void {
  if (lease.aborted) return;
  progressByUser.set(userId, {
    status: "running",
    startedAt: new Date(),
    completedAt: null,
    accountsTotal,
    accountsProcessed: 0,
    currentAccountId: null,
    transactionsProcessed: 0,
    lastError: null,
  });
}

/** Оновлює лічильники фонового бекфілу (див. {@link beginBackgroundBackfillProgress}). */
export function updateBackgroundBackfillProgress(
  userId: string,
  lease: BackfillLease | undefined,
  patch: {
    currentAccountId?: string | null;
    accountsProcessedDelta?: number;
    transactionsDelta?: number;
  },
): void {
  if (!lease || lease.aborted) return;
  const p = progressByUser.get(userId);
  if (!p || p.status !== "running") return;
  if (patch.currentAccountId !== undefined) {
    p.currentAccountId = patch.currentAccountId;
  }
  if (patch.accountsProcessedDelta) {
    p.accountsProcessed += patch.accountsProcessedDelta;
  }
  if (patch.transactionsDelta) {
    p.transactionsProcessed += patch.transactionsDelta;
  }
}

/**
 * Закриває фоновий прогрес: `completed`, або `failed` з узагальненим текстом
 * (без тіла відповіді банку). `outcome: "clear"` прибирає слот зовсім (немає
 * підключення, нічого показувати).
 */
export function finishBackgroundBackfillProgress(
  userId: string,
  lease: BackfillLease | undefined,
  outcome:
    | { kind: "completed" }
    | { kind: "failed"; err: unknown }
    | { kind: "clear" },
): void {
  if (!lease || lease.aborted) return;
  const p = progressByUser.get(userId);
  if (!p || p.status !== "running") return;
  if (outcome.kind === "clear") {
    progressByUser.delete(userId);
    return;
  }
  p.status = outcome.kind;
  p.completedAt = new Date();
  p.currentAccountId = null;
  if (outcome.kind === "failed") p.lastError = publicBackfillError(outcome.err);
  scheduleProgressCleanup(userId);
}

/**
 * Test-only handle. Maintains the historical name `__getActiveBackfills` so
 * existing tests that read the in-flight set keep working — entries are
 * present iff `status === "running"`.
 */
export function __getActiveBackfills(): Map<string, boolean> {
  const view = new Map<string, boolean>();
  for (const [userId, p] of progressByUser) {
    if (p.status === "running") view.set(userId, true);
  }
  // Mutations on this view do not flow back into `progressByUser`. Tests
  // that previously called `.set(userId, true)` to simulate an in-flight
  // job should use `__setBackfillProgress` instead — but to keep older
  // tests green we proxy `set/clear` writes back into the real map.
  const realSet = view.set.bind(view);
  const realClear = view.clear.bind(view);
  view.set = (userId: string, value: boolean) => {
    if (value) {
      const existing = progressByUser.get(userId) ?? emptyProgress();
      progressByUser.set(userId, { ...existing, status: "running" });
    } else {
      progressByUser.delete(userId);
    }
    return realSet(userId, value);
  };
  view.clear = () => {
    progressByUser.clear();
    realClear();
  };
  return view;
}

/** Test-only — overwrite a user's progress snapshot. */
export function __setBackfillProgress(
  userId: string,
  patch: Partial<BackfillProgress>,
): void {
  const existing = progressByUser.get(userId) ?? emptyProgress();
  progressByUser.set(userId, { ...existing, ...patch });
}

interface MonoStatementRaw {
  id: string;
  time: number;
  amount: number;
  operationAmount: number;
  currencyCode: number;
  mcc?: number;
  originalMcc?: number;
  hold?: boolean;
  description?: string;
  comment?: string;
  cashbackAmount?: number;
  commissionRate?: number;
  balance?: number;
  receiptId?: string;
  invoiceId?: string;
  counterEdrpou?: string;
  counterIban?: string;
  counterName?: string;
  [key: string]: unknown;
}

async function getDecryptedToken(userId: string): Promise<string | null> {
  const { rows } = await query<MonoTokenRow>(
    `SELECT token_ciphertext, token_iv, token_tag, token_key_version FROM mono_connection WHERE user_id = $1`,
    [userId],
    { op: "mono_backfill_token" },
  );
  if (rows.length === 0) return null;

  const ring = monoKeyRing();
  if (!ring) {
    logger.error({ msg: "MONO_TOKEN_ENC_KEY not configured" });
    return null;
  }

  try {
    // Decrypts under the row's recorded key version + best-effort lazy
    // re-encrypt of legacy/stale rows under the current key.
    return await decryptAndLazyReencrypt(rows[0]!, userId, ring);
  } catch (err) {
    logger.error({ msg: "mono_token_decrypt_failed", err });
    return null;
  }
}

/**
 * Відмова Monobank на запит виписки. Тіло відповіді банку лишається лише в
 * `message` (для server-логу); клієнту йде `publicBackfillError`.
 */
class MonoUpstreamError extends Error {
  constructor(
    readonly status: number,
    body: string,
  ) {
    super(`Monobank API error: ${status} ${body}`);
    this.name = "MonoUpstreamError";
  }
}

/** Узагальнений текст помилки для `lastError`: без тіла відповіді банку. */
function publicBackfillError(err: unknown): string {
  if (err instanceof BackfillAbortedError) {
    return "Підключення Monobank відключено";
  }
  if (err instanceof MonoUpstreamError) {
    if (err.status === 429) {
      return "Monobank тимчасово обмежив запити. Спробуй пізніше.";
    }
    if (err.status === 401 || err.status === 403) {
      return "Monobank відхилив токен. Підключи банк заново.";
    }
    return "Monobank тимчасово недоступний. Спробуй пізніше.";
  }
  return "Не вдалося завантажити історію. Спробуй пізніше.";
}

async function fetchStatementPage(
  token: string,
  accountId: string,
  from: number,
  to: number,
): Promise<MonoStatementRaw[] | null> {
  const path = `/personal/statement/${accountId}/${from}/${to}`;
  const result = await bankProxyFetch({
    upstream: "monobank",
    baseUrl: "https://api.monobank.ua",
    path,
    headers: { "X-Token": token },
    cacheKeySecret: token,
  });

  if (result.status < 200 || result.status >= 300) {
    throw new MonoUpstreamError(
      result.status,
      typeof result.body === "string" ? result.body.slice(0, 200) : "",
    );
  }

  const data: unknown =
    typeof result.body === "string" ? JSON.parse(result.body) : result.body;
  if (!Array.isArray(data)) {
    // 2xx без масиву: невідома форма, а не «порожня виписка». Вікно тоді
    // НЕповне (звірка холдів не виконується), інакше часткове `seen` стерло б
    // живі холди.
    logger.warn({ msg: "mono_backfill_statement_not_array", accountId });
    return null;
  }
  // Рядки пишуться без схеми, тож один U+0000 чи одинокий сурогат в описі
  // назавжди зупиняв би бекфіл рахунку на цій сторінці.
  return storableRow(data as MonoStatementRaw[]);
}

async function upsertTransaction(
  userId: string,
  accountId: string,
  tx: MonoStatementRaw,
): Promise<void> {
  await query(
    `INSERT INTO mono_transaction (
       user_id, mono_account_id, mono_tx_id, time, amount, operation_amount,
       currency_code, mcc, original_mcc, hold, description, comment,
       cashback_amount, commission_rate, balance, receipt_id, invoice_id,
       counter_edrpou, counter_iban, counter_name, raw, source, received_at
     ) VALUES (
       $1, $2, $3, to_timestamp($4), $5, $6,
       $7, $8, $9, $10, $11, $12,
       $13, $14, $15, $16, $17,
       $18, $19, $20, $21, 'backfill', NOW()
     )
     ON CONFLICT (user_id, mono_tx_id)
     DO UPDATE SET
       -- Гривнева сума рахувалась від старих сум: інші суми - перерахувати
       -- на наступному читанні (finyk-fx-nbu.md).
       amount_uah = CASE
         WHEN mono_transaction.amount IS DISTINCT FROM EXCLUDED.amount
           OR mono_transaction.operation_amount IS DISTINCT FROM EXCLUDED.operation_amount
         THEN NULL
         ELSE mono_transaction.amount_uah
       END,
       amount = EXCLUDED.amount,
       operation_amount = EXCLUDED.operation_amount,
       hold = EXCLUDED.hold,
       balance = EXCLUDED.balance,
       received_at = CASE
         WHEN mono_transaction.source = 'backfill' THEN EXCLUDED.received_at
         ELSE mono_transaction.received_at
       END,
       -- Рядок виписки = операція Є в банку: воскресити позначену скасованою
       -- (holdReconcile.ts).
       deleted_at = NULL
     -- Пізній hold-знімок виписки не затирає проведену операцію (hold FALSE
     -- або NULL: писачі пишуть hold ?? null, тож IS FALSE не підходить).
     WHERE NOT (EXCLUDED.hold IS TRUE AND mono_transaction.hold IS NOT TRUE)`,
    [
      userId,
      accountId,
      tx.id,
      tx.time,
      tx.amount,
      tx.operationAmount,
      tx.currencyCode,
      tx.mcc ?? null,
      tx.originalMcc ?? null,
      tx.hold ?? null,
      tx.description ?? null,
      tx.comment ?? null,
      tx.cashbackAmount ?? null,
      tx.commissionRate ?? null,
      tx.balance ?? null,
      tx.receiptId ?? null,
      tx.invoiceId ?? null,
      tx.counterEdrpou ?? null,
      tx.counterIban ?? null,
      tx.counterName ?? null,
      JSON.stringify(tx),
    ],
    { op: "mono_tx_upsert" },
  );
}

async function backfillAccount(
  token: string,
  userId: string,
  accountId: string,
  lease: BackfillLease,
): Promise<number> {
  let totalInserted = 0;
  let requests = 0;
  // Найсвіжіша операція рахунку: перший непорожній рядок від «зараз» назад.
  let head: StatementHead | null = null;
  let balanceRefreshed = false;

  // Три вікна по 31 дню (OD-26 Ф-3 (а)), найновіше першим; усередині вікна
  // сторінки теж ідуть від нових до старих. Помилка кидається нагору і
  // зупиняє рахунок, тож покриття лишається суцільним від «зараз» назад, а
  // повторний запуск дотягує решту (upsert за `mono_tx_id`, без дублів).
  for (const window of monoHistoryWindows(Math.floor(Date.now() / 1000))) {
    let pageTo = window.to;
    // Межа сторінки включна, тож операції на ній приходять двічі: рахуємо
    // кожну один раз, щоб лічильник прогресу не брехав.
    const seen = new Set<string>();
    // Вікно завантажено повністю лише тоді, коли гортання скінчилось
    // неповною (або порожньою) сторінкою: обрізання по MAX_PAGES і сторінка,
    // що не просунулась, звірку холдів вимикають.
    let windowComplete = false;
    for (let page = 0; page < MAX_PAGES; page++) {
      // Ліміт Monobank: один запит виписки на 60 с на токен. Пауза стоїть
      // перед кожним запитом рахунку, крім першого (між рахунками пауза
      // окрема, у циклі обробника).
      if (requests > 0) {
        await _sleep(PACING_MS);
      }
      requests++;
      // Підключення могли відключити, поки ми спали: токен у замиканні
      // більше не має права ходити в банк.
      throwIfAborted(lease);

      const rows = await fetchStatementPage(
        token,
        accountId,
        window.from,
        pageTo,
      );
      // Тіло 2xx не масив: вікно лишається НЕповним (звірка холдів пропускається).
      if (rows === null) break;
      if (rows.length === 0) {
        windowComplete = true;
        break;
      }

      head ??= newestStatementRow(rows);

      for (const tx of rows) {
        if (seen.has(tx.id)) continue;
        seen.add(tx.id);
        await upsertTransaction(userId, accountId, tx);
        totalInserted++;
        // Live counter: bump after every successful upsert so the UI bar
        // animates smoothly even within a single account's pages.
        const p = progressByUser.get(userId);
        if (p) p.transactionsProcessed += 1;
      }

      if (rows.length < MONO_STATEMENT_PAGE_SIZE) {
        windowComplete = true;
        break;
      }
      const nextTo = nextStatementPageTo(
        rows.map((r) => r.time),
        pageTo,
        window.from,
      );
      if (nextTo === null) break;
      pageTo = nextTo;
    }

    // Збій звірки не має валити бекфіл: операції вже збережено.
    try {
      await reconcileCancelledHolds(
        (sql, params) => query(sql, params, { op: "mono_hold_reconcile" }),
        {
          userId,
          accountId,
          windowFrom: window.from,
          windowTo: window.to,
          seenIds: seen,
          complete: windowComplete,
        },
      );
    } catch (err) {
      logger.warn({
        msg: "mono_hold_reconcile_failed",
        userId,
        err: err instanceof Error ? err.message : String(err),
      });
    }

    // Після звірки холдів, щоб скасований холд не рахувався новішою операцією.
    // Одразу після найновішого вікна з операціями: збій старіших вікон не має
    // лишати залишок старим.
    if (head && !balanceRefreshed) {
      balanceRefreshed = true;
      try {
        await refreshAccountBalanceFromTx(userId, accountId, head.id);
      } catch (err) {
        logger.warn({
          msg: "mono_balance_refresh_failed",
          userId,
          err: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  return totalInserted;
}

/**
 * POST /api/mono/backfill — triggers re-backfill of the last three months
 * (three 31-day statement windows, `statementWindows.ts`) for all stored
 * accounts: ~3 min per account under the Monobank statement rate limit. Rate-limited: one concurrent backfill per user (in-memory guard).
 */
export async function backfillHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const userId = (req as AuthedRequest).user?.id;
  if (!userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  if (progressByUser.get(userId)?.status === "running") {
    throw new RateLimitError("Backfill already in progress");
  }

  // Спільне з фоновим бекфілом після `connect` (`historyFetch.ts`)
  // взаємне виключення: один бекфіл на користувача незалежно від шляху.
  const lease = acquireBackfillLease(userId);
  if (!lease) {
    throw new RateLimitError("Backfill already in progress");
  }
  let handedOver = false;
  try {
    await startBackfill(userId, lease, res, () => {
      handedOver = true;
    });
  } finally {
    if (!handedOver) releaseBackfillLease(userId, lease);
  }
}

async function startBackfill(
  userId: string,
  lease: BackfillLease,
  res: Response,
  markHandedOver: () => void,
): Promise<void> {
  const token = await getDecryptedToken(userId);
  if (!token) {
    res
      .status(400)
      .json({ error: "No Monobank connection or decryption failed" });
    return;
  }

  // `is_jar` (міграція 119) тут НЕ фільтрується, і це свідомо. Прапорець
  // ховає заглушки під банки від читачів «рахунків» — але в банки є
  // власна історія переказів, і Monobank віддає її тим самим
  // `/personal/statement/{account}`. Відфільтрувати тут означало б
  // мовчки лишити перекази в банки поза бекфілом.
  const { rows: accounts } = await query<{ mono_account_id: string }>(
    `SELECT mono_account_id FROM mono_account WHERE user_id = $1`,
    [userId],
    { op: "mono_backfill_accounts" },
  );

  if (accounts.length === 0) {
    res.status(400).json({ error: "No accounts to backfill" });
    return;
  }

  // Reset the per-user progress slot. Keeping a fresh object (not mutating
  // the previous one) means anyone holding a reference to the old snapshot
  // still sees the previous run's outcome, which simplifies tests.
  progressByUser.set(userId, {
    status: "running",
    startedAt: new Date(),
    completedAt: null,
    accountsTotal: accounts.length,
    accountsProcessed: 0,
    currentAccountId: null,
    transactionsProcessed: 0,
    lastError: null,
  });

  // Hard Rule #3: validate the synchronous "started" response shape against
  // the SSOT before emitting. The three-month statement pull then continues in
  // the background — clients poll `/api/mono/backfill-progress` (or the
  // legacy `sync-state.lastBackfillAt`) for completion.
  res.json(
    MonoBackfillResponseSchema.parse({
      status: "started",
      accountsCount: accounts.length,
    }),
  );

  markHandedOver();
  (async () => {
    try {
      let total = 0;
      for (const acc of accounts) {
        if (accounts.indexOf(acc) > 0) {
          await _sleep(PACING_MS);
        }
        throwIfAborted(lease);
        const p = progressByUser.get(userId);
        if (p) p.currentAccountId = acc.mono_account_id;
        const count = await backfillAccount(
          token,
          userId,
          acc.mono_account_id,
          lease,
        );
        total += count;
        const p2 = progressByUser.get(userId);
        if (p2) p2.accountsProcessed += 1;
      }

      await query(
        `UPDATE mono_connection SET last_backfill_at = NOW() WHERE user_id = $1`,
        [userId],
        { op: "mono_backfill_update" },
      );

      logger.info({
        msg: "mono_backfill_complete",
        userId,
        accounts: accounts.length,
        transactions: total,
      });

      const done = progressByUser.get(userId);
      if (done) {
        done.status = "completed";
        done.completedAt = new Date();
        done.currentAccountId = null;
        scheduleProgressCleanup(userId);
      }
    } catch (err) {
      if (err instanceof BackfillAbortedError) {
        // Відключення вже скинуло прогрес (`clearBackfillProgress`), а слот
        // міг зайняти новий бекфіл після повторного `connect`: не чіпаємо.
        logger.info({ msg: "mono_backfill_aborted", userId });
        return;
      }
      logger.error({ msg: "mono_backfill_failed", userId, err });
      const failed = progressByUser.get(userId);
      if (failed) {
        failed.status = "failed";
        failed.completedAt = new Date();
        failed.currentAccountId = null;
        // Клієнту йде узагальнений текст; деталі (і тіло відповіді банку)
        // лишаються в server-логу вище.
        failed.lastError = publicBackfillError(err);
        scheduleProgressCleanup(userId);
      }
    } finally {
      releaseBackfillLease(userId, lease);
    }
  })();
}

/**
 * GET /api/mono/backfill-progress — returns the current snapshot of the
 * per-user backfill job. Cheap to call (synchronous map lookup), so the UI
 * is free to poll while `status === "running"`.
 */
export async function backfillProgressHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const userId = (req as AuthedRequest).user?.id;
  if (!userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const p = progressByUser.get(userId) ?? emptyProgress();

  res.json(
    MonoBackfillProgressSchema.parse({
      status: p.status,
      startedAt: p.startedAt ? p.startedAt.toISOString() : null,
      completedAt: p.completedAt ? p.completedAt.toISOString() : null,
      accountsTotal: Number(p.accountsTotal),
      accountsProcessed: Number(p.accountsProcessed),
      currentAccountId: p.currentAccountId,
      transactionsProcessed: Number(p.transactionsProcessed),
      lastError: p.lastError,
    }),
  );
}
