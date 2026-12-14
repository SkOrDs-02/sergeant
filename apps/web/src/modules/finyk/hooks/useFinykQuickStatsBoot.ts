import { useEffect } from "react";
import { useKyivDayNow } from "@shared/hooks/useKyivDayNow";
import { buildFinykExcludedTxIds } from "@sergeant/finyk-domain";
import { assetTransferTxIds } from "@sergeant/finyk-domain/domain/assets";
import { manualExpenseToTransaction } from "@sergeant/finyk-domain/domain/transactions";
import { getLimitBudgets } from "@sergeant/finyk-domain/domain/budget";
import { collectRefundCredits } from "@sergeant/finyk-domain/lib/refundCredits";
import { buildMerchantRuleIndex } from "@sergeant/finyk-domain/lib/merchantRules";
import { withMerchantRuleOverrides } from "@sergeant/finyk-domain/lib/merchantRuleOverrides";
import { readMerchantModelDecisions } from "../lib/merchantCategoryDecisions";
import { latestFxRatesFromTransactions } from "../lib/fxRates";
import { useFinykMonoMirrorTick } from "../lib/monoMirrorGate";
import { getVisibleFinykMonoMirrorState } from "../lib/monoMirrorReader";
import { useFinykSqliteReadTick } from "../lib/sqliteReadGate";
import { getCachedFinykSqliteState } from "../lib/sqliteReader";
import { writeFinykQuickStatsSnapshot } from "./useFinykQuickStatsWriter";

/**
 * Restores the derived Hub snapshot after authenticated SQLite boot/pull.
 *
 * The snapshot itself is intentionally not cloud-synced. It is rebuilt from
 * the canonical SQLite state + Mono mirror, so a fresh login does not show an
 * empty Finyk card until the module screen happens to be opened.
 */
export function useFinykQuickStatsBoot(): void {
  const nowMs = useKyivDayNow();
  const sqliteTick = useFinykSqliteReadTick();
  const monoMirrorTick = useFinykMonoMirrorTick();

  useEffect(() => {
    const storage = getCachedFinykSqliteState();
    const mono = getVisibleFinykMonoMirrorState();

    // Never replace a previously useful snapshot with a partial cold-boot
    // zero while either canonical cache is still loading.
    if (!storage.refreshedAt || !mono.refreshedAt) return;

    // Zero-delta заміна ручної збірки на канонічну `buildFinykExcludedTxIds`
    // (W1-CANON-AGG стадія 2а): попередній інлайн уже мав усі чотири
    // частини, тож жодне число quick-stats не зрушило.
    const manualTxs = storage.manualExpenses.map((expense) =>
      manualExpenseToTransaction(expense),
    );
    const excludedTxIds = buildFinykExcludedTxIds({
      hiddenTxIds: storage.hiddenTransactions,
      txCategories: storage.txCategories,
      receivables: storage.receivables,
      excludedStatTxIds: storage.excludedStatTxIds,
      cashOnHand: storage.cashOnHand,
      // Банк теж: пари «списання ↔ скасування» ловляться лише коли обидві
      // ноги у вході (рішення власника 2026-10-01).
      transactions: [...manualTxs, ...mono.transactions],
      assetTransferTxIds: assetTransferTxIds(storage.manualAssets),
    });

    const allTx =
      manualTxs.length > 0
        ? [...mono.transactions, ...manualTxs]
        : mono.transactions;
    writeFinykQuickStatsSnapshot({
      nowMs,
      transactions: allTx,
      // Повернення (2026-11-29) і курси валютних підписок (OD-29-5): та сама
      // норма на хабі, що й в Огляді.
      refundCredits: collectRefundCredits({
        transactions: allTx,
        txCategories: storage.txCategories,
        excludedStatTxIds: storage.excludedStatTxIds,
        hiddenTxIds: storage.hiddenTransactions,
      }),
      fxRates: latestFxRatesFromTransactions(allTx),
      excludedTxIds,
      txSplits: storage.txSplits,
      txCategories: withMerchantRuleOverrides(
        allTx,
        storage.txCategories,
        buildMerchantRuleIndex(storage.merchantRules),
        storage.customCategories,
        readMerchantModelDecisions(),
      ),
      customCategories: storage.customCategories,
      planExpense: Number(storage.monthlyPlan?.expense || 0),
      limitsCount: getLimitBudgets(storage.budgets).length,
      subscriptions: storage.subscriptions,
      manualDebts: storage.manualDebts,
      receivables: storage.receivables,
    });
  }, [monoMirrorTick, sqliteTick, nowMs]);
}
