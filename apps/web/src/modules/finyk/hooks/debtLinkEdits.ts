/**
 * Last validated: 2026-12-28
 * Status: Active
 *
 * Чисті правки привʼязок одного боргу чи дебіторки. Запис у сховище робить
 * `useFinykStorageMutations`.
 */
import type {
  LinkedTxMeta,
  LinkedTxRole,
} from "@sergeant/finyk-domain/domain/debtEngine";
import { linkKeyAliases } from "@sergeant/finyk-domain/domain/debtLinkKeys";

export interface DebtLinkItem {
  id: string;
  linkedTxIds?: string[];
  txLinks?: Record<string, LinkedTxMeta>;
  autoLinkDismissedTxIds?: string[];
}

/** «Ні» на пропозиції або відвʼязана авто-привʼязка: більше не пропонувати. */
export function withDismissedSuggestion<T extends DebtLinkItem>(
  item: T,
  txId: string,
): T {
  const dismissed = item.autoLinkDismissedTxIds ?? [];
  return dismissed.includes(txId)
    ? item
    : { ...item, autoLinkDismissedTxIds: [...dismissed, txId] };
}

/** Привʼязка з роллю; `role: null` знімає. */
export function withLinkedTxRole<T extends DebtLinkItem>(
  item: T,
  txId: string,
  type: "debt" | "receivable",
  role: LinkedTxRole | null,
  amountUAH: number,
  meta?: { auto?: boolean },
): T {
  const linked = item.linkedTxIds ?? [];
  const txLinks = { ...item.txLinks };
  // Ручний запис має дві форми ключа (`X` / `manual_X`, `debtLinkKeys`):
  // відвʼязування знімає обидві, привʼязування лишає одну (`data-24`).
  const aliases = linkKeyAliases(txId);
  if (role === null) {
    const autoKey = aliases.find((k) => txLinks[k]?.auto === true);
    for (const k of aliases) delete txLinks[k];
    const next: T = {
      ...item,
      linkedTxIds: linked.filter((x) => !aliases.includes(x)),
      txLinks,
    };
    return type === "debt" && autoKey !== undefined
      ? withDismissedSuggestion(next, autoKey)
      : next;
  }
  for (const k of aliases) if (k !== txId) delete txLinks[k];
  txLinks[txId] = {
    role,
    amount: Math.abs(amountUAH),
    ...(meta?.auto ? { auto: true } : {}),
  };
  const others = linked.filter((x) => x === txId || !aliases.includes(x));
  return {
    ...item,
    linkedTxIds: others.includes(txId) ? others : [...others, txId],
    txLinks,
  };
}
