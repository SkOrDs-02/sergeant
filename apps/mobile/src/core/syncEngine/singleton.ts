/**
 * Mobile sync v2 writer + reader runtime singletons.
 *
 * Mirrors `apps/web/src/core/syncEngine/singleton.ts` — same
 * `bootSyncEngineWriter` / `getSyncEngineWriter` and
 * `bootSyncEngineReader` / `getSyncEngineReader` surface so any code
 * that needs to nudge the writer (`runtime.notifyEnqueued()`,
 * status reads, etc.) or trigger a pull can rely on a single boot path.
 *
 * Differences vs web:
 *   - Resolves the migration client through
 *     `getSqliteMigrationClient()` instead of
 *     `getSqliteDb().migrationClient()`.
 *   - Uses the mobile `apiClient` instance from `@/api/apiClient`.
 *   - Sentry is the React Native SDK (`apps/mobile/src/lib/observability.ts`).
 *   - Writer reconnect listens via NetInfo (`createNetInfoEventTarget`)
 *     with `kind: 'online'` only.
 *   - Reader foreground listens via an AppState-backed event target that
 *     emits `"visibilitychange"` when `AppState === "active"` (replaces
 *     `document.visibilityState` from the web version).
 *
 * @see https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md (Stage 5 mobile writer wiring)
 */
import {
  resolveOriginDeviceId,
  sweepStaleTerminalOutbox,
} from "@sergeant/shared";
import type { RecoverDeadLetterTarget } from "@sergeant/db-schema/sqlite";

import { mobileKVStore } from "@/lib/storage";

import {
  createSyncEngineWriterRuntime,
  type SyncEngineWriterRuntime,
} from "./syncEngineWriter";
import {
  createSyncEngineReaderRuntime,
  type SyncEngineReaderRuntime,
} from "./syncEngineReader";

type RuntimeFactory = () => Promise<SyncEngineWriterRuntime>;
type ReaderRuntimeFactory = () => Promise<SyncEngineReaderRuntime>;

function startRuntime<T extends { start(): void; stop(): void }>(
  created: T,
): T {
  try {
    created.start();
  } catch (startError) {
    try {
      created.stop();
    } catch (stopError) {
      throw new AggregateError(
        [startError, stopError],
        "Sync runtime failed to start and stop",
      );
    }
    throw startError;
  }
  return created;
}

export interface BootSyncEngineWriterOptions {
  readonly createRuntime?: RuntimeFactory;
  readonly captureException?: (
    error: unknown,
    context?: Record<string, unknown>,
  ) => void;
}

let runtime: SyncEngineWriterRuntime | null = null;
let inFlight: Promise<SyncEngineWriterRuntime | null> | null = null;

export function getSyncEngineWriter(): SyncEngineWriterRuntime | null {
  return runtime;
}

export function bootSyncEngineWriter(
  options: BootSyncEngineWriterOptions = {},
): Promise<SyncEngineWriterRuntime | null> {
  if (runtime) return Promise.resolve(runtime);
  if (inFlight) return inFlight;

  const createRuntime = options.createRuntime ?? createDefaultRuntime;
  const captureException = options.captureException;

  inFlight = createRuntime()
    .then((created) => {
      runtime = startRuntime(created);
      return runtime;
    })
    .catch((error: unknown) => {
      captureException?.(error, { scope: "sync-v2-writer-boot" });
      return null;
    })
    .finally(() => {
      inFlight = null;
    });

  return inFlight;
}

export interface BootSyncEngineReaderOptions {
  readonly createRuntime?: ReaderRuntimeFactory;
  readonly captureException?: (
    error: unknown,
    context?: Record<string, unknown>,
  ) => void;
}

let readerRuntime: SyncEngineReaderRuntime | null = null;
let readerInFlight: Promise<SyncEngineReaderRuntime | null> | null = null;

export function getSyncEngineReader(): SyncEngineReaderRuntime | null {
  return readerRuntime;
}

export function bootSyncEngineReader(
  options: BootSyncEngineReaderOptions = {},
): Promise<SyncEngineReaderRuntime | null> {
  if (readerRuntime) return Promise.resolve(readerRuntime);
  if (readerInFlight) return readerInFlight;

  const createRuntime = options.createRuntime ?? createDefaultReaderRuntime;
  const captureException = options.captureException;

  readerInFlight = createRuntime()
    .then((created) => {
      readerRuntime = startRuntime(created);
      return readerRuntime;
    })
    .catch((error: unknown) => {
      captureException?.(error, { scope: "sync-v2-reader-boot" });
      return null;
    })
    .finally(() => {
      readerInFlight = null;
    });

  return readerInFlight;
}

export function __resetSyncEngineWriterForTests(): void {
  runtime?.stop();
  runtime = null;
  inFlight = null;
  readerRuntime?.stop();
  readerRuntime = null;
  readerInFlight = null;
}

async function createDefaultReaderRuntime(): Promise<SyncEngineReaderRuntime> {
  const [
    { getSqliteMigrationClient, withSqlitePullTransaction },
    { apiClient, readBearerToken },
    observability,
    { authClient },
    AppStateModule,
    { ensurePullSchemas },
  ] = await Promise.all([
    import("@/core/db/sqlite"),
    import("@/api/apiClient"),
    import("@/lib/observability"),
    import("@/auth/authClient"),
    import("react-native"),
    import("./ensurePullSchemas"),
  ]);

  const client = await getSqliteMigrationClient();

  const resolveUserId = async (): Promise<string | null> => {
    const session = await authClient.getSession();
    return session.data?.user?.id ?? null;
  };

  const originDeviceId = resolveOriginDeviceId({ store: mobileKVStore });
  const pullIntervalMs = randomizeIntervalMs(60_000, 0.2);

  // AppState-backed event target: fires "visibilitychange" when the app
  // transitions to foreground ("active"). This replaces
  // `document.visibilityState` from the web version and gives the
  // reader a foreground-trigger pull in addition to the periodic timer.
  const appStateTarget = createAppStateEventTarget(AppStateModule.AppState);

  return createSyncEngineReaderRuntime({
    pull: (since, opts) =>
      apiClient.syncV2.pullV2(since, {
        limit: opts.limit,
        originDeviceId: opts.originDeviceId,
      }),
    resolveClient: async () => {
      await ensurePullSchemas(client);
      return client;
    },
    withPullTransaction: withSqlitePullTransaction,
    resolveUserId,
    readSessionKey: readBearerToken,
    originDeviceId,
    setInterval: (handler, ms) =>
      (globalThis.setInterval as (h: () => void, ms: number) => unknown)(
        handler,
        ms,
      ),
    clearInterval: (handle) =>
      (globalThis.clearInterval as (h: unknown) => void)(handle),
    eventTarget: appStateTarget,
    intervalMs: pullIntervalMs,
    limit: 100,
    captureException: (error, context) =>
      observability.captureError(error, context),
  });
}

async function createDefaultRuntime(): Promise<SyncEngineWriterRuntime> {
  const [
    { getSqliteMigrationClient },
    { apiClient },
    observability,
    dbSchema,
    netInfoModule,
    netInfoBridge,
    { authClient },
  ] = await Promise.all([
    import("@/core/db/sqlite"),
    import("@/api/apiClient"),
    import("@/lib/observability"),
    import("@sergeant/db-schema/sqlite"),
    import("@react-native-community/netinfo"),
    import("./netInfoEventTarget"),
    import("@/auth/authClient"),
  ]);

  const client = await getSqliteMigrationClient();

  await sweepStaleTerminalOutbox({
    purge: () =>
      dbSchema.purgeStaleTerminalOutbox(client, {
        olderThanDays: dbSchema.SYNC_OP_OUTBOX_STALE_TTL_DAYS,
      }),
    addBreadcrumb: observability.addSentryBreadcrumb,
    captureException: (error, context) =>
      observability.captureError(error, context),
  });

  const eventTarget = netInfoBridge.createNetInfoEventTarget(
    netInfoModule.default,
  );

  const resolveUserId = async (): Promise<string | null> => {
    const session = await authClient.getSession();
    return session.data?.user?.id ?? null;
  };

  const originDeviceId = resolveOriginDeviceId({ store: mobileKVStore });
  const intervalMs = randomizeIntervalMs(30_000, 0.2);

  const onOutboxQuarantine = (event: {
    readonly id: number;
    readonly tableName: string;
    readonly op: string;
    readonly reason: string;
  }): void => {
    observability.addSentryBreadcrumb({
      category: "sync",
      level: "warning",
      message: `sync_op_outbox.quarantine id=${event.id} table=${event.tableName} op=${event.op} reason=${event.reason}`,
    });
  };

  return createSyncEngineWriterRuntime({
    pushDeps: {
      drain: async (drainOptions) => {
        const userId = await resolveUserId();
        if (!userId) return [];
        return dbSchema.drainSyncOpOutbox(client, {
          ...drainOptions,
          userId,
          onQuarantine: onOutboxQuarantine,
        });
      },
      push: (ops, pushOptions) => apiClient.syncV2.pushV2(ops, pushOptions),
      markSuccess: (id) => dbSchema.markOutboxSuccess(client, id),
      markRetry: (id, plan) => dbSchema.markOutboxRetry(client, id, plan),
      markRejected: (id, reason) =>
        dbSchema.markOutboxRejected(client, id, reason),
      planRetry: dbSchema.planRetry,
      now: () => new Date(),
      jitterMs: () => Math.random() * dbSchema.SYNC_OP_JITTER_WINDOW_MS,
      // Мобільний відповідник `navigator.onLine` — читаємо останній стан
      // NetInfo із того самого таргета, що вже слухає reconnect. Без
      // цього тик у режимі польоту палить спробу кожному рядку черги і
      // за 10-15 хвилин переводить її в `dead_letter`. Семантика й
      // fail-open — у докстрінгах `isOnline` тут і в `syncV2.pushLoop.ts`.
      isOnline: () => eventTarget.isOnline(),
    },
    setInterval: (handler, ms) =>
      (globalThis.setInterval as (h: () => void, ms: number) => unknown)(
        handler,
        ms,
      ),
    clearInterval: (handle) =>
      (globalThis.clearInterval as (h: unknown) => void)(handle),
    eventTarget,
    getStatus: (userId) => dbSchema.countOutboxByStatus(client, { userId }),
    // Скоуп власника домішуємо тут — це єдиний шар, що знає сесію. Без
    // нього `{ all: true }` оживляв dead-letter-рядки всіх локальних
    // акаунтів; немає користувача — немає чого оживляти (той самий
    // контракт, що в `drain` вище).
    recoverDeadLetter: async (target: RecoverDeadLetterTarget) => {
      const userId = await resolveUserId();
      if (!userId) return { recovered: [], skipped: [] };
      return dbSchema.recoverDeadLetter(
        client,
        target.all === true
          ? { all: true, userId }
          : { ids: target.ids, userId },
      );
    },
    addBreadcrumb: observability.addSentryBreadcrumb,
    captureException: (error, context) =>
      observability.captureError(error, context),
    intervalMs,
    limit: 100,
    originDeviceId,
    onTickComplete: (result) => {
      if (result.pushed > 0) {
        void bootSyncEngineReader()
          .then((reader) => reader?.pullOnce())
          .catch(() => {
            /* Читач уже повідомив про збій тіку. */
          });
      }
    },
  });
}

/**
 * Minimal AppState-backed event target for the reader.
 * Fires "visibilitychange" listeners when the app becomes active
 * (foreground), mirroring `document.visibilityState === "visible"` on web.
 */
function createAppStateEventTarget(AppState: {
  addEventListener: (
    type: "change",
    listener: (state: string) => void,
  ) => { remove: () => void };
}): {
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
} {
  const visibilityListeners = new Set<() => void>();
  let subscription: { remove: () => void } | null = null;

  const ensureSubscription = (): void => {
    if (subscription !== null) return;
    subscription = AppState.addEventListener("change", (state: string) => {
      if (state === "active" && visibilityListeners.size > 0) {
        for (const listener of [...visibilityListeners]) {
          try {
            listener();
          } catch {
            /* listener faults must not break siblings */
          }
        }
      }
    });
  };

  const teardownIfIdle = (): void => {
    if (visibilityListeners.size === 0 && subscription !== null) {
      subscription.remove();
      subscription = null;
    }
  };

  return {
    addEventListener(type: string, listener: () => void): void {
      if (type !== "visibilitychange") return;
      visibilityListeners.add(listener);
      ensureSubscription();
    },
    removeEventListener(type: string, listener: () => void): void {
      if (type !== "visibilitychange") return;
      visibilityListeners.delete(listener);
      teardownIfIdle();
    },
  };
}

/**
 * Returns `baseMs * (1 + uniform(-spread, +spread))`, clamped to a
 * positive integer. `spread=0.2` yields a value in `[baseMs*0.8,
 * baseMs*1.2]`. Used once per boot to desynchronize fleet-wide drain
 * ticks; not re-sampled across the lifetime of a runtime instance.
 */
function randomizeIntervalMs(baseMs: number, spread: number): number {
  const factor = 1 + (Math.random() * 2 - 1) * spread;
  return Math.max(1, Math.floor(baseMs * factor));
}
