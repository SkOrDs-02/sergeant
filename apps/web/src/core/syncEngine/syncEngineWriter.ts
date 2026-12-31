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
  RejectedOutboxRow,
  StaleTerminalOutboxPurgeForecast,
  SyncOpOutboxStatusCounts,
} from "@sergeant/db-schema/sqlite";
import { classifyTickError, readOnlineStatus } from "./tickErrorReport.js";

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
  getStatus(): Promise<SyncOpOutboxStatusCounts>;
  recoverAllDeadLetters(): Promise<RecoverDeadLetterResult>;
  /**
   * Термінально відхилені рядки для екрана стану синку (tech-debt
   * 2026-08-25: лічильник `rejected` існував, а тіла до нього — ні).
   * Порожній список, якщо рантайм зібрано без `listRejected`-залежності.
   */
  listRejected(): Promise<readonly RejectedOutboxRow[]>;
  /**
   * PR-T2: скільки незасинхронених рядків TTL-чистка забере найближчим
   * часом. Порожній прогноз, якщо рантайм зібрано без залежності.
   */
  getPurgeForecast(): Promise<StaleTerminalOutboxPurgeForecast>;
}

export interface SyncEngineWriterDeps {
  readonly pushDeps: SyncEnginePushDeps;
  readonly setInterval: (handler: () => void, ms: number) => unknown;
  readonly clearInterval: (handle: unknown) => void;
  readonly eventTarget: SyncEngineEventTarget;
  readonly getStatus: () => Promise<SyncOpOutboxStatusCounts>;
  readonly listRejected?: () => Promise<readonly RejectedOutboxRow[]>;
  readonly getPurgeForecast?: () => Promise<StaleTerminalOutboxPurgeForecast>;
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
    options: { readonly kind: "both" },
  ) => SyncEngineFlushOnReconnect;
  readonly intervalMs: number;
  readonly limit: number;
  /** Opt-in paced drain for queues larger than one batch. */
  readonly catchUpDelayMs?: number;
  /** Body budget to keep larger batches below the server's HTTP limit. */
  readonly maxBodyBytes?: number;
  /** Start delivering persisted rows immediately after reopening the PWA. */
  readonly flushOnStart?: boolean;
  /**
   * Trailing-debounce для `notifyEnqueued` (мс тиші після останнього
   * enqueue, перш ніж іде push). Дефолт {@link DEFAULT_ENQUEUE_DEBOUNCE_MS}.
   */
  readonly enqueueDebounceMs?: number;
  /**
   * Стеля очікування для `notifyEnqueued` (мс від першого enqueue серії):
   * безперервне введення не відкладає push довше. Дефолт
   * {@link DEFAULT_ENQUEUE_MAX_WAIT_MS}.
   */
  readonly enqueueMaxWaitMs?: number;
  readonly originDeviceId?: string;
  readonly onTickComplete?: (result: SyncEnginePushResult) => void;
}

/**
 * rel-08: кожне натискання в полі підходу ставило рядок в outbox і одразу
 * запускало push (+ pull після нього) — 24 натискання за 7 с вичерпували
 * бакет `api:v2:sync` 60/хв для ВСІХ модулів. Тому `notifyEnqueued`
 * коалесує: push іде через 1,5 с тиші, але не пізніше ніж за 5 с від
 * першого enqueue серії. Явні `flushNow` / `recoverAllDeadLetters`
 * (вихід з акаунта, кнопка) лишаються негайними.
 */
export const DEFAULT_ENQUEUE_DEBOUNCE_MS = 1_500;
export const DEFAULT_ENQUEUE_MAX_WAIT_MS = 5_000;

export function createSyncEngineWriterRuntime(
  deps: SyncEngineWriterDeps,
): SyncEngineWriterRuntime {
  let scheduler: SyncEnginePushScheduler | null = null;
  let reconnect: SyncEngineFlushOnReconnect | null = null;
  let started = false;
  let stopVersion = 0;
  let networkRetryAt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let maxWaitTimer: ReturnType<typeof setTimeout> | null = null;
  const debounceMs = deps.enqueueDebounceMs ?? DEFAULT_ENQUEUE_DEBOUNCE_MS;
  const maxWaitMs = deps.enqueueMaxWaitMs ?? DEFAULT_ENQUEUE_MAX_WAIT_MS;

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

  // Усі шляхи push (тік, старт, запис у чергу, повернення мережі) звітують
  // однаково: до `SERGEANT-WEB-1S` старт і reconnect йшли в Sentry в обхід
  // класифікатора, тобто без мітки `transport` і навіть офлайн.
  const reportPushError = (error: unknown, scope: string) => {
    // Зірваний мережею тік — штатний стан офлайн-first застосунку, а не
    // помилка. Розбір і межі глушіння — у `tickErrorReport.ts`.
    const verdict = classifyTickError(error, scope, readOnlineStatus());
    if (!verdict.report) {
      addBreadcrumb?.({
        category: "sync.v2.push",
        level: "warning",
        message: "sync v2 push failed while offline",
        data: { scope },
      });
      return;
    }
    captureException?.(error, verdict.context);
  };
  const onTickError = (error: unknown) =>
    reportPushError(error, "sync-v2-push-tick");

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
      ...(deps.originDeviceId === undefined
        ? { intervalMs: deps.intervalMs, limit: deps.limit }
        : {
            intervalMs: deps.intervalMs,
            limit: deps.limit,
            originDeviceId: deps.originDeviceId,
          }),
      ...(deps.catchUpDelayMs === undefined
        ? {}
        : { catchUpDelayMs: deps.catchUpDelayMs }),
      ...(deps.maxBodyBytes === undefined
        ? {}
        : { maxBodyBytes: deps.maxBodyBytes }),
    };
    scheduler = createScheduler(
      {
        push: {
          ...deps.pushDeps,
          drain: (options) => {
            // SQLite відбирає рядки за часом на старті тіку. Якщо строк
            // сплив під час читання, цей тік ще не міг забрати повтор.
            if (options.now.getTime() >= networkRetryAt) networkRetryAt = 0;
            return deps.pushDeps.drain(options);
          },
          markRetry: async (id, plan) => {
            await deps.pushDeps.markRetry(id, plan);
            if (started && plan.lastError === "network" && plan.nextRetryAt) {
              // Один таймер на батч, включно з джитером останнього рядка.
              const due = Date.parse(plan.nextRetryAt);
              if (due - deps.pushDeps.now().getTime() < deps.intervalMs)
                networkRetryAt = Math.max(networkRetryAt, due);
            }
          },
        },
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
    reconnect = createReconnect(
      {
        target: deps.eventTarget,
        scheduler: ensureScheduler(),
        onFlushError: (error) =>
          reportPushError(error, "sync-v2-flush-on-reconnect"),
        onFlushComplete: () => {
          // Scheduler сповіщає про завершення тіка один раз, навіть якщо
          // кілька подій приєдналися до того самого push.
          // online міг приєднатися до ще незавершеного push або застати
          // рядок у SQLite до next_retry_at. Дочекаймося його один раз,
          // не обходячи фільтр SQLite й не прискорюючи 429/503.
          if (!started || !networkRetryAt) return;
          const delay = networkRetryAt - deps.pushDeps.now().getTime();
          networkRetryAt = 0;
          if (reconnectTimer !== null) clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(
            () => {
              reconnectTimer = null;
              flushAndReport("sync-v2-flush-on-reconnect");
            },
            Math.max(0, delay),
          );
        },
        isDocumentVisible: () =>
          typeof document !== "undefined" &&
          document.visibilityState === "visible",
      },
      { kind: "both" },
    );
    return reconnect;
  };

  const flushAndReport = (scope: string): void => {
    ensureScheduler()
      .flushNow()
      .catch((error: unknown) => {
        reportPushError(error, scope);
      });
  };

  const clearEnqueueTimers = (): void => {
    if (debounceTimer !== null) clearTimeout(debounceTimer);
    if (maxWaitTimer !== null) clearTimeout(maxWaitTimer);
    debounceTimer = null;
    maxWaitTimer = null;
  };

  const fireEnqueueFlush = (): void => {
    clearEnqueueTimers();
    flushAndReport("sync-v2-push-on-enqueue");
  };

  // Згорнута вкладка або заблокований телефон заморожують таймери, тож
  // запис, зроблений за мить до цього, чекав у черзі до наступного
  // відкриття сайту. Поки сторінка ще жива, відкладений push іде одразу.
  const onVisibilityChange = (): void => {
    if (
      debounceTimer !== null &&
      typeof document !== "undefined" &&
      document.visibilityState === "hidden"
    ) {
      fireEnqueueFlush();
    }
  };

  return {
    start(): void {
      if (started) return;
      started = true;
      ensureScheduler().start();
      ensureReconnect();
      deps.eventTarget.addEventListener("visibilitychange", onVisibilityChange);
      if (deps.flushOnStart) flushAndReport("sync-v2-push-on-start");
    },
    stop(): void {
      if (!started) return;
      started = false;
      stopVersion += 1;
      deps.eventTarget.removeEventListener(
        "visibilitychange",
        onVisibilityChange,
      );
      clearEnqueueTimers();
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      reconnectTimer = null;
      networkRetryAt = 0;
      scheduler?.stop();
      reconnect?.dispose();
      reconnect = null;
    },
    flushNow(): Promise<SyncEnginePushResult> {
      return ensureScheduler().flushNow();
    },
    notifyEnqueued(): void {
      // Trailing debounce + стеля: кожен виклик зсуває таймер тиші, а
      // таймер стелі стартує лише з першого виклику серії.
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(fireEnqueueFlush, debounceMs);
      if (maxWaitTimer === null) {
        maxWaitTimer = setTimeout(fireEnqueueFlush, maxWaitMs);
      }
    },
    getStatus(): Promise<SyncOpOutboxStatusCounts> {
      return deps.getStatus();
    },
    async listRejected(): Promise<readonly RejectedOutboxRow[]> {
      return deps.listRejected ? deps.listRejected() : [];
    },
    async getPurgeForecast(): Promise<StaleTerminalOutboxPurgeForecast> {
      return deps.getPurgeForecast
        ? deps.getPurgeForecast()
        : { count: 0, earliestPurgeAtIso: null };
    },
    async recoverAllDeadLetters(): Promise<RecoverDeadLetterResult> {
      const version = stopVersion;
      const result = await deps.recoverDeadLetter({ all: true });
      if (version !== stopVersion) return result;
      const current = ensureScheduler();
      // Активний тік міг уже прочитати чергу до відновлення цих рядків.
      // Дочікуємося його й просимо нове читання, якщо writer ще актуальний.
      if (current.isTicking()) {
        await current.flushNow().catch(() => {
          /* Помилку попереднього тіка отримує його викликач. */
        });
      }
      if (version === stopVersion) await current.flushNow();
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
