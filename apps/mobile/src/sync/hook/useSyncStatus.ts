/**
 * Lightweight read-only hook that feeds `SyncStatusIndicator`.
 *
 * Now that the mobile sync v2 writer-runtime is wired into
 * `apps/mobile/app/_layout.tsx` (`bootSyncEngineWriter`), the hook
 * bridges the runtime's `getStatus()` reader (counts of `pending` /
 * `rejected` / `dead_letter` outbox rows) onto the legacy shape that
 * `SyncStatusIndicator.tsx` already consumes:
 *   - `queuedCount = pending`
 *   - `dirtyCount  = rejected + dead_letter`
 *   - `isOnline`  bridges `@react-native-community/netinfo` directly
 *     (same pattern as `useIsOffline` in `OfflineBanner.tsx`).
 *
 * Until the runtime has booted (e.g. very first frame after
 * `setStorageReady(true)`, or when a native build skips the SQLite
 * module), the hook falls through to the idle snapshot, which keeps
 * `SyncStatusIndicator` in its "Синк: on" pill instead of flashing a
 * stale syncing state. Web counterpart —
 * `apps/web/src/core/syncEngine/syncEngineWriter.ts` — uses the same
 * `getStatus().pending` shape; this file is its mobile read-side mirror.
 */
import { useEffect, useState } from "react";
import NetInfo, { type NetInfoState } from "@react-native-community/netinfo";
import { useUser } from "@sergeant/api-client/react";

import { getSyncEngineWriter } from "@/core/syncEngine/singleton";

export interface SyncStatusState {
  dirtyCount: number;
  queuedCount: number;
  isOnline: boolean;
}

const POLL_INTERVAL_MS = 5_000;

export function useSyncStatus(): SyncStatusState {
  const { data } = useUser();
  const userId = data?.user?.id ?? null;
  const [isOnline, setIsOnline] = useState(true);
  const [counts, setCounts] = useState<{
    userId: string;
    queuedCount: number;
    dirtyCount: number;
  } | null>(null);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    let readSequence = 0;
    let latestSuccessfulRead = 0;

    const readStatus = async (): Promise<void> => {
      const runtime = getSyncEngineWriter();
      if (runtime === null) {
        // Runtime not booted yet — keep idle snapshot. The poll
        // interval below will pick it up on the next tick.
        return;
      }
      const sequence = ++readSequence;
      try {
        const counts = await runtime.getStatus(userId);
        if (cancelled || sequence < latestSuccessfulRead) return;
        latestSuccessfulRead = sequence;
        setCounts({
          userId,
          queuedCount: counts.pending,
          dirtyCount: counts.rejected + counts.dead_letter,
        });
      } catch {
        // `getStatus()` failure must never break the indicator —
        // the writer-runtime already routes its own errors through
        // `captureException`. Keep the previous state.
      }
    };

    void readStatus();
    const handle = setInterval(() => {
      void readStatus();
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(handle);
    };
  }, [userId]);

  useEffect(() => {
    let cancelled = false;
    const unsubscribeNetInfo = NetInfo.addEventListener(
      (netState: NetInfoState) => {
        if (cancelled) return;
        setIsOnline(
          netState.isConnected !== false &&
            netState.isInternetReachable !== false,
        );
      },
    );

    return () => {
      cancelled = true;
      unsubscribeNetInfo();
    };
  }, []);

  const activeCounts = counts?.userId === userId ? counts : null;
  return {
    dirtyCount: activeCounts?.dirtyCount ?? 0,
    queuedCount: activeCounts?.queuedCount ?? 0,
    isOnline,
  };
}
