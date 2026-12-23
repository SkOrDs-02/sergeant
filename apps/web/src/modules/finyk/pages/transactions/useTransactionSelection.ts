import { useCallback, useEffect, useRef, useState } from "react";
import { pluralUa } from "@sergeant/shared";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { useListSelection } from "@shared/hooks/useListSelection";
import type { useToast } from "@shared/hooks/useToast";
import type {
  Transaction,
  TxCategoriesMap,
  TxSplit,
} from "@sergeant/finyk-domain/domain/types";
import type { ManualExpense } from "@sergeant/finyk-domain/domain/personalization";
import { CASH_ACCOUNT_ID } from "@sergeant/finyk-domain/constants";
import type { ManualExpenseLinkSnapshot } from "../../hooks/manualExpenseDebtLinks";

// Ukrainian one / few / many noun plural for "операція" (operation/transaction)
// with grammatical case selector. Inline because the only consumers are the
// batch-undo toasts below — if a third caller appears, promote to
// `@shared/lib/pluralize`.
type OpsCase = "nom" | "acc" | "gen";
const OPS_FORMS: Record<OpsCase, readonly [string, string, string]> = {
  nom: ["операція", "операції", "операцій"],
  acc: ["операцію", "операції", "операцій"],
  gen: ["операції", "операцій", "операцій"],
};
function pluralizeOps(n: number, c: OpsCase = "acc"): string {
  const [one, few, many] = OPS_FORMS[c];
  return pluralUa(n, { one, few, many });
}

export interface UseTransactionSelectionParams {
  hiddenTxIds: string[];
  excludedStatTxIds: string[] | undefined;
  txCategories: TxCategoriesMap;
  hideTx: (id: string) => void;
  toggleExcludeFromStats: (id: string) => void;
  overrideCategory: (id: string, catId: string | null) => void;
  setSplitTx: (id: string, splits: TxSplit[] | null) => void;
  setTxNote: (id: string, note: string | null) => void;
  removeManualExpense:
    ((id: string) => ManualExpenseLinkSnapshot[] | void) | undefined;
  addManualExpense:
    | ((
        expense: Omit<ManualExpense, "id"> & { id?: string },
        restoredLinks?: readonly ManualExpenseLinkSnapshot[],
      ) => void)
    | undefined;
  onEditManualExpense: ((id: string) => void) | undefined;
  toast: ReturnType<typeof useToast>;
}

export interface UseTransactionSelectionResult {
  selectMode: boolean;
  setSelectMode: (v: boolean) => void;
  selectedIds: Set<string>;
  toggleSelect: (id: string) => void;
  selectAll: (ids: readonly string[]) => void;
  exitSelectMode: () => void;
  batchCatPicker: boolean;
  setBatchCatPicker: (v: boolean) => void;
  applyBatchCategory: (catId: string) => void;
  applyBatchHide: () => void;
  /** `true`, коли вибрано хоча б одну операцію і всі вони вже приховані. */
  allSelectedHidden: boolean;
  /** Повертає вибрані приховані операції у список (зворотне до `applyBatchHide`). */
  applyBatchUnhide: () => void;
  applyBatchExclude: () => void;
  /** Stable handler: TxRow → swipe-hide on real (non-manual) transactions. */
  stableSwipeHideTx: (id: string) => void;
  /** Stable handler: TxRow → swipe-delete on a manual expense. */
  stableSwipeDeleteManual: (tx: Transaction) => void;
  /** Stable handler: TxRow → "edit manual" inline action. */
  stableOnEditManual: (manualId?: string) => void;
  /** Stable handler: TxRow → "hide" inline action. */
  stableHideTx: (id: string) => void;
  /** Stable handler: TxRow → category override picker. */
  stableOverrideCategory: (id: string, catId: string | null) => void;
  /** Stable handler: TxRow → split editor confirm. */
  stableSetSplitTx: (id: string, splits: TxSplit[] | null) => void;
  /** Stable handler: TxRow → note edit. */
  stableSetTxNote: (id: string, note: string | null) => void;
}

/**
 * State + side-effect handlers for batch selection on the Transactions
 * page. Owns:
 *   - `selectMode` toggle and `selectedIds` set
 *   - batch category / hide / exclude actions with undo toasts
 *   - stable identity wrappers around row-level callbacks so memoized
 *     `<TxListItem>` rows don't re-render whenever an unrelated parent
 *     state changes (the wrappers read the latest fn from `handlersRef`)
 */
export function useTransactionSelection({
  hiddenTxIds,
  excludedStatTxIds,
  txCategories,
  hideTx,
  toggleExcludeFromStats,
  overrideCategory,
  setSplitTx,
  setTxNote,
  removeManualExpense,
  addManualExpense,
  onEditManualExpense,
  toast,
}: UseTransactionSelectionParams): UseTransactionSelectionResult {
  // R2-UX-12 · Generic select-mode/`selectedIds`/`toggleSelect` core now
  // lives in the shared `useListSelection` hook so other modules (Їжа,
  // Фізрук, Рутина) can adopt the same batch pattern. This hook keeps only
  // the Finyk-specific batch *actions* (category/hide/exclude with undo)
  // and the stable row-handler wrappers.
  const {
    selectMode,
    setSelectMode,
    selectedIds,
    toggleSelect,
    selectAll,
    exitSelectMode: clearSelection,
  } = useListSelection<string>();
  const [batchCatPicker, setBatchCatPicker] = useState(false);

  // Stable refs for handlers used by memoized row — avoids re-rendering all
  // visible rows whenever any unrelated parent state changes. Sync the ref
  // through `useEffect` so we don't allocate a fresh object on every render —
  // only when one of the source handlers actually changes identity (F22).
  const handlersRef = useRef({
    hideTx,
    hiddenTxIds,
    overrideCategory,
    setSplitTx,
    setTxNote,
    removeManualExpense,
    addManualExpense,
    onEditManualExpense,
    toast,
  });
  useEffect(() => {
    handlersRef.current = {
      hideTx,
      hiddenTxIds,
      overrideCategory,
      setSplitTx,
      setTxNote,
      removeManualExpense,
      addManualExpense,
      onEditManualExpense,
      toast,
    };
  }, [
    hideTx,
    hiddenTxIds,
    overrideCategory,
    setSplitTx,
    setTxNote,
    removeManualExpense,
    addManualExpense,
    onEditManualExpense,
    toast,
  ]);

  const stableHideTx = useCallback((id: string) => {
    const {
      hideTx: toggle,
      hiddenTxIds: hidden,
      toast: currentToast,
    } = handlersRef.current;
    const wasHidden = hidden.includes(id);
    toggle(id);
    showUndoToast(currentToast, {
      msg: wasHidden ? "Операцію повернуто" : "Операцію приховано",
      onUndo: () => toggle(id),
    });
  }, []);
  const stableOverrideCategory = useCallback(
    (id: string, catId: string | null) =>
      handlersRef.current.overrideCategory(id, catId),
    [],
  );
  const stableSetSplitTx = useCallback(
    (id: string, splits: TxSplit[] | null) =>
      handlersRef.current.setSplitTx?.(id, splits),
    [],
  );
  const stableSetTxNote = useCallback(
    (id: string, note: string | null) =>
      handlersRef.current.setTxNote?.(id, note),
    [],
  );
  const stableOnEditManual = useCallback((manualId?: string) => {
    const fn = handlersRef.current.onEditManualExpense;
    if (typeof fn === "function" && typeof manualId === "string") fn(manualId);
  }, []);
  const stableSwipeHideTx = useCallback((id: string) => {
    const {
      hideTx: toggle,
      hiddenTxIds: hidden,
      toast: currentToast,
    } = handlersRef.current;
    const wasHidden = hidden.includes(id);
    toggle(id);
    showUndoToast(currentToast, {
      msg: wasHidden ? "Операцію повернуто" : "Операцію приховано",
      onUndo: () => toggle(id),
    });
  }, []);
  const stableSwipeDeleteManual = useCallback((tx: Transaction) => {
    const { removeManualExpense, addManualExpense, toast } =
      handlersRef.current;
    if (!removeManualExpense || !addManualExpense) return;
    const manualId = tx.manualId ?? tx._manualId;
    if (!manualId) return;
    // `_category` is a legacy back-compat field surfaced by the
    // `manual: true` row in `manualExpenseToTransaction`. It is not on
    // the canonical `Transaction` interface but the runtime payload may
    // still carry it — read it through an unknown cast for the snapshot.
    const legacyCategory = (tx as { _category?: unknown })._category;
    // Sign is the single source of truth for kind (manualExpenseToTransaction
    // makes income positive, expense negative) — deriving it here means undo
    // resurrects the record under its original kind instead of silently
    // defaulting back to expense.
    const isIncome = Number(tx.amount || 0) > 0;
    // Знімок несе `id`: undo повертає запис під тим самим id, і
    // `addManualExpense` за ним знаходить ПОВНИЙ запис, який
    // `removeManualExpense` зберіг у сховищі (разом з `account`, якого рядок
    // списку не має: інакше готівкова витрата поверталась би «Без рахунку»).
    // Поля нижче — лише запасний варіант, якщо знімка в сховищі нема;
    // готівку відновлюємо з `accountId` рядка.
    const snapshot: Omit<ManualExpense, "id"> & { id: string } = {
      id: String(manualId),
      date: tx.time
        ? new Date(tx.time * 1000).toISOString()
        : // eslint-disable-next-line no-restricted-syntax -- UTC wall-clock fallback when tx.time is missing, not a day-boundary calc.
          new Date().toISOString(),
      description: String(tx.description || ""),
      amount: Math.abs(Number(tx.amount || 0) / 100),
      category: String(legacyCategory || tx.categoryId || "інше"),
      kind: isIncome ? "income" : "expense",
      ...(tx.accountId === CASH_ACCOUNT_ID ? { account: "cash" as const } : {}),
    };
    // Привʼязки до боргів, зняті разом із записом, повертаються під
    // `manual_<newId>` (`data-24`): інакше undo гасив би борг уже без платежу.
    const removedLinks = removeManualExpense(String(manualId)) ?? [];
    showUndoToast(toast, {
      msg: isIncome ? "Надходження видалено" : "Витрату видалено",
      onUndo: () => addManualExpense(snapshot, removedLinks),
    });
  }, []);

  // Wrap the shared `clear` (which resets selectMode + selectedIds) with
  // the Finyk-only concern of closing the batch category picker.
  const exitSelectMode = useCallback(() => {
    clearSelection();
    setBatchCatPicker(false);
  }, [clearSelection]);

  // useCallback — використовується у batch-панелі; стабільний handler
  // дозволяє безпечно мемоїзувати toolbar у майбутньому.
  const applyBatchCategory = useCallback(
    (catId: string) => {
      // Snapshot the previous override (or `null` for "default category")
      // for every selected id so the undo can restore each row to whatever
      // category it had before the batch — including rows that previously
      // had no override.
      const prev: Array<[string, string | null]> = [];
      for (const id of selectedIds) {
        prev.push([id, txCategories?.[id] ?? null]);
      }
      for (const [id] of prev) overrideCategory(id, catId);
      exitSelectMode();
      if (prev.length > 0) {
        showUndoToast(toast, {
          msg: `Категорію змінено для ${prev.length} ${pluralizeOps(prev.length, "gen")}`,
          onUndo: () => {
            for (const [id, prevCat] of prev) overrideCategory(id, prevCat);
          },
        });
      }
    },
    [selectedIds, overrideCategory, exitSelectMode, txCategories, toast],
  );

  const applyBatchHide = useCallback(() => {
    // Capture which ids were *newly* hidden so the undo doesn't accidentally
    // un-hide rows the user had already hidden manually before entering
    // select-mode. `hideTx` is a toggle, so calling it again on the same id
    // restores visibility.
    const hiddenNow: string[] = [];
    for (const id of selectedIds) {
      if (!hiddenTxIds.includes(id)) {
        hideTx(id);
        hiddenNow.push(id);
      }
    }
    exitSelectMode();
    if (hiddenNow.length > 0) {
      showUndoToast(toast, {
        msg: `Приховано ${hiddenNow.length} ${pluralizeOps(hiddenNow.length, "acc")}`,
        onUndo: () => {
          for (const id of hiddenNow) hideTx(id);
        },
      });
    }
  }, [selectedIds, hiddenTxIds, hideTx, exitSelectMode, toast]);

  // Перемикач «Приховати» ↔ «Показати» у тулбарі: коли ВСІ вибрані вже
  // приховані, `applyBatchHide` нічого б не зробив (він пропускає приховані),
  // тож приховану ручну/імпортовану операцію не було б чим повернути —
  // аркуш ручного запису перемикача прихованості не має. `hideTx` — toggle,
  // тому для показу той самий виклик, а undo ховає ці id назад.
  const allSelectedHidden =
    selectedIds.size > 0 &&
    Array.from(selectedIds).every((id) => hiddenTxIds.includes(id));

  const applyBatchUnhide = useCallback(() => {
    const shownNow: string[] = [];
    for (const id of selectedIds) {
      if (hiddenTxIds.includes(id)) {
        hideTx(id);
        shownNow.push(id);
      }
    }
    exitSelectMode();
    if (shownNow.length > 0) {
      showUndoToast(toast, {
        msg: `Показано ${shownNow.length} ${pluralizeOps(shownNow.length, "acc")}`,
        onUndo: () => {
          for (const id of shownNow) hideTx(id);
        },
      });
    }
  }, [selectedIds, hiddenTxIds, hideTx, exitSelectMode, toast]);

  const applyBatchExclude = useCallback(() => {
    // Same toggle/snapshot pattern as applyBatchHide — capture the ids that
    // were newly excluded and call `toggleExcludeFromStats` again on undo.
    const excludedNow: string[] = [];
    for (const id of selectedIds) {
      if (!(excludedStatTxIds || []).includes(id)) {
        toggleExcludeFromStats(id);
        excludedNow.push(id);
      }
    }
    exitSelectMode();
    if (excludedNow.length > 0) {
      showUndoToast(toast, {
        msg: `Виключено зі статистики: ${excludedNow.length} ${pluralizeOps(excludedNow.length, "acc")}`,
        onUndo: () => {
          for (const id of excludedNow) toggleExcludeFromStats(id);
        },
      });
    }
  }, [
    selectedIds,
    excludedStatTxIds,
    toggleExcludeFromStats,
    exitSelectMode,
    toast,
  ]);

  return {
    selectMode,
    setSelectMode,
    selectedIds,
    toggleSelect,
    selectAll,
    exitSelectMode,
    batchCatPicker,
    setBatchCatPicker,
    applyBatchCategory,
    applyBatchHide,
    allSelectedHidden,
    applyBatchUnhide,
    applyBatchExclude,
    stableSwipeHideTx,
    stableSwipeDeleteManual,
    stableOnEditManual,
    stableHideTx,
    stableOverrideCategory,
    stableSetSplitTx,
    stableSetTxNote,
  };
}
