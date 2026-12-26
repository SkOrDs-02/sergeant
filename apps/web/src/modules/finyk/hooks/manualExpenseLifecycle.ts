/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Чисті допоміжні функції життєвого циклу РУЧНОГО запису Фініка: знімок
 * «сиріт» (теги, розбивка, нотатка, лінк чека), які лишаються під ключем
 * видаленого запису, і джерело запису для аналітики.
 *
 * AI-CONTEXT: undo видалення повертає запис під ТИМ САМИМ id (серверне
 * правило tombstone знято, `guardUuidPkApply`), тож усе, що висить на id,
 * має пережити вікно скасування. Тому `removeManualExpense` не чистить
 * сиріт одразу: знімок лежить у стеші, а чистка йде, коли вікно минуло
 * (`useFinykStorageMutations`). Якщо скасували вже після чистки, знімок
 * повертає все назад.
 */
import {
  linkKeyAliases,
  manualLinkKey,
} from "@sergeant/finyk-domain/domain/debtLinkKeys";
import type { ManualExpenseLinkSnapshot } from "./manualExpenseDebtLinks";
import type {
  ManualExpense,
  TxNotesMap,
  TxSplit,
  TxSplitsMap,
  TxTagsMap,
} from "./useStorage.types";

/** Звідки прийшов запис. Лише `manual` — дія людини у формі (воронка активації). */
export type ManualEntrySource = "manual" | "import" | "receipt";

/** Скільки знімків видалених записів тримаємо в памʼяті сесії. */
export const REMOVAL_STASH_LIMIT = 20;

export interface ManualExpenseOrphans {
  tags: Record<string, readonly string[]>;
  splits: Record<string, TxSplit[]>;
  notes: Record<string, string>;
}

export interface RemovedManualExpense {
  readonly ownerId: string | null;
  /** Повний запис зі сховища на момент видалення. */
  expense: ManualExpense;
  /** Привʼязки до боргів/дебіторки, зняті разом із записом. */
  links: ManualExpenseLinkSnapshot[];
  orphans: ManualExpenseOrphans;
  receiptId: number | null;
  /** Сиріт уже прибрано зі сховища (вікно undo минуло). */
  purged: boolean;
  /** Запис уже повернули («Скасувати»): знімок лишається лише для ідемпотентності. */
  restored: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

/** Обидві форми ключа запису: `manual_<id>` і сирий `<id>`. */
export function manualExpenseKeys(id: string): string[] {
  return linkKeyAliases(manualLinkKey(id));
}

function pick<T>(
  map: Readonly<Record<string, T | undefined>> | undefined,
  keys: readonly string[],
): Record<string, T> {
  const out: Record<string, T> = {};
  if (!map) return out;
  for (const k of keys) {
    const v = map[k];
    if (v !== undefined) out[k] = v;
  }
  return out;
}

export function collectManualExpenseOrphans(
  id: string,
  maps: {
    txTags: TxTagsMap | undefined;
    txSplits: TxSplitsMap | undefined;
    txNotes: TxNotesMap | undefined;
  },
): ManualExpenseOrphans {
  const keys = manualExpenseKeys(id);
  const notes = pick<string>(maps.txNotes, keys);
  return {
    tags: pick<readonly string[]>(maps.txTags, keys),
    splits: pick<TxSplit[]>(maps.txSplits as TxSplitsMap | undefined, keys),
    notes,
  };
}

export function hasManualExpenseOrphans(
  orphans: ManualExpenseOrphans,
  receiptId: number | null,
): boolean {
  return (
    receiptId !== null ||
    Object.keys(orphans.tags).length > 0 ||
    Object.keys(orphans.splits).length > 0 ||
    Object.keys(orphans.notes).length > 0
  );
}

/** Копія мапи без `keys`; та сама мапа, якщо прибирати нічого. */
export function omitKeys<T>(
  map: Record<string, T>,
  keys: readonly string[],
): Record<string, T> {
  if (!keys.some((k) => k in map)) return map;
  const out = { ...map };
  for (const k of keys) delete out[k];
  return out;
}
