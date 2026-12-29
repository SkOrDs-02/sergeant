import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";

import { monoWebhookApi, type MonoBackfillProgress } from "@shared/api";
import { finykKeys, hubKeys } from "@shared/lib/api/queryKeys";
import { authAwareRetry } from "@shared/lib/api/queryClient";
import { bumpMonoHistoryEpoch } from "../lib/monoHistoryEpoch";

/**
 * Poll cadence while the server reports `status === "running"`. 2 s gives a
 * noticeably-live progress bar without DDoS-ing the API. The endpoint is a
 * single in-memory map lookup so cost is negligible.
 */
const RUNNING_POLL_MS = 2_000;

/** Останній оброблений завершений прогін на QueryClient (див. ефект нижче). */
const handledRuns = new WeakMap<QueryClient, string>();

/**
 * `useMonoBackfillProgress`
 *
 * Subscribes to `GET /api/mono/backfill-progress` and polls every 2 s while
 * the server reports an in-flight job. Returns the current snapshot plus
 * convenience flags for UI rendering.
 *
 * The polling collapses automatically once the server flips status to
 * `completed`/`failed`/`idle` — React Query's `refetchInterval` accepts a
 * function-of-data so we can switch off the timer without an effect.
 *
 * Side-effects on completion:
 *  - invalidates `finykKeys.monoSyncState` (so `lastBackfillAt` refreshes),
 *  - invalidates `finykKeys.monoWebhookTransactionsPrefix` so the freshly
 *    upserted rows show up without a manual refresh,
 *  - invalidates `finykKeys.monoWebhookAccounts` (card balances),
 *  - bumps `hubKeys.preview("finyk")` for the dashboard tile.
 */
export function useMonoBackfillProgress({
  enabled = true,
}: { enabled?: boolean } = {}) {
  const queryClient = useQueryClient();

  const query = useQuery<MonoBackfillProgress>({
    queryKey: finykKeys.monoBackfillProgress,
    queryFn: ({ signal }) => monoWebhookApi.backfillProgress({ signal }),
    enabled,
    // No `staleTime`: each manual `triggerBackfill()` invalidates this key
    // and we want the next render to reflect the fresh "running" snapshot
    // without serving the stale "idle" / "completed" payload.
    staleTime: 0,
    refetchInterval: (q) =>
      q.state.data?.status === "running" ? RUNNING_POLL_MS : false,
    refetchOnWindowFocus: false,
    retry: authAwareRetry(1),
  });

  const status = query.data?.status ?? "idle";
  const isRunning = status === "running";

  // When the server flips out of `running`, fan out an invalidation across
  // the dependent caches so the UI catches up in one tick. Uses the query's
  // `dataUpdatedAt` as the trigger so we only fire once per state change.
  const completedAt = query.data?.completedAt ?? null;
  const startedAt = query.data?.startedAt ?? null;
  useEffect(() => {
    if (status !== "completed" && status !== "failed") return;
    // Ідемпотентність при кількох монтуваннях (налаштування + FinykApp): один
    // і той самий завершений прогін інвалідує кеші лише раз на QueryClient.
    const marker = `${status}|${startedAt ?? ""}|${completedAt ?? ""}`;
    if (handledRuns.get(queryClient) === marker) return;
    handledRuns.set(queryClient, marker);
    queryClient.invalidateQueries({ queryKey: finykKeys.monoSyncState });
    // Префікс, а не `monoWebhookTransactions()`: реальні ключі мають хвіст
    // `${from}|${to}`, ключ із хвостом "all" не збігається з жодним запитом.
    queryClient.invalidateQueries({
      queryKey: finykKeys.monoWebhookTransactionsPrefix,
    });
    // Бекфіл оновлює й залишки карток (`mono/accountBalance.ts` на сервері).
    queryClient.invalidateQueries({ queryKey: finykKeys.monoWebhookAccounts });
    queryClient.invalidateQueries({ queryKey: hubKeys.preview("finyk") });
    // Історичні діапазони читаються `fetchQuery` без підписників: інвалідація
    // їх не перезавантажує, тож споживачі історії слухають епоху.
    bumpMonoHistoryEpoch();
  }, [status, startedAt, completedAt, queryClient]);

  return {
    progress: query.data ?? null,
    isRunning,
    isCompleted: status === "completed",
    isFailed: status === "failed",
    isIdle: status === "idle",
  };
}
