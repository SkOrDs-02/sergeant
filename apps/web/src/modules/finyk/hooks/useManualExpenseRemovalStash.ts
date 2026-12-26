/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Стеш видалених ручних записів Фініка на вікно «Скасувати»: повний запис,
 * привʼязки до боргів і «сироти» під його id (теги, розбивка, нотатка, лінк
 * чека). Деталі й причина — `manualExpenseLifecycle.ts`.
 */
import { useEffect, useLayoutEffect, useRef } from "react";
import {
  getFinykDualWriteRuntime,
  triggerFinykDualWrite,
} from "../lib/sqliteWriter/index.js";
import { getCachedFinykSqliteState } from "../lib/sqliteReader";
import { extractFinykDualWriteState } from "../lib/sqliteWriter/extract.js";
import { restoreManualExpenseLinks } from "./manualExpenseDebtLinks";
import { UNDO_TOAST_DEFAULT_DURATION_MS } from "@sergeant/shared";
import {
  readReceiptLinks,
  removeReceiptLink,
  writeReceiptLink,
} from "../lib/receiptLinks";
import {
  REMOVAL_STASH_LIMIT,
  collectManualExpenseOrphans,
  hasManualExpenseOrphans,
  manualExpenseKeys,
  omitKeys,
  type RemovedManualExpense,
} from "./manualExpenseLifecycle";
import type { ManualExpenseLinkSnapshot } from "./manualExpenseDebtLinks";
import type { FinykStorageSlots } from "./useFinykStorageSlots";
import type {
  ManualExpense,
  TxNotesMap,
  TxSplitsMap,
} from "./useStorage.types";

export function useManualExpenseRemovalStash(slots: FinykStorageSlots) {
  const { setTxTags, setTxSplits, setTxNotes, txTags, txSplits, txNotes } =
    slots;
  // Тост переживає вихід із Фініка. Після розмонтування React уже не
  // запустить useFinykDualWriteSync, тому зберігаємо останній стан екрана.
  const detached = useRef<FinykStorageSlots | null>(null);
  useLayoutEffect(() => {
    detached.current = null;
    return () => {
      detached.current = slots;
    };
  }, [slots]);

  const lastCache = useRef<ReturnType<typeof getCachedFinykSqliteState> | null>(
    null,
  );
  // Груповий тост зберігає масив прив’язок кожного запису до завершення
  // дії. Це дає змогу відновити й записи поза лімітом короткого стешу.
  const byLinks = useRef(
    new WeakMap<readonly ManualExpenseLinkSnapshot[], RemovedManualExpense>(),
  );
  const restoreAfterUnmount = (entry: RemovedManualExpense) => {
    let prev = detached.current;
    if (!prev) return false;
    if (
      entry.restored ||
      !entry.ownerId ||
      entry.ownerId !== getFinykDualWriteRuntime()?.userId
    )
      return true;
    // Беремо свіжі борги з SQLite. У межах синхронного групового
    // повернення кеш ще не оновився, тож накопичуємо прив’язки у prev.
    const cache = getCachedFinykSqliteState();
    if (lastCache.current !== cache) {
      lastCache.current = cache;
      prev = {
        ...prev,
        manualDebts: cache.manualDebts,
        receivables: cache.receivables,
      };
    }
    const { expense, links, orphans } = entry;
    const next = {
      ...prev,
      manualExpenses: [
        expense,
        ...prev.manualExpenses.filter((e) => e.id !== expense.id),
      ],
      manualDebts: restoreManualExpenseLinks(
        prev.manualDebts,
        links.filter((l) => l.type === "debt"),
        expense.id,
      ),
      receivables: restoreManualExpenseLinks(
        prev.receivables,
        links.filter((l) => l.type === "receivable"),
        expense.id,
      ),
      ...(entry.purged && {
        txTags: { ...prev.txTags, ...orphans.tags },
        txSplits: { ...prev.txSplits, ...orphans.splits },
        txNotes: { ...prev.txNotes, ...orphans.notes },
      }),
    };
    triggerFinykDualWrite(
      extractFinykDualWriteState(prev, prev.showBalance),
      extractFinykDualWriteState(next, next.showBalance),
    );
    if (entry.purged && entry.receiptId !== null)
      writeReceiptLink(expense.id, entry.receiptId);
    // Групове повернення може послідовно змінити той самий борг.
    detached.current = next;
    entry.restored = true;
    return true;
  };

  // Ref, а не стан: нічого не рендерить.
  const removalStash = useRef(new Map<string, RemovedManualExpense>());
  // Записи, додані цією сесією, до того як рендер віддав їх у `manualExpenses`:
  // замикання рендера їх ще не бачить (undo з тосту «додано» приходить у тому
  // ж тіку), а тип запису для події видалення треба знати надійно.
  const addedThisSession = useRef(new Map<string, ManualExpense>());
  useEffect(() => {
    const stash = removalStash.current;
    return () => {
      for (const entry of stash.values()) {
        if (entry.timer !== null) clearTimeout(entry.timer);
        entry.timer = null;
      }
    };
  }, []);

  /** Прибрати сиріт видаленого запису (теги, розбивка, нотатка, лінк чека). */
  const purgeOrphans = (id: string) => {
    const entry = removalStash.current.get(id);
    if (!entry || entry.purged || entry.restored) return;
    entry.purged = true;
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.timer = null;
    const keys = manualExpenseKeys(id);
    if (Object.keys(entry.orphans.tags).length > 0) {
      setTxTags((prev) => omitKeys(prev, keys));
    }
    if (Object.keys(entry.orphans.splits).length > 0) {
      setTxSplits((prev: TxSplitsMap) => omitKeys(prev, keys));
    }
    if (Object.keys(entry.orphans.notes).length > 0) {
      setTxNotes((prev: TxNotesMap) => omitKeys(prev, keys));
    }
    if (entry.receiptId !== null) removeReceiptLink(id);
  };

  /** Повернути сиріт зі знімка, якщо їх уже прибрали. */
  const restoreOrphans = (id: string, entry: RemovedManualExpense) => {
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.timer = null;
    // Знімок лишається в стеші (повторний undo не дублює запис), але вдруге
    // сиріт не повертаємо: людина могла вже змінити теги.
    if (entry.restored) return;
    entry.restored = true;
    if (!entry.purged) return;
    const { tags, splits, notes } = entry.orphans;
    if (Object.keys(tags).length > 0) {
      setTxTags((prev) => ({ ...prev, ...tags }));
    }
    if (Object.keys(splits).length > 0) {
      setTxSplits((prev: TxSplitsMap) => ({ ...prev, ...splits }));
    }
    if (Object.keys(notes).length > 0) {
      setTxNotes((prev: TxNotesMap) => ({ ...prev, ...notes }));
    }
    if (entry.receiptId !== null) writeReceiptLink(id, entry.receiptId);
  };

  /**
   * Покласти знімок видаленого запису в стеш і запланувати чистку сиріт
   * після вікна скасування. Попередні відкладені чистки виконуються одразу.
   */
  const stashRemoval = (
    id: string,
    removed: ManualExpense,
    links: ManualExpenseLinkSnapshot[],
  ) => {
    const stash = removalStash.current;
    for (const pendingId of Array.from(stash.keys())) {
      if (pendingId !== id) purgeOrphans(pendingId);
    }
    const orphans = collectManualExpenseOrphans(id, {
      txTags,
      txSplits,
      txNotes,
    });
    const receiptId = readReceiptLinks()[id] ?? null;
    const entry: RemovedManualExpense = {
      ownerId: getFinykDualWriteRuntime()?.userId ?? null,
      expense: { ...removed },
      links,
      orphans,
      receiptId,
      purged: false,
      restored: false,
      timer: null,
    };
    const previous = stash.get(id);
    if (previous?.timer != null) clearTimeout(previous.timer);
    stash.delete(id);
    stash.set(id, entry);
    byLinks.current.set(links, entry);
    while (stash.size > REMOVAL_STASH_LIMIT) {
      const oldest = stash.keys().next().value;
      if (oldest === undefined) break;
      stash.delete(oldest);
    }
    if (hasManualExpenseOrphans(orphans, receiptId)) {
      entry.timer = setTimeout(
        () => purgeOrphans(id),
        UNDO_TOAST_DEFAULT_DURATION_MS + 1000,
      );
    }
  };

  return {
    removalStash,
    byLinks,
    addedThisSession,
    purgeOrphans,
    restoreAfterUnmount,
    restoreOrphans,
    stashRemoval,
  };
}
