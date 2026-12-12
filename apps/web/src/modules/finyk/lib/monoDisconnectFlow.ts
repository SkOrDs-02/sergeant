/**
 * Відключення Monobank і видалення збереженої банківської історії.
 *
 * Рішення власника 2026-11-29: при відключенні людину питають, лишити
 * історію (типово) чи видалити операції банку. Порядок викликів завжди
 * `disconnect()` → `deleteData()`: сервер повертає 409 `MONO_STILL_CONNECTED`,
 * доки підключення існує.
 *
 * AI-CONTEXT: історія банку живе у ТРЬОХ місцях: Postgres (чистить
 * `DELETE /api/mono/data`), SQLite-дзеркало цього пристрою
 * (`finyk_mono_*`, чистить `purgeLocalMonoMirror`) і кеші React Query. Без
 * другого кроку overlay у `useMonobankWebhook` повертав би дзеркало, коли
 * мережевий зріз порожній, і видалені операції лишались би в списку,
 * статистиці, готівці й AI-контексті.
 */
import type { QueryClient } from "@tanstack/react-query";
import { apiQueryKeys } from "@sergeant/api-client/react";
import type { MeResponse } from "@sergeant/api-client";
import { logger } from "@shared/lib";
import { monoWebhookApi } from "@shared/api";
import { messages } from "@shared/i18n/uk";
import { finykKeys, hubKeys } from "@shared/lib/api/queryKeys";
import { emitHubBus } from "@shared/lib/modules/hubBus";
import { getSqliteDb } from "../../../core/db/sqlite";
import { migrateFinyk } from "./clientMigrate";
import { clearMonoFirstConnectedAt } from "./bankHistory";
import { clearMonoMirror } from "./monoMirror";
import { dropFinykMonoMirrorCache } from "./monoMirrorReader";
import { notifyFinykMonoMirrorRefresh } from "./monoMirrorGate";

type MonoDeleteDataResponse = Awaited<
  ReturnType<typeof monoWebhookApi.deleteData>
>;

export type MonoFlowStep = "disconnect" | "delete";

/**
 * - `unsupported`: 404/405, старий сервер (фронт деплоїться раніше за бекенд);
 * - `auth`: 401/403, потрібен новий вхід;
 * - `rate_limit`: 429;
 * - `still_connected`: 409 `MONO_STILL_CONNECTED`;
 * - `other`: усе інше (мережа, 5xx).
 */
export type MonoFlowErrorKind =
  "unsupported" | "auth" | "rate_limit" | "still_connected" | "other";

export class MonoFlowError extends Error {
  readonly step: MonoFlowStep;
  readonly kind: MonoFlowErrorKind;
  constructor(step: MonoFlowStep, kind: MonoFlowErrorKind) {
    super(`mono ${step} failed: ${kind}`);
    this.name = "MonoFlowError";
    this.step = step;
    this.kind = kind;
  }
}

/** Duck-typing: працює і з `ApiError`, і з будь-якою помилкою зі `status`. */
export function classifyMonoError(error: unknown): MonoFlowErrorKind {
  if (!error || typeof error !== "object") return "other";
  const { status, body } = error as { status?: unknown; body?: unknown };
  const code =
    body && typeof body === "object"
      ? (body as { code?: unknown }).code
      : undefined;
  if (code === "MONO_STILL_CONNECTED") return "still_connected";
  if (status === 404 || status === 405) return "unsupported";
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "rate_limit";
  return "other";
}

/**
 * Копія помилки кроку. `afterDisconnect`: банк уже відключено, тож для
 * збою видалення «Не вдалося видалити» було б неповною правдою.
 */
export function monoFlowErrorMessage(
  error: unknown,
  opts: { afterDisconnect?: boolean; fallback?: string } = {},
): string {
  const m = messages.finyk.monoDisconnect.errors;
  const flowError = error instanceof MonoFlowError ? error : null;
  switch (flowError?.kind) {
    case "unsupported":
      return m.serverLater;
    case "auth":
      return m.reauth;
    case "rate_limit":
      return m.rateLimit;
    case "still_connected":
      return m.stillConnected;
    default:
      break;
  }
  if (flowError?.step === "disconnect") return m.disconnectFailed;
  if (opts.afterDisconnect) return m.deleteFailedAfterDisconnect;
  return opts.fallback ?? m.deleteFailed;
}

/** Код відповіді 409 при підключенні, коли на акаунті лишилась чужа історія. */
export function isForeignHistoryConflict(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { status, body } = error as { status?: unknown; body?: unknown };
  if (status !== 409 || !body || typeof body !== "object") return false;
  return (body as { code?: unknown }).code === "MONO_HISTORY_FROM_OTHER_CLIENT";
}

/** Id користувача з кешу `me` (той самий підхід, що в `useMonobankWebhook`). */
export function readCachedUserId(queryClient: QueryClient): string | null {
  const me = queryClient.getQueryData<MeResponse>(apiQueryKeys.me.current());
  return me?.user?.id ?? null;
}

/** Прибирає кеші банку, які після відключення/видалення вже не можна показувати. */
function dropMonoQueryCaches(queryClient: QueryClient): void {
  queryClient.removeQueries({
    queryKey: finykKeys.monoWebhookTransactionsPrefix,
  });
  queryClient.removeQueries({ queryKey: finykKeys.monoWebhookAccounts });
  queryClient.removeQueries({ queryKey: finykKeys.monoWebhookJars });
  queryClient.removeQueries({ queryKey: finykKeys.monoBackfillProgress });
}

/**
 * Чистить SQLite-дзеркало цього пристрою (операції, рахунки, знімки балансів
 * користувача), памʼятний кеш дзеркала і кеші React Query, щоб операції
 * зникли одразу, без перезавантаження. Ручні записи не зачіпає.
 *
 * Кидає помилку, якщо SQLite недоступний: викликач вирішує, що з нею робити
 * (після видалення на сервері це не привід показувати «не видалилось»).
 */
export async function purgeLocalMonoMirror(
  queryClient: QueryClient,
  userId: string | null = readCachedUserId(queryClient),
): Promise<void> {
  try {
    if (userId) {
      const handle = await getSqliteDb();
      const client = handle.migrationClient();
      await migrateFinyk(client);
      await clearMonoMirror(client, userId);
    }
  } finally {
    // Памʼять і кеші скидаємо завжди: навіть якщо SQLite не відповів,
    // видалена історія не має лишатись на екрані до перезавантаження.
    dropFinykMonoMirrorCache();
    notifyFinykMonoMirrorRefresh();
    dropMonoQueryCaches(queryClient);
    void queryClient.invalidateQueries({ queryKey: finykKeys.monoSyncState });
    void queryClient.invalidateQueries({ queryKey: hubKeys.preview("finyk") });
    emitHubBus("storageUpdated", undefined);
  }
}

/**
 * Крок 1: відключення банку. Дзеркало НЕ чіпає (варіант «лишити історію»):
 * чистяться лише мережеві кеші, а дзеркало далі дає операції через overlay.
 */
export async function disconnectMonoBank(
  queryClient: QueryClient,
): Promise<void> {
  try {
    await monoWebhookApi.disconnect();
  } catch (error) {
    throw new MonoFlowError("disconnect", classifyMonoError(error));
  }
  clearMonoFirstConnectedAt();
  dropMonoQueryCaches(queryClient);
  // Не removeQueries: `hasStoredHistory` потрібен свіжий із сервера.
  await queryClient.invalidateQueries({ queryKey: finykKeys.monoSyncState });
  void queryClient.invalidateQueries({ queryKey: hubKeys.preview("finyk") });
}

/**
 * Крок 2 (лише явна дія людини): видалення банківської історії на сервері,
 * далі очищення дзеркала цього пристрою. Банк має бути вже відключений.
 */
export async function deleteMonoBankHistory(
  queryClient: QueryClient,
): Promise<MonoDeleteDataResponse> {
  let result: MonoDeleteDataResponse;
  try {
    result = await monoWebhookApi.deleteData();
  } catch (error) {
    throw new MonoFlowError("delete", classifyMonoError(error));
  }
  try {
    await purgeLocalMonoMirror(queryClient);
  } catch (error) {
    // Сервер уже видалив: це не привід показувати збій людині. Повторне
    // очищення зробить правило «інший пристрій» (`hasStoredHistory === false`).
    logger.warn(
      "[finyk.monoDisconnect] local mirror purge failed",
      error instanceof Error ? error.message : error,
    );
  }
  await queryClient.invalidateQueries({ queryKey: finykKeys.monoSyncState });
  return result;
}
