/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Масові дії режиму «Вибрати» (IW1), які йдуть поверх `useTransactionSelection`:
 *   - «Видалити N ручні»: лише ручні записи вибору, з підтвердженням і
 *     «Скасувати» в тості (undo відновлює всі, `addManualExpense` за id бере
 *     повний запис зі сховища, як свайп-видалення);
 *   - «Повернути у статистику»: дзеркало «Не враховувати»: знімає явне
 *     виключення з вибраних і повертає його за «Скасувати».
 * Банківські операції не видаляються: якщо вибір змішаний, дія стосується
 * лише ручних, а кнопка каже скільки.
 */
import { useCallback, useMemo, useState } from "react";
import { pluralUa } from "@sergeant/shared";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import type { useToast } from "@shared/hooks/useToast";
import { finykOpsMessages } from "@shared/i18n/uk.finykOps";
import type { ManualExpense } from "@sergeant/finyk-domain/domain/personalization";
import type { ManualExpenseLinkSnapshot } from "../../hooks/manualExpenseDebtLinks";

const copy = finykOpsMessages.batch;
const MANUAL_ID_PREFIX = "manual_";

export interface UseBatchManualActionsParams {
  selectedIds: ReadonlySet<string>;
  excludedStatTxIds: string[] | undefined;
  toggleExcludeFromStats: (id: string) => void;
  manualExpenses: ManualExpense[] | undefined;
  removeManualExpense:
    ((id: string) => ManualExpenseLinkSnapshot[] | void) | undefined;
  addManualExpense:
    | ((
        expense: Omit<ManualExpense, "id"> & { id?: string },
        restoredLinks?: readonly ManualExpenseLinkSnapshot[],
      ) => void)
    | undefined;
  exitSelectMode: () => void;
  toast: ReturnType<typeof useToast>;
}

export function manualRecordsPhrase(n: number): string {
  return `${n} ${pluralUa(n, {
    one: copy.recordOne,
    few: copy.recordFew,
    many: copy.recordMany,
  })}`;
}

/** «3 ручні», «1 ручний», «5 ручних»: кількість із узгодженим прикметником. */
export function manualCountPhrase(n: number): string {
  return `${n} ${pluralUa(n, {
    one: copy.manualOne,
    few: copy.manualFew,
    many: copy.manualMany,
  })}`;
}

export function useBatchManualActions({
  selectedIds,
  excludedStatTxIds,
  toggleExcludeFromStats,
  manualExpenses,
  removeManualExpense,
  addManualExpense,
  exitSelectMode,
  toast,
}: UseBatchManualActionsParams) {
  const [deleteConfirm, setDeleteConfirm] = useState(false);

  /** Записи ручних витрат із вибору (за наявними в сховищі, не за рядками списку). */
  const selectedManual = useMemo(() => {
    const byId = new Map((manualExpenses ?? []).map((e) => [String(e.id), e]));
    const out: ManualExpense[] = [];
    for (const id of selectedIds) {
      if (!id.startsWith(MANUAL_ID_PREFIX)) continue;
      const record = byId.get(id.slice(MANUAL_ID_PREFIX.length));
      if (record) out.push(record);
    }
    return out;
  }, [selectedIds, manualExpenses]);

  const canDeleteManual =
    selectedManual.length > 0 && !!removeManualExpense && !!addManualExpense;

  const applyBatchDelete = useCallback(() => {
    setDeleteConfirm(false);
    if (!removeManualExpense || !addManualExpense) return;
    const removed: Array<{
      record: ManualExpense;
      links: ManualExpenseLinkSnapshot[];
    }> = [];
    for (const record of selectedManual) {
      const links = removeManualExpense(String(record.id)) ?? [];
      removed.push({ record, links });
    }
    exitSelectMode();
    if (removed.length === 0) return;
    showUndoToast(toast, {
      msg: copy.deleted.replace(
        "{records}",
        manualRecordsPhrase(removed.length),
      ),
      onUndo: () => {
        // Знімок повний (id, дата, сума, рахунок): запасний варіант, якщо
        // сховище вже забуло запис; звичайно `addManualExpense` бере його за id.
        for (const { record, links } of removed)
          addManualExpense(record, links);
      },
    });
  }, [
    selectedManual,
    removeManualExpense,
    addManualExpense,
    exitSelectMode,
    toast,
  ]);

  // Усі вибрані вже виключені явно: кнопка «Не враховувати» стає «Повернути у статистику».
  const allSelectedExcluded =
    selectedIds.size > 0 &&
    Array.from(selectedIds).every((id) =>
      (excludedStatTxIds ?? []).includes(id),
    );

  const applyBatchInclude = useCallback(() => {
    const includedNow: string[] = [];
    for (const id of selectedIds) {
      if ((excludedStatTxIds ?? []).includes(id)) {
        toggleExcludeFromStats(id);
        includedNow.push(id);
      }
    }
    exitSelectMode();
    if (includedNow.length > 0) {
      showUndoToast(toast, {
        msg: copy.includedInStats
          .replace("{n}", String(includedNow.length))
          .replace("{noun}", operationsNoun(includedNow.length)),
        onUndo: () => {
          for (const id of includedNow) toggleExcludeFromStats(id);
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
    selectedManual,
    canDeleteManual,
    deleteConfirm,
    setDeleteConfirm,
    applyBatchDelete,
    allSelectedExcluded,
    applyBatchInclude,
  };
}

function operationsNoun(n: number): string {
  return pluralUa(n, {
    one: "операція",
    few: "операції",
    many: "операцій",
  });
}
