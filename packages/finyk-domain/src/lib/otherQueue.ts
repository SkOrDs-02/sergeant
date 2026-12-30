/**
 * Last validated: 2026-12-30
 * Status: Active
 *
 * Черга «Розібрати «Інше»» (спека `docs/work/specs/finyk-smart-categorization.md`,
 * етап 4): банківські витрати без категорії, згруповані за мерчантом. Одне
 * правило мерчанта закриває всю групу.
 *
 * Операція без літер в описі (номер картки) сюди не потрапляє: ключа мерчанта
 * в неї немає, тож і правило на неї неможливе.
 */
import type { Transaction, TxSplitsMap } from "../domain/types.js";
import { isForeignAccountTx } from "./foreignAccountTx.js";
import {
  merchantKeyNeedingModel,
  merchantModelVerdict,
  type MerchantModelDecisions,
} from "./merchantModelCategory.js";
import {
  merchantRuleLabelOf,
  type MerchantRuleIndex,
} from "./merchantRules.js";
import { txTimeMs } from "./transactions.js";

export interface OtherQueueGroup {
  merchantKey: string;
  label: string;
  count: number;
  /** Сума в копійках; операції валютних рахунків без курсу в неї не входять. */
  totalMinor: number;
  /** Найновіша операція групи: з неї беруться підпис, дата й підказка моделі. */
  latest: Transaction;
}

export interface OtherQueueInput {
  transactions: readonly Transaction[];
  /** ЯВНІ вибори людини, не ефективна мапа з правилами. */
  txCategories: Readonly<Record<string, string | undefined>>;
  txSplits?: TxSplitsMap | undefined;
  excludedTxIds?: ReadonlySet<string> | undefined;
  merchantRules?: MerchantRuleIndex | null | undefined;
  customCategories?: readonly unknown[] | undefined;
  modelDecisions?: MerchantModelDecisions | null | undefined;
}

/** Групи від найбільшої суми. */
export function buildOtherQueue({
  transactions,
  txCategories,
  txSplits = {},
  excludedTxIds,
  merchantRules,
  customCategories = [],
  modelDecisions,
}: OtherQueueInput): OtherQueueGroup[] {
  const groups = new Map<string, OtherQueueGroup>();
  for (const tx of transactions) {
    if (!(tx.amount < 0)) continue;
    if (excludedTxIds?.has(tx.id) || txSplits[tx.id]?.length) continue;
    const merchantKey = merchantKeyNeedingModel(
      tx,
      txCategories[tx.id],
      merchantRules,
      customCategories,
    );
    if (!merchantKey) continue;
    const amount = isForeignAccountTx(tx) ? 0 : Math.abs(tx.amount);
    const group = groups.get(merchantKey);
    if (!group) {
      groups.set(merchantKey, {
        merchantKey,
        label: merchantRuleLabelOf(tx),
        count: 1,
        totalMinor: amount,
        latest: tx,
      });
      continue;
    }
    group.count += 1;
    group.totalMinor += amount;
    if (txTimeMs(tx.time) > txTimeMs(group.latest.time)) {
      group.latest = tx;
      group.label = merchantRuleLabelOf(tx);
    }
  }
  return [...groups.values()]
    .filter(
      (g) =>
        !merchantModelVerdict(
          g.latest,
          modelDecisions,
          null,
          merchantRules,
          customCategories,
        )?.auto,
    )
    .sort(
      (a, b) =>
        b.totalMinor - a.totalMinor ||
        a.merchantKey.localeCompare(b.merchantKey, "uk"),
    );
}
