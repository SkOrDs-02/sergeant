import { ApiError } from "../ApiError";
import { fittingPushPrefixLength } from "./syncV2.pushBatch";

import type {
  SyncV2OpKind,
  SyncV2OpResult,
  SyncV2PushOp,
  SyncV2PushOptions,
  SyncV2PushResponse,
} from "./syncV2";

/**
 * Composable, dependency-injected push-loop orchestrator that
 * implements one tick of the client-side sync engine: drain the local
 * `sync_op_outbox`, push the batch to `/api/v2/sync/push`, then advance
 * each row's lifecycle (success / transient retry / terminal reject)
 * based on the server's per-op result.
 *
 * Stage 5 PR #042e-pushloop of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`.
 * Pairs with PR #042e-lifecycle (write-side helpers in db-schema:
 * `markOutboxSuccess` / `markOutboxRetry` / `markOutboxRejected`),
 * PR #042e-drain (read-side helper), PR #042d-builder (enqueue helper),
 * PR #042e-mapping (camelCase ↔ snake_case envelope translation),
 * and PR #042e-submit (build → map → enqueue producer pipeline).
 *
 * Why DI rather than direct imports of `drainSyncOpOutbox`,
 * `markOutbox*`, and `planRetry`? Because `api-client` and `db-schema`
 * deliberately do NOT depend on each other (PR #042d-builder Risk
 * note in the roadmap). Inversion of control through function-shaped
 * dependencies keeps the package boundary clean while still letting
 * the consumer module (sync engine boot path; not in scope here)
 * call a single one-tick entry-point:
 *
 * ```ts
 * const result = await runSyncEnginePushOnce(
 *   {
 *     drain: (opts) => drainSyncOpOutbox(sqliteClient, opts),
 *     push: (ops, opts) => syncV2.pushV2(ops, opts),
 *     markSuccess: (id) => markOutboxSuccess(sqliteClient, id),
 *     markRetry: (id, plan) => markOutboxRetry(sqliteClient, id, plan),
 *     markRejected: (id, reason) =>
 *       markOutboxRejected(sqliteClient, id, reason),
 *     planRetry,
 *     now: () => new Date(),
 *   },
 *   { limit: 100, originDeviceId: deviceId },
 * );
 * ```
 *
 * The actual periodic-timer wiring (boot, online/offline events,
 * push-on-enqueue flush, Sentry breadcrumbs) is intentionally out of
 * scope and ships in a follow-up wiring PR. This module is pure
 * orchestration: same input → same lifecycle writes → same return
 * shape. Tests pin the dispatch table by stubbing every dependency.
 *
 * Selection / dispatch contract:
 *
 * - The drain helper already filters to `status='pending'` and
 *   `next_retry_at IS NULL OR next_retry_at <= now`, ordered by
 *   `id ASC`, capped at `limit`. The orchestrator passes its own
 *   `now` (from `deps.now()`) so a single tick is monotonic — no
 *   clock skew between drain and lifecycle writes.
 * - On `drained.length === 0`: return `{drained:0,…}` immediately,
 *   no HTTP call, no lifecycle writes.
 * - On HTTP success (`fetch` resolves with a parsed
 *   {@link SyncV2PushResponse}): the orchestrator matches each
 *   per-op `SyncV2OpResult` to its drained row by `idempotency_key`
 *   (the only field guaranteed to round-trip 1:1 from request → DB →
 *   response). For each row:
 *   * `applied` or `duplicate` → {@link MarkOutboxSuccessFn} (DELETE).
 *   * `rejected` → {@link MarkOutboxRejectedFn} with `reason` (kept
 *     verbatim). Empty / missing `reason` falls back to a stable
 *     `unspecified` literal so the dev panel never shows `null`.
 *   * Unknown server-side status → {@link MarkOutboxRetryFn} via
 *     `planRetry` with `last_error="unknown_status:<value>"`. Forward-
 *     compat with future server statuses; the row stays in the queue
 *     and the next tick re-pushes once the orchestrator code is
 *     updated.
 *   * Missing result for a known idempotency_key → same as unknown
 *     status, with `last_error="missing_result"`. The server is
 *     supposed to return one result per op submitted; if it doesn't,
 *     leaving the row in `pending` and bumping `attempts` is safer
 *     than silently dropping it.
 * - On HTTP failure (any thrown error from `deps.push`): the error is
 *   classified via {@link describePushError} into a stable,
 *   low-cardinality string (`network`, `timeout`, `http_5xx`,
 *   `http_503`, …) so `last_error` keeps a bounded label space
 *   (analytics rollup cardinality budget — see Stage 5 reject-reason
 *   hygiene rule). The label then decides the lifecycle:
 *   * 400 / 413 / 422 → розділити батч до одиночного рядка. Лише рядок,
 *     що сам отримав цю помилку, стає `rejected`; сусідні отримують власні
 *     receipts. За тик не більше 8 запитів, решта чекає наступного.
 *   * 429 / 503 ({@link isThrottledPushFailure}) — «почекай», а не збій:
 *     поточний сегмент і невідправлені сусіди йдуть у
 *     {@link MarkOutboxRetryFn} з НЕзмінним `attempts` і
 *     `next_retry_at = now + Retry-After` ({@link planThrottledRetry}).
 *     Без цього хвилинний ліміт `api:v2:sync` за ~10 тактів переводив
 *     чергу в `dead_letter` (rel-08).
 *   * Усе інше — транзієнт: поточний сегмент отримує звичайний retry,
 *     а невідправлені сусіди чекають зі старим `attempts`.
 *     `ApiError.kind === 'http'` зі
 *     `status === 401 | 403` теж лишається транзієнтом — рушій не
 *     вміє сам випустити нові креденшали; re-auth стається поза ним,
 *     після чого наступний тик перепушить.
 *
 * Idempotency on retry:
 *
 * - The server dedups on `(user_id, idempotency_key)`, so a re-push
 *   of the same batch returns `duplicate` for already-applied rows
 *   and `applied` for fresh ones. This means a transient failure
 *   between "DB write" and "HTTP response received" is recoverable
 *   without a custom replay store: the row stays in `pending`, the
 *   next tick re-pushes, and the server short-circuits the apply.
 *   The orchestrator does NOT need to special-case this.
 *
 * Concurrency:
 *
 * - Two concurrent ticks (e.g. periodic timer + manual "force sync"
 *   button) can both drain the same rows. The lifecycle helpers are
 *   guarded against this — `markOutbox{Success,Retry,Rejected}` are
 *   idempotent on missing rows and refuse to advance non-pending
 *   ones (PR #042e-lifecycle). So overlapping ticks are safe; they
 *   just observe a partially-drained state on the slower side.
 *
 * Failure modes:
 *
 * - The orchestrator does NOT catch errors thrown by the DI helpers
 *   (`drain`, `markSuccess`, `markRetry`, `markRejected`,
 *   `planRetry`). Storage-layer failures (disk full, schema drift,
 *   FS lock) propagate to the caller — the sync engine boot path is
 *   responsible for global error handling / Sentry. Catching them
 *   here would silently lose the row.
 * - A {@link DrainedOutboxRowShape} whose `op` is outside the
 *   `SyncV2OpKind` tuple is impossible — `drainSyncOpOutbox` itself
 *   throws on out-of-tuple ops. The mapping below assumes the input
 *   is well-formed.
 */

/**
 * Structural mirror of {@link DrainedOutboxRow} from
 * `packages/db-schema/src/sqlite/syncOpOutboxDrain.ts`. We mirror the
 * shape rather than importing the type so api-client doesn't grow a
 * workspace dep on db-schema. The drift-tripwire for the mirror lives
 * inline in the test file (a structural assignability assertion that
 * fails at compile time if either side changes a field name / type).
 */
export interface DrainedOutboxRowShape {
  /** `sync_op_outbox.id`, primary key. */
  readonly id: number;
  /** `sync_op_outbox.table_name`, renamed for symmetry with helper inputs. */
  readonly table: string;
  /** `sync_op_outbox.op`. Drain narrows it to {@link SyncV2OpKind}. */
  readonly op: SyncV2OpKind;
  /** `sync_op_outbox.row` after `JSON.parse`. */
  readonly row: Readonly<Record<string, unknown>>;
  /** ISO-8601 string written verbatim on enqueue. */
  readonly clientTs: string;
  /** Server-side dedup key. */
  readonly idempotencyKey: string;
  /** Current attempt counter — fed to `planRetry` on transient failure. */
  readonly attempts: number;
  /** `null` when the row was just enqueued; otherwise an ISO-8601 due-time. */
  readonly nextRetryAt: string | null;
  /** Last engine-reported failure reason; `null` for fresh enqueues. */
  readonly lastError: string | null;
  /** Schema-default `created_at`. */
  readonly createdAt: string;
  /**
   * `true`, якщо в черзі є старший рядок цього користувача в `dead_letter`.
   * Тоді `fk_violation` чи `not_found` на delete може означати «батько ще
   * не доїхав», тож рядок іде в retry, а не в `rejected`.
   */
  readonly olderDeadLetter?: boolean;
}

/**
 * Structural mirror of {@link SyncOpRetryPlan} from
 * `packages/db-schema/src/sqlite/syncOpRetry.ts`. Returned by the
 * injected {@link PlanRetryFn} and consumed verbatim by
 * {@link MarkOutboxRetryFn}.
 */
export interface SyncOpRetryPlanShape {
  readonly attempts: number;
  readonly status: "pending" | "dead_letter";
  readonly nextRetryAt: string | null;
  readonly lastError: string;
}

/**
 * DI: drain due rows from the local outbox. Mirror of
 * `drainSyncOpOutbox(client, options)` from db-schema. Errors in the
 * drain helper propagate unchanged — the orchestrator does not catch
 * them, since drain is a read-only operation and a failing drain is
 * a hard schema/FS issue worth surfacing.
 */
export type DrainSyncOpOutboxFn = (options: {
  readonly limit: number;
  readonly now: Date;
}) => Promise<readonly DrainedOutboxRowShape[]>;

/**
 * DI: HTTP push to `/api/v2/sync/push`. In production this is wired
 * to `createSyncV2Endpoints(http).pushV2`. The function-shaped
 * dependency lets tests pin a fake without spinning up an HTTP layer.
 */
export type SyncV2PushFn = (
  ops: SyncV2PushOp[],
  options?: SyncV2PushOptions,
) => Promise<SyncV2PushResponse>;

/**
 * DI: lifecycle write — DELETE the row by id. Mirrors
 * `markOutboxSuccess(client, id)` from db-schema PR #042e-lifecycle.
 */
export type MarkOutboxSuccessFn = (id: number) => Promise<void>;

/**
 * DI: lifecycle write — UPDATE attempts/status/next_retry_at/last_error
 * from a precomputed plan. Mirrors
 * `markOutboxRetry(client, id, plan)` from db-schema PR #042e-lifecycle.
 */
export type MarkOutboxRetryFn = (
  id: number,
  plan: SyncOpRetryPlanShape,
) => Promise<void>;

/**
 * DI: lifecycle write — UPDATE status='rejected' + reject_reason.
 * Mirrors `markOutboxRejected(client, id, reason)` from db-schema
 * PR #042e-lifecycle.
 */
export type MarkOutboxRejectedFn = (
  id: number,
  reason: string,
  meta?: RejectedOpMeta,
) => Promise<void>;

/**
 * Що саме відхилено — для обсервабіліті на боці харнеса.
 *
 * Раніше сюди доїжджали тільки `id` рядка outbox-а й причина, тож у Sentry
 * було видно «щось відкинуто через tombstoned» і не видно ЩО. Розбір
 * `SERGEANT-WEB-Q` через це звівся до археології по коду замість погляду в
 * теги. `table` + `op` знімають рівно цю сліпоту.
 *
 * `row` (payload) сюди НЕ передається навмисно: там суми, назви й нотатки
 * користувача, а це прямий шлях у Sentry повз redaction (Hard Rule #21).
 */
export interface RejectedOpMeta {
  readonly table: string;
  readonly op: SyncV2OpKind;
}

/**
 * DI: pure retry-policy. Mirror of `planRetry` from
 * `packages/db-schema/src/sqlite/syncOpRetry.ts`. Takes the row's
 * previous attempt count, the engine's pinned clock, a stable
 * low-cardinality `lastError` label, and an optional `jitterMs` in
 * `[0, SYNC_OP_JITTER_WINDOW_MS]`; returns a {@link SyncOpRetryPlanShape}.
 *
 * The `jitterMs` argument exists so the orchestrator can desynchronize
 * fleet-wide retry storms after an outage (T3 audit MEDIUM finding —
 * without jitter, every client globally retries on identical 1s/2s/4s/…
 * boundaries). Pre-existing callers that omitted `jitterMs` still work:
 * the underlying `planRetry` impl defaults it to 0.
 */
export type PlanRetryFn = (
  previousAttempts: number,
  now: Date,
  lastError: string,
  jitterMs?: number,
) => SyncOpRetryPlanShape;

export interface SyncEnginePushDeps {
  readonly drain: DrainSyncOpOutboxFn;
  readonly push: SyncV2PushFn;
  readonly markSuccess: MarkOutboxSuccessFn;
  /** Optional SQLite batch delete for acknowledged rows; retained rows stay pending. */
  readonly markSuccessBatch?: (ids: readonly number[]) => Promise<void>;
  /** Preserve per-receipt observability when acknowledged deletes are batched. */
  readonly onBatchedSuccess?: () => void;
  readonly markRetry: MarkOutboxRetryFn;
  readonly markRejected: MarkOutboxRejectedFn;
  readonly planRetry: PlanRetryFn;
  /**
   * Wall-clock for one tick. Single source of truth — the orchestrator
   * pins it once at the start, threads it into both `drain`
   * (`next_retry_at <= now`) and every `planRetry` call within the tick
   * so retry windows are deterministic in tests and monotonic in prod.
   */
  readonly now: () => Date;
  /**
   * Optional jitter source for `planRetry`. Returns a number in
   * `[0, SYNC_OP_JITTER_WINDOW_MS]` (250 ms today). The orchestrator
   * calls this once per `planRetry` invocation within a tick — never
   * caches across rows — so a transient batch failure spreads its
   * retries within the window instead of stacking them on the same
   * scheduler beat. Omit to keep the pre-PR-#040 zero-jitter behavior;
   * production singletons should wire `Math.random() *
   * SYNC_OP_JITTER_WINDOW_MS` so fleet-wide outage recoveries
   * desynchronize.
   */
  readonly jitterMs?: () => number;
  /**
   * Optional connectivity probe. When it returns `false`, the tick is a
   * no-op: no drain, no push, and — critically — no retry attempt burned.
   *
   * AI-DANGER: без цього гарда довгий офлайн ВБИВАЄ чергу. Планувальник
   * тикає кожні ~30 с; кожен тик без мережі кидає transport-помилку, а
   * `catch` нижче зараховує невдалу спробу КОЖНОМУ рядку батча. При
   * `SYNC_OP_MAX_ATTEMPTS = 10` і бекофі 1→2→4→…→512 с (перші пʼять
   * кроків коротші за тик, тож їх задає саме тик) черга доходить до
   * `dead_letter` приблизно за 10-15 хвилин без мережі — літак, метро,
   * дача. `createSyncEngineFlushOnReconnect` рятує лише те, що ще
   * `pending`; мертві рядки оживляє тільки ручний тап у налаштуваннях.
   *
   * Навмисно інʼєктується, а не читає `navigator.onLine` напряму: цей
   * пакет спільний для web і React Native, де `navigator.onLine` не є
   * надійним. Web передає `() => navigator.onLine`, mobile — свій
   * NetInfo-адаптер. Опущено → поведінка як була (жодного гарда).
   *
   * Одностороннє за задумом: `false` довіряємо (браузер упевнений, що
   * інтерфейсу нема), `true` — ні (Wi-Fi без інтернету все одно дасть
   * помилку, і рядок піде в звичайний ретрай).
   */
  readonly isOnline?: () => boolean;
  /**
   * Сервер прийняв оп з іншою міткою, ніж надіслана (`result.client_ts`,
   * data-51: годинник пристрою, що поспішав, обрізано до `server_now`).
   * Харнес переписує локальний `updated_at` рядка на `storedClientTs`, якщо
   * він досі дорівнює `row.clientTs` (новіша локальна правка лишається).
   * Інакше пристрій тримав би мітку з майбутнього, власний оп pull не
   * поверне (фільтр за origin), і чужа пізніша правка відкидалась би як
   * старіша — розходження до наступної правки рядка. Викликається ДО ack:
   * збій лишає рядок у черзі, повтор дасть `applied` з тією ж міткою.
   */
  readonly adoptStoredClientTs?: (
    row: DrainedOutboxRowShape,
    storedClientTs: string,
  ) => Promise<void>;
}

export interface SyncEnginePushOptions {
  /**
   * Per-tick batch cap. Forwarded to `drain` verbatim; the orchestrator
   * does NOT page on its own (the next tick picks up whatever the
   * current tick acknowledged out of `pending`).
   */
  readonly limit: number;
  /**
   * Optional `X-Origin-Device-Id` header forwarded to `push`. When set,
   * `pull` from the same device can exclude its own writes.
   */
  readonly originDeviceId?: string;
  /** Optional UTF-8 request-body budget, including the `{ops}` envelope. */
  readonly maxBodyBytes?: number;
}

export interface SyncEnginePushResult {
  /** Number of selected rows processed (same as `pushed + retried + rejected`). */
  readonly drained: number;
  /** Rows the server acknowledged (`applied` or `duplicate`) — DELETED. */
  readonly pushed: number;
  /** Rows that hit a transient failure — UPDATEd with a new retry plan. */
  readonly retried: number;
  /** Rows the server terminally rejected — UPDATEd to `status='rejected'`. */
  readonly rejected: number;
  /** The byte or 255-row budget left a suffix pending; a later tick can continue. */
  readonly hasMore?: boolean;
}

/**
 * One tick of the client-side push-loop. Pure orchestration:
 *
 *   drain → map → push → lifecycle (success / retry / rejected)
 *
 * Returns aggregate counts; does not throw on transient HTTP /
 * network errors (those land in the `retried` bucket). Re-throws on
 * storage-layer failures (the DI helpers' errors propagate unchanged).
 */
export async function runSyncEnginePushOnce(
  deps: SyncEnginePushDeps,
  options: SyncEnginePushOptions,
): Promise<SyncEnginePushResult> {
  // Офлайн-гард стоїть ПЕРЕД `drain` навмисно: так тик не тільки не палить
  // спробу, а й не чіпає чергу взагалі — жодного зайвого читання й жодної
  // зміни стану рядків. Див. `isOnline` у `SyncEnginePushDeps`.
  if (deps.isOnline?.() === false) {
    return { drained: 0, pushed: 0, retried: 0, rejected: 0 };
  }

  const now = deps.now();
  const available = await deps.drain({ limit: options.limit, now });

  if (available.length === 0) {
    return { drained: 0, pushed: 0, retried: 0, rejected: 0 };
  }

  const mapped = available.map(mapDrainedRowToSyncV2PushOp);
  // With eight requests, a split tree of at most 255 rows always reaches
  // a singleton, even if every ancestor fails validation.
  const count = Math.min(
    fittingPushPrefixLength(mapped, options.maxBodyBytes),
    255,
  );
  const drained = available.slice(0, count);
  const ops = mapped.slice(0, count);
  const continuation =
    count < available.length ? { hasMore: true as const } : {};
  const pushOptions: SyncV2PushOptions | undefined =
    options.originDeviceId !== undefined
      ? { originDeviceId: options.originDeviceId }
      : undefined;

  type Segment = {
    rows: readonly DrainedOutboxRowShape[];
    ops: readonly SyncV2PushOp[];
  };
  const pending: Segment[] = [{ rows: drained, ops }];
  const maxRequestsPerTick = 8;
  let requests = 0;
  let pushed = 0;
  let retried = 0;
  let rejected = 0;
  // Старший рядок цього тіку лишився в черзі: `fk_violation` молодшого
  // означає «батько ще не доїхав», а не «батька немає».
  let olderRowHeldBack = false;
  const acknowledgedIds: number[] = [];
  while (pending.length > 0) {
    const segment = pending.shift()!;
    if (requests === maxRequestsPerTick) {
      // This segment has not had its own request. Keep its attempt count
      // and a bounded retry delay until the next tick.
      for (const row of [
        ...segment.rows,
        ...pending.flatMap((part) => part.rows),
      ]) {
        await deps.markRetry(
          row.id,
          planThrottledRetry(
            deps,
            row.attempts,
            now,
            "batch_isolation",
            undefined,
          ),
        );
        retried += 1;
      }
      break;
    }
    requests += 1;
    let response: SyncV2PushResponse;
    try {
      response = await deps.push([...segment.ops], pushOptions);
    } catch (err) {
      const lastError = describePushError(err);
      if (isTerminalPushFailure(err)) {
        if (segment.rows.length > 1) {
          const middle = Math.floor(segment.rows.length / 2);
          pending.unshift(
            {
              rows: segment.rows.slice(0, middle),
              ops: segment.ops.slice(0, middle),
            },
            {
              rows: segment.rows.slice(middle),
              ops: segment.ops.slice(middle),
            },
          );
        } else {
          const row = segment.rows[0]!;
          await deps.markRejected(row.id, lastError, {
            table: row.table,
            op: row.op,
          });
          rejected += 1;
        }
        continue;
      }
      for (const row of segment.rows) {
        const plan = isThrottledPushFailure(err)
          ? planThrottledRetry(
              deps,
              row.attempts,
              now,
              lastError,
              err.retryAfterMs,
            )
          : callPlanRetry(deps, row.attempts, now, lastError);
        await deps.markRetry(row.id, plan);
        retried += 1;
      }
      // A later transport error or rate limit also stops the split. Unsent
      // siblings retain their attempts and wait until the next normal tick.
      for (const row of pending.flatMap((part) => part.rows)) {
        await deps.markRetry(
          row.id,
          planThrottledRetry(
            deps,
            row.attempts,
            now,
            lastError,
            isThrottledPushFailure(err) ? err.retryAfterMs : undefined,
          ),
        );
        retried += 1;
      }
      break;
    }

    const resultByKey = new Map<string, SyncV2OpResult>();
    for (const result of response.results)
      resultByKey.set(result.idempotency_key, result);
    for (const row of segment.rows) {
      const result = resultByKey.get(row.idempotencyKey);
      if (result?.status === "applied" || result?.status === "duplicate") {
        if (
          deps.adoptStoredClientTs &&
          typeof result.client_ts === "string" &&
          Date.parse(result.client_ts) !== Date.parse(row.clientTs)
        ) {
          await deps.adoptStoredClientTs(row, result.client_ts);
        }
        if (deps.markSuccessBatch) {
          deps.onBatchedSuccess?.();
          acknowledgedIds.push(row.id);
        } else await deps.markSuccess(row.id);
        pushed += 1;
      } else if (result?.status === "rejected") {
        const reason =
          typeof result.reason === "string" && result.reason.length > 0
            ? result.reason
            : "unspecified";
        // AI-CONTEXT: старший рядок, що лишився в черзі (retry цього тіку
        // або `dead_letter`), може бути батьком чи create цього опа. Тоді
        // `fk_violation` і `not_found` на delete не остаточні: рядок палить
        // спроби і врешті сам іде в `dead_letter`, звідки ручний повтор
        // оживить його разом із батьком у порядку id. Блокувати ж чергу на
        // `dead_letter` у drain не можна: оживляє його лише ручний тап.
        if (
          (reason === "fk_violation" ||
            (reason === "not_found" && row.op === "delete")) &&
          (olderRowHeldBack || row.olderDeadLetter === true)
        ) {
          await deps.markRetry(
            row.id,
            callPlanRetry(deps, row.attempts, now, `server_retry:${reason}`),
          );
          retried += 1;
          continue;
        }
        await deps.markRejected(row.id, reason, {
          table: row.table,
          op: row.op,
        });
        rejected += 1;
      } else if (result?.status === "retry") {
        // data-18: транзієнтна помилка БД на сервері, оп не в журналі.
        // data-48: `unknown_table` - сервер ще не знає таблиці (фронт
        // викотився раніше за бекенд). Це не збій опа: спроби не палимо
        // (інакше за ~10 хв рядок піде в dead_letter), чекаємо 5 хв.
        // data-51: `clock_skew` - `client_ts` випереджає сервер понад допуск.
        // Повтор із тією самою міткою пройде, щойно годинник сервера її
        // наздожене, тож спроби теж не палимо (бекоф 1→512 с доводив
        // пристрій, що поспішає на ~20 хв, до dead_letter), а чекаємо до
        // `client_ts` за `server_now`, не довше 5 хв.
        const lastError = `server_retry:${result.reason ?? "unspecified"}`;
        if (result.reason !== "unknown_table") olderRowHeldBack = true;
        const waitMs =
          result.reason === "unknown_table"
            ? MAX_THROTTLE_DELAY_MS
            : result.reason === "clock_skew"
              ? clockSkewWaitMs(row.clientTs, response.server_now)
              : undefined;
        await deps.markRetry(
          row.id,
          waitMs !== undefined
            ? planThrottledRetry(deps, row.attempts, now, lastError, waitMs)
            : callPlanRetry(deps, row.attempts, now, lastError),
        );
        retried += 1;
      } else {
        const lastError =
          result === undefined
            ? "missing_result"
            : `unknown_status:${(result as { status: string }).status}`;
        olderRowHeldBack = true;
        await deps.markRetry(
          row.id,
          callPlanRetry(deps, row.attempts, now, lastError),
        );
        retried += 1;
      }
    }
  }

  if (acknowledgedIds.length > 0) {
    // The SQLite lifecycle helper accepts at most 200 ids per DELETE.
    for (let offset = 0; offset < acknowledgedIds.length; offset += 200) {
      await deps.markSuccessBatch?.(
        acknowledgedIds.slice(offset, offset + 200),
      );
    }
  }

  return {
    drained: drained.length,
    pushed,
    retried,
    rejected,
    ...continuation,
  };
}

/**
 * HTTP-статуси, на яких повтор ТОГО САМОГО батча завідомо безглуздий.
 *
 * - **413** — тіло завелике; поділ батча залишає придатні рядки.
 * - **400 / 422** — невалідний конверт; поділ ізолює рядок, який ламає
 *   серверну валідацію.
 *
 * Чого тут НЕМА і не має бути: **401 / 403**. Креденшали оновлюються поза
 * рушієм, тож після re-auth той самий батч пройде — це класичний
 * транзієнт. **5xx** — тим паче.
 *
 * Лише одиночний рядок, що знову отримав 4xx, стає `rejected`.
 * Причина `http_<status>` не входить у benign-список
 * (`reportTerminalRejection` у вебі), тож кожен такий випадок видно.
 */
const TERMINAL_PUSH_HTTP_STATUSES: ReadonlySet<number> = new Set([
  400, 413, 422,
]);

/**
 * `true`, якщо помилка push-а — термінальна за
 * {@link TERMINAL_PUSH_HTTP_STATUSES}. Усе інше (транспорт, таймаут,
 * parse, 401/403, 5xx) — транзієнт.
 *
 * Exported for tests; not part of the runtime contract.
 */
export function isTerminalPushFailure(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    err.kind === "http" &&
    TERMINAL_PUSH_HTTP_STATUSES.has(err.status)
  );
}

/**
 * HTTP-статуси «сервер просить почекати»: 429 (ліміт) і 503 (перевантаження).
 * Це не збій рядка й не збій батча, тож спроба не спалюється; див.
 * {@link planThrottledRetry}.
 */
const THROTTLED_PUSH_HTTP_STATUSES: ReadonlySet<number> = new Set([429, 503]);

/**
 * Стеля затримки з `Retry-After`: збійний чи зловмисний заголовок не має
 * відправити рядок у далеке майбутнє. Збігається з
 * `SYNC_OP_MAX_BACKOFF_MS` у db-schema (api-client від нього не залежить).
 */
const MAX_THROTTLE_DELAY_MS = 5 * 60 * 1_000;

/**
 * Скільки чекати повтору `retry / clock_skew`: поки годинник сервера дійде до
 * `client_ts` опа (тоді зсуву немає взагалі), щонайменше 1 с і не довше
 * {@link MAX_THROTTLE_DELAY_MS}. Без `server_now` (старий сервер) — стеля.
 */
function clockSkewWaitMs(clientTs: string, serverNow: string | undefined) {
  const aheadMs =
    serverNow === undefined
      ? NaN
      : Date.parse(clientTs) - Date.parse(serverNow);
  if (!Number.isFinite(aheadMs)) return MAX_THROTTLE_DELAY_MS;
  return Math.min(Math.max(aheadMs, 1_000), MAX_THROTTLE_DELAY_MS);
}

/**
 * `true`, якщо push відхилено через ліміт/перевантаження (429 / 503).
 *
 * Exported for tests; not part of the runtime contract.
 */
export function isThrottledPushFailure(err: unknown): err is ApiError {
  return (
    err instanceof ApiError &&
    err.kind === "http" &&
    THROTTLED_PUSH_HTTP_STATUSES.has(err.status)
  );
}

/**
 * План ретраю для 429 / 503: `attempts` лишається як був, статус `pending`
 * (рядок ніколи не стає `dead_letter` через тротлінг), `next_retry_at` =
 * `now + retryAfterMs` (з джитером і стелею {@link MAX_THROTTLE_DELAY_MS}).
 * Без `Retry-After` береться звичайний backoff за поточним `attempts`, але
 * лічильник не зростає. Якщо `planRetry` повернув `dead_letter` (attempts
 * уже на межі) і `nextRetryAt` порожній — беремо базовий backoff першої
 * спроби.
 */
function planThrottledRetry(
  deps: SyncEnginePushDeps,
  previousAttempts: number,
  now: Date,
  lastError: string,
  retryAfterMs: number | undefined,
): SyncOpRetryPlanShape {
  if (retryAfterMs !== undefined && retryAfterMs > 0) {
    const jitter = deps.jitterMs === undefined ? 0 : deps.jitterMs();
    const delay = Math.min(retryAfterMs, MAX_THROTTLE_DELAY_MS) + jitter;
    return {
      attempts: previousAttempts,
      status: "pending",
      nextRetryAt: new Date(now.getTime() + delay).toISOString(),
      lastError,
    };
  }
  let backoff = callPlanRetry(deps, previousAttempts, now, lastError);
  if (backoff.nextRetryAt === null) {
    backoff = callPlanRetry(deps, 0, now, lastError);
  }
  return {
    attempts: previousAttempts,
    status: "pending",
    nextRetryAt: backoff.nextRetryAt,
    lastError,
  };
}

/**
 * Internal helper: forwards to `deps.planRetry`, only passing the 4th
 * `jitterMs` argument when the orchestrator has a `deps.jitterMs`
 * source. Done this way (rather than always passing `undefined`) so
 * existing call-sites and tests that assert `planRetry` was called with
 * exactly 3 arguments continue to pass — both shapes remain valid per
 * {@link PlanRetryFn}.
 */
function callPlanRetry(
  deps: SyncEnginePushDeps,
  previousAttempts: number,
  now: Date,
  lastError: string,
): SyncOpRetryPlanShape {
  if (deps.jitterMs === undefined) {
    return deps.planRetry(previousAttempts, now, lastError);
  }
  return deps.planRetry(previousAttempts, now, lastError, deps.jitterMs());
}

/**
 * Reverse of `mapSyncV2IncrementOpToOutboxInput` (PR #042e-mapping)
 * generalised to all four `SyncV2OpKind`s — flattens a drained row
 * (camelCase shape from db-schema) back into the `SyncV2PushOp` wire
 * shape (snake_case fields the server expects on `/api/v2/sync/push`).
 *
 * Field mapping (camelCase → snake_case):
 *
 * - `row.table`           → `table`
 * - `row.op`              → `op`           (verbatim, narrowed)
 * - `row.row`             → `row`          (passed by reference)
 * - `row.clientTs`        → `client_ts`
 * - `row.idempotencyKey`  → `idempotency_key`
 *
 * Drops the local-only fields (`id`, `attempts`, `nextRetryAt`,
 * `lastError`, `createdAt`) — those are write-side bookkeeping and
 * have no place on the wire.
 *
 * Exported for the drift-tripwire test that pins this mirror against
 * the `mapSyncV2IncrementOpToOutboxInput` round-trip in
 * `syncV2.increment.outboxEnqueue.test.ts`.
 */
export function mapDrainedRowToSyncV2PushOp(
  row: DrainedOutboxRowShape,
): SyncV2PushOp {
  return {
    table: row.table,
    op: row.op,
    row: row.row,
    client_ts: row.clientTs,
    idempotency_key: row.idempotencyKey,
  };
}

/**
 * Classify a thrown push error into a stable, low-cardinality string
 * suitable for `sync_op_outbox.last_error` and downstream metric
 * labels. Bucket scheme:
 *
 *   - {@link ApiError} `kind="aborted"`        → `"aborted"` (timeout / AbortSignal).
 *   - {@link ApiError} `kind="network"`        → `"network"`.
 *   - {@link ApiError} `kind="parse"`          → `"parse"`.
 *   - {@link ApiError} `kind="http"`,
 *     `status` 5xx (or `0`)                    → `"http_5xx"` if status omitted,
 *                                                otherwise `"http_<status>"`.
 *   - {@link ApiError} `kind="http"`,
 *     `status` 4xx                             → `"http_<status>"`. 401/403 are
 *                                                also surfaced this way; the
 *                                                engine treats them as transient
 *                                                because credentials may refresh
 *                                                out of band.
 *   - Anything else                            → `"unknown"`.
 *
 * Exported for tests; not part of the runtime contract.
 */
export function describePushError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.kind === "aborted") {
      return "aborted";
    }
    if (err.kind === "network") {
      return "network";
    }
    if (err.kind === "parse") {
      return "parse";
    }
    if (err.kind === "http") {
      if (err.status >= 100) {
        return `http_${err.status}`;
      }
      return "http_5xx";
    }
  }
  return "unknown";
}
