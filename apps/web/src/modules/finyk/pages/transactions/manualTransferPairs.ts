/** Status: Active */
import type {
  Transaction,
  TxCategoriesMap,
  TxSplitsMap,
} from "@sergeant/finyk-domain/domain/types";
import type { InternalTransferSuggestion } from "@sergeant/finyk-domain/domain/transferMatching";
import {
  cancelledMerchantOf,
  findCancelledTxIds,
} from "@sergeant/finyk-domain/domain/refundMatching";
import { accountAmountOf } from "@sergeant/finyk-domain/lib/foreignAccountTx";
import { commissionOfTx } from "@sergeant/finyk-domain/lib/bankCommissions";
import { txTimeMs } from "@sergeant/finyk-domain/lib/transactions";
import { INTERNAL_TRANSFER_ID } from "../../constants";
import type {
  TransactionsMonoSlice,
  TransactionsStorageSlice,
  TxAccount,
} from "./transactionsPageTypes";

export interface TransferDetails {
  accounts: readonly TxAccount[] | undefined;
  current: readonly Transaction[];
  history: readonly Transaction[];
  excluded: ReadonlySet<string>;
  categories: TxCategoriesMap;
  splits: TxSplitsMap;
  confirm: (pair: InternalTransferSuggestion) => void;
}

export function transferDetails(
  mono: TransactionsMonoSlice,
  storage: TransactionsStorageSlice,
  confirm: TransferDetails["confirm"],
): TransferDetails | undefined {
  if (storage.storageReady === false) return undefined;
  return {
    current: mono.realTx,
    history: mono.historyTx,
    accounts: mono.accounts,
    excluded: storage.excludedTxIds,
    categories: storage.txCategories,
    splits: storage.txSplits,
    confirm,
  };
}
export function markedTransfer(tx: Transaction, override?: string | null) {
  return (
    override === INTERNAL_TRANSFER_ID ||
    tx.type === "transfer" ||
    tx.categoryId === INTERNAL_TRANSFER_ID
  );
}

// Ручний вибір серед завантажених виписок. Жодного автоматичного зіставлення.
export function availablePairs(
  id: string,
  data: TransferDetails,
): InternalTransferSuggestion[] {
  const accounts = new Set(data.accounts?.map((a) => a.id));
  const byId = new Map(
    [...data.history, ...data.current].map((t) => [t.id, t]),
  );
  const source = byId.get(id);
  const cancelled = findCancelledTxIds([...byId.values()]);
  function usable(tx: Transaction) {
    const account = tx.accountId ?? tx._accountId;
    return (
      !!account &&
      accounts.has(account) &&
      !tx.manual &&
      !tx._manual &&
      (tx.source === "mono" || tx.source === "import") &&
      !data.excluded.has(tx.id) &&
      !cancelled.has(tx.id) &&
      !cancelledMerchantOf(tx.description) &&
      !data.categories[tx.id] &&
      !markedTransfer(tx) &&
      !data.splits[tx.id]?.length &&
      Number.isSafeInteger(tx.amount) &&
      tx.amount !== 0 &&
      Number.isFinite(txTimeMs(tx.time)) &&
      tx.time > 0 &&
      accountAmountOf(tx).currencyCode === 980 &&
      tx["fxRate"] == null
    );
  }
  if (!source || !usable(source)) return [];
  const pairs: InternalTransferSuggestion[] = [];
  for (const peer of byId.values()) {
    if (
      peer.id === source.id ||
      Math.sign(peer.amount) === Math.sign(source.amount) ||
      (peer.accountId ?? peer._accountId) ===
        (source.accountId ?? source._accountId)
    )
      continue;
    const timeDeltaSeconds =
      Math.abs(txTimeMs(peer.time) - txTimeMs(source.time)) / 1000;
    if (timeDeltaSeconds > 7 * 86400 || !usable(peer)) continue;
    const outgoing = source.amount < 0 ? source : peer;
    const incoming = source.amount < 0 ? peer : source;
    const difference = -outgoing.amount - incoming.amount;
    // Не приймаємо довільну різницю за комісію. Сума з виписки незмінна.
    if (difference !== 0 && difference !== commissionOfTx(outgoing)) continue;
    pairs.push({
      incoming,
      outgoing,
      amountMinor: incoming.amount,
      timeDeltaSeconds,
    });
  }
  return pairs.sort((a, b) => a.timeDeltaSeconds - b.timeDeltaSeconds);
}
