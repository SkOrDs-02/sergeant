/**
 * Mobile sync v2 writer runtime.
 *
 * Mirrors `apps/web/src/core/syncEngine/syncEngineWriter.ts` — same
 * factory, same DI shape, same public surface. Lives here (not in a
 * shared package) so the platform-specific singleton wiring stays
 * close to the runtime it composes; promotion to `@sergeant/api-client`
 * is a follow-up if a third surface needs it.
 *
 * @see https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md (Stage 5 mobile writer wiring)
 * @see apps/web/src/core/syncEngine/syncEngineWriter.ts
 */
import {
  createSyncEngineFlushOnReconnect,
  createSyncEnginePushScheduler,
  type SyncEngineEventTarget,
  type SyncEngineFlushOnReconnect,
  type SyncEnginePushDeps,
  type SyncEnginePushResult,
  type SyncEnginePushScheduler,
  type SyncEnginePushSchedulerDeps,
  type SyncEnginePushSchedulerOptions,
} from "@sergeant/api-client";
import type {
  RecoverDeadLetterResult,
  RecoverDeadLetterTarget,
  SyncOpOutboxStatusCounts,
} from "@sergeant/db-schema/sqlite";

const CATCH_UP_DELAY_MS = 2_000;

export interface SentryBreadcrumb {
  readonly category: string;
  readonly level: "debug" | "info" | "warning" | "error";
  readonly message: string;
  readonly data?: Record<string, unknown>;
}

export interface SyncEngineWriterRuntime {
  start(): void;
  stop(): void;
  flushNow(): Promise<SyncEnginePushResult>;
  notifyEnqueued(): void;
  getStatus(userId: string): Promise<SyncOpOutboxStatusCounts>;
  recoverAllDeadLetters(): Promise<RecoverDeadLetterResult>;
}

export interface SyncEngineWriterDeps {
  readonly pushDeps: SyncEnginePushDeps;
  readonly setInterval: (handler: () => void, ms: number) => unknown;
  readonly clearInterval: (handle: unknown) => void;
  readonly eventTarget: SyncEngineEventTarget;
  readonly getStatus: (userId: string) => Promise<SyncOpOutboxStatusCounts>;
  /**
   * Скоуп власника цей шар НЕ передає — він оперує чергою, а не сесією.
   * `userId` домішує адаптер у `singleton.ts`, де є `resolveUserId`; саме
   * тому тип тут `RecoverDeadLetterTarget`, а не `…Selector`.
   */
  readonly recoverDeadLetter: (
    target: RecoverDeadLetterTarget,
  ) => Promise<RecoverDeadLetterResult>;
  readonly addBreadcrumb?: (breadcrumb: SentryBreadcrumb) => void;
  readonly captureException?: (
    error: unknown,
    context?: Record<string, unknown>,
  ) => void;
  readonly createScheduler?: (
    deps: SyncEnginePushSchedulerDeps,
    options: SyncEnginePushSchedulerOptions,
  ) => SyncEnginePushScheduler;
  readonly createReconnect?: (
    deps: {
      readonly target: SyncEngineEventTarget;
      readonly scheduler: Pick<SyncEnginePushScheduler, "flushNow">;
      readonly onFlushError?: (err: unknown) => void;
      readonly onFlushComplete?: (result: SyncEnginePushResult) => void;
      readonly isDocumentVisible?: () => boolean;
    },
    options: { readonly kind: "online" },
  ) => SyncEngineFlushOnReconnect;
  readonly intervalMs: number;
  readonly limit: number;
  readonly originDeviceId?: string;
  readonly onTickComplete?: (result: SyncEnginePushResult) => void;
}

export function createSyncEngineWriterRuntime(
  deps: SyncEngineWriterDeps,
): SyncEngineWriterRuntime {
  let scheduler: SyncEnginePushScheduler | null = null;
  let reconnect: SyncEngineFlushOnReconnect | null = null;
  let started = false;

  const addBreadcrumb = deps.addBreadcrumb;
  const captureException = deps.captureException;

  const onTickComplete = (result: SyncEnginePushResult) => {
    addBreadcrumb?.({
      category: "sync.v2.push",
      level: "info",
      message: "sync v2 push tick complete",
      data: toBreadcrumbData(result),
    });
    deps.onTickComplete?.(result);
  };

  const onTickError = (error: unknown) => {
    captureException?.(error, { scope: "sync-v2-push-tick" });
  };

  const onSkippedTick = () => {
    addBreadcrumb?.({
      category: "sync.v2.push",
      level: "debug",
      message: "sync v2 push tick skipped while in flight",
    });
  };

  const ensureScheduler = (): SyncEnginePushScheduler => {
    if (scheduler) return scheduler;
    const createScheduler =
      deps.createScheduler ?? createSyncEnginePushScheduler;
    const options: SyncEnginePushSchedulerOptions = {
      intervalMs: deps.intervalMs,
      limit: deps.limit,
      catchUpDelayMs: CATCH_UP_DELAY_MS,
      ...(deps.originDeviceId === undefined
        ? {}
        : { originDeviceId: deps.originDeviceId }),
    };
    scheduler = createScheduler(
      {
        push: deps.pushDeps,
        setInterval: deps.setInterval,
        clearInterval: deps.clearInterval,
        onTickComplete,
        onTickError,
        onSkippedTick,
      },
      options,
    );
    return scheduler;
  };

  const ensureReconnect = (): SyncEngineFlushOnReconnect => {
    if (reconnect) return reconnect;
    const createReconnect =
      deps.createReconnect ?? createSyncEngineFlushOnReconnect;
    // Планувальник сповіщає про завершення push один раз для всіх очікувачів.
    reconnect = createReconnect(
      {
        target: deps.eventTarget,
        scheduler: ensureScheduler(),
        onFlushError: (error) =>
          captureException?.(error, { scope: "sync-v2-flush-on-reconnect" }),
      },
      { kind: "online" },
    );
    return reconnect;
  };

  const flushAndReport = (scope: string): void => {
    ensureScheduler()
      .flushNow()
      .catch((error: unknown) => {
        captureException?.(error, { scope });
      });
  };

  return {
    start(): void {
      if (started) return;
      started = true;
      ensureScheduler().start();
      ensureReconnect();
    },
    stop(): void {
      if (!started) return;
      started = false;
      scheduler?.stop();
      reconnect?.dispose();
      reconnect = null;
    },
    flushNow(): Promise<SyncEnginePushResult> {
      return ensureScheduler().flushNow();
    },
    notifyEnqueued(): void {
      flushAndReport("sync-v2-push-on-enqueue");
    },
    getStatus(userId: string): Promise<SyncOpOutboxStatusCounts> {
      return deps.getStatus(userId);
    },
    async recoverAllDeadLetters(): Promise<RecoverDeadLetterResult> {
      const result = await deps.recoverDeadLetter({ all: true });
      await ensureScheduler().flushNow();
      return result;
    },
  };
}

function toBreadcrumbData(
  result: SyncEnginePushResult,
): Record<string, number> {
  return {
    drained: result.drained,
    pushed: result.pushed,
    retried: result.retried,
    rejected: result.rejected,
  };
}
