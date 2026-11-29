/**
 * Стан «банк відключено, історія лишилась» (рішення власника 2026-11-29).
 *
 * Після відключення з варіантом «лишити історію» SQLite-дзеркало пристрою
 * лишається, і overlay у `useMonobankWebhook` далі віддає його операції.
 * Інтерфейс мусить чесно це сказати, а не вдавати, що банк підключений:
 * `bankDisconnectedWithHistory` + `historyAsOf` дають дані для рядка
 * «Банк відключено · дані станом на <дата>».
 */
import { useMemo } from "react";
import type { MonoSyncState } from "@shared/api";
import { getCachedFinykMonoMirrorState } from "../lib/monoMirrorReader";
import { useFinykMonoMirrorTick } from "../lib/monoMirrorGate";

export interface MonoHistoryStatus {
  /** Банк відключено, а історія (локальна або серверна) лишилась. */
  bankDisconnectedWithHistory: boolean;
  /** Дата останньої операції в дзеркалі, інакше останній синк, інакше `null`. */
  historyAsOf: Date | null;
  /** Чи є на цьому пристрої хоч одна збережена операція чи рахунок банку. */
  hasLocalHistory: boolean;
}

export function useMonoHistoryStatus(
  syncState: MonoSyncState | null | undefined,
): MonoHistoryStatus {
  const mirrorTick = useFinykMonoMirrorTick();
  const status = syncState?.status;
  const hasStoredHistory = syncState?.hasStoredHistory;
  const lastEventAt = syncState?.lastEventAt;

  return useMemo(() => {
    // `mirrorTick` у залежностях навмисно: його зміна означає, що кеш дзеркала
    // оновлено, хоч `useMemo` його напряму не читає.
    void mirrorTick;
    const cached = getCachedFinykMonoMirrorState();
    const transactions = cached?.transactions ?? [];
    const hasLocalHistory =
      transactions.length > 0 || (cached?.accounts?.length ?? 0) > 0;

    let latestSeconds = 0;
    for (const tx of transactions) {
      if (typeof tx.time === "number" && tx.time > latestSeconds) {
        latestSeconds = tx.time;
      }
    }
    const historyAsOf =
      latestSeconds > 0
        ? new Date(latestSeconds * 1000)
        : lastEventAt
          ? new Date(lastEventAt)
          : null;

    // `false` від сервера: історію видалено, дзеркало зараз буде очищено,
    // тож «історія лишилась» казати не можна.
    const bankDisconnectedWithHistory =
      status === "disconnected" &&
      hasStoredHistory !== false &&
      (hasLocalHistory || hasStoredHistory === true);

    return { bankDisconnectedWithHistory, historyAsOf, hasLocalHistory };
  }, [mirrorTick, status, hasStoredHistory, lastEventAt]);
}
