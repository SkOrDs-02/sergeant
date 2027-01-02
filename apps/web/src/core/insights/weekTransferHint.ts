/**
 * Status: Active
 *
 * Скільки з витрат тижня схоже на перекази між своїми рахунками, які людина
 * ще не позначила. Звіт про них попереджає, але сам нічого не виключає:
 * позначає лише людина (рішення власника 2026-12-30, канон finyk § 11в).
 *
 * AI-CONTEXT: пари шукаються лише серед операцій цього тижня, бо посилання
 * зі звіту відкриває «Операції» з тим самим діапазоном, а картка пропозицій
 * там бачить рівно його. Ширше вікно обіцяло б пари, яких екран не покаже.
 */
import { useMemo } from "react";
import { findCancelledTxIds } from "@sergeant/finyk-domain/domain/refundMatching";
import {
  filterTransferSuggestions,
  findInternalTransferSuggestions,
} from "@sergeant/finyk-domain/domain/transferMatching";
import { weekWindowByMondayKey } from "@sergeant/finyk-domain/domain/weekSlices";
import { getTxStatAmount } from "@sergeant/finyk-domain/lib/transactions";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { readFinykStatsContext } from "@finyk/lib/lsStats";
import { getCachedFinykSqliteState } from "@finyk/lib/sqliteReader";
import { readTransferDecisions } from "@finyk/lib/transferDecisions";
import { useKyivDayNow } from "@shared/hooks/useKyivDayNow";
import { getKyivDayKey } from "@shared/lib/time/kyivTime";
import { useStorageReady } from "../db/storageReady";
import { useHubStorageBump } from "../hub/useHubStorageBump";

/** Сума в гривнях; `0`, коли схожих переказів немає. */
export function readWeekTransferHint(weekKey: string): number {
  // Поки кеш холодний, уже позначені перекази ще без категорії.
  if (getCachedFinykSqliteState().refreshedAt === null) return 0;
  const { txs, excludedTxIds, hiddenTxIds, txCategories, txSplits } =
    readFinykStatsContext();
  const { startMs, endMs } = weekWindowByMondayKey(weekKey);
  const hidden = new Set(hiddenTxIds);
  // Покупка може бути в попередньому тижні, а скасування вже в цьому.
  const cancelled = findCancelledTxIds(txs);
  const weekTxs = (txs as Transaction[]).filter((tx) => {
    const ms = Number(tx.time) * 1000;
    return (
      ms >= startMs && ms < endMs && !hidden.has(tx.id) && !cancelled.has(tx.id)
    );
  });
  const decisions = readTransferDecisions();
  return filterTransferSuggestions(
    findInternalTransferSuggestions(weekTxs, { txCategories }),
    {
      rejectedPairKeys: decisions.rejectedPairs,
      reviewedTxIds: decisions.rejectedTxIds,
      snoozedPairKeys: decisions.snoozedPairs,
      todayKey: getKyivDayKey(),
    },
  )
    .filter(({ outgoing }) => !excludedTxIds.has(outgoing.id))
    .reduce(
      (sum, { outgoing }) => sum + getTxStatAmount(outgoing, txSplits),
      0,
    );
}

export function useWeekTransferHint(weekKey: string | undefined): number {
  const ready = useStorageReady();
  const bump = useHubStorageBump();
  // «Не зараз» діє до кінця київської доби.
  const kyivNow = useKyivDayNow();
  return useMemo(() => {
    void bump;
    void kyivNow;
    return ready && weekKey ? readWeekTransferHint(weekKey) : 0;
  }, [ready, bump, kyivNow, weekKey]);
}
