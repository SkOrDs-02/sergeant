/**
 * Status: Active
 *
 * Збережені на пристрої відповіді на «схоже на внутрішній переказ». Їх читають
 * екран операцій і звіт тижня, щоб обидва питали про ті самі пари.
 */
import { safeReadLS } from "@shared/lib/storage/storage";
import {
  FINYK_TRANSFER_SUGGESTION_REJECTED_KEY,
  FINYK_TRANSFER_SUGGESTION_REJECTED_TX_KEY,
  FINYK_TRANSFER_SUGGESTION_SNOOZED_KEY,
} from "@sergeant/finyk-domain/storage-keys";

export interface TransferDecisions {
  rejectedPairs: Set<string>;
  rejectedTxIds: Set<string>;
  snoozedPairs: Record<string, string>;
}

function readStringSet(key: string): Set<string> {
  return new Set(safeReadLS<string[]>(key, []) ?? []);
}

export function readTransferDecisions(): TransferDecisions {
  return {
    rejectedPairs: readStringSet(FINYK_TRANSFER_SUGGESTION_REJECTED_KEY),
    rejectedTxIds: readStringSet(FINYK_TRANSFER_SUGGESTION_REJECTED_TX_KEY),
    snoozedPairs:
      safeReadLS<Record<string, string>>(
        FINYK_TRANSFER_SUGGESTION_SNOOZED_KEY,
        {},
      ) ?? {},
  };
}
