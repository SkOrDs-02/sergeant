/**
 * Історію банку видалили з ІНШОГО пристрою (рішення власника 2026-11-29):
 * сервер каже `status: "disconnected"` і `hasStoredHistory === false`, а
 * локальне дзеркало ще непорожнє, тож пристрій чистить його теж.
 * `hasStoredHistory === undefined` (старий сервер, поле не віддає) означає
 * «невідомо»: нічого не чіпаємо.
 */
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { logger } from "@shared/lib";
import type { MonoSyncState } from "@shared/api";
import { purgeLocalMonoMirror } from "../lib/monoDisconnectFlow";

export function useMonoRemoteHistoryPurge({
  active,
  userId,
  syncState,
  hasLocalHistory,
}: {
  /** Лише boot-екземпляр (`enabled && writeMirror`), щоб не бігти двічі. */
  active: boolean;
  userId: string | null;
  syncState: MonoSyncState | null;
  hasLocalHistory: boolean;
}) {
  const queryClient = useQueryClient();
  const status = syncState?.status;
  const hasStoredHistory = syncState?.hasStoredHistory;

  useEffect(() => {
    if (!active || !userId) return;
    if (status !== "disconnected" || hasStoredHistory !== false) return;
    if (!hasLocalHistory) return;
    void purgeLocalMonoMirror(queryClient, userId).catch((err) => {
      logger.warn(
        "[finyk.monoMirror] purge after remote history deletion failed",
        err instanceof Error ? err.message : err,
      );
    });
  }, [active, userId, status, hasStoredHistory, hasLocalHistory, queryClient]);
}
