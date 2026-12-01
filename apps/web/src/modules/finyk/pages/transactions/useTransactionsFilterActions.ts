/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Обвʼязка нових фільтрів «Операцій» (IW1) між сторінкою й `useTransactionFilters`:
 * діапазон дат з аркуша (з підтяганням банку в дзеркало), збережені фільтри
 * (зберегти, застосувати, видалити з «Скасувати») і знімок поточного набору.
 */
import { useCallback, useMemo } from "react";
import type { useToast } from "@shared/hooks/useToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { finykOpsMessages } from "@shared/i18n/uk.finykOps";
import { parseKyivDate } from "@shared/lib/time/kyivTime";
import { shiftDayKey } from "@sergeant/finyk-domain/domain/weekSlices";
import { useSavedTxFilters } from "../../hooks/useSavedTxFilters";
import type { TxAdvancedFilters } from "./transactionAdvancedFilters";
import type {
  SavedTxFilter,
  SavedTxFilterRange,
  TxFilterSnapshot,
} from "./savedTxFilters";

const copy = finykOpsMessages.saved;

interface FiltersSlice {
  filter: string;
  setFilter: (next: string) => void;
  advancedFilters: TxAdvancedFilters;
  setAdvancedFilters: (next: TxAdvancedFilters) => void;
  rangeFilter: SavedTxFilterRange | null;
  setRangeFilter: (next: SavedTxFilterRange | null) => void;
  scope: "month" | "all";
  setScope: (next: "month" | "all") => void;
  loadedFromDayKey: string | null;
}

export function useTransactionsFilterActions({
  filters,
  fetchRange,
  toast,
}: {
  filters: FiltersSlice;
  /** Підтягує банківський діапазон у дзеркало (ISO-межі); без банку відсутній. */
  fetchRange: ((from: string, to: string) => Promise<unknown>) | undefined;
  toast: ReturnType<typeof useToast>;
}) {
  const saved = useSavedTxFilters();
  const { filter, advancedFilters, rangeFilter } = filters;
  const { setFilter, setAdvancedFilters, setRangeFilter } = filters;

  const current = useMemo<TxFilterSnapshot>(
    () => ({ tab: filter, advanced: advancedFilters, range: rangeFilter }),
    [filter, advancedFilters, rangeFilter],
  );

  const loadRange = useCallback(
    (range: SavedTxFilterRange | null) => {
      if (!range || !fetchRange) return;
      const from = parseKyivDate(range.fromKey);
      const to = parseKyivDate(shiftDayKey(range.toKey, 1));
      if (!from || !to) return;
      // Fire-and-forget, як `goMonth`: відмова банку лишає локальні дані.
      Promise.resolve(fetchRange(from.toISOString(), to.toISOString())).catch(
        () => {},
      );
    },
    [fetchRange],
  );

  const applySheet = useCallback(
    (next: TxAdvancedFilters, range: SavedTxFilterRange | null) => {
      setAdvancedFilters(next);
      setRangeFilter(range);
      loadRange(range);
    },
    [setAdvancedFilters, setRangeFilter, loadRange],
  );

  const applySaved = useCallback(
    (entry: SavedTxFilter) => {
      setFilter(entry.tab);
      setAdvancedFilters(entry.advanced);
      setRangeFilter(entry.range);
      loadRange(entry.range);
    },
    [setFilter, setAdvancedFilters, setRangeFilter, loadRange],
  );

  const saveCurrent = useCallback(
    (name: string, snapshot: TxFilterSnapshot) => {
      const entry = saved.save(name, snapshot);
      toast.success(copy.saved.replace("{name}", entry.name));
    },
    [saved, toast],
  );

  const removeSaved = useCallback(
    (entry: SavedTxFilter) => {
      saved.remove(entry.id);
      showUndoToast(toast, {
        msg: copy.deleted.replace("{name}", entry.name),
        onUndo: () => saved.restore(entry),
      });
    },
    [saved, toast],
  );

  // «Шукати в усіх місяцях»: перемикач біля пошуку й у порожньому стані.
  const { scope, setScope, loadedFromDayKey } = filters;
  const scopeControl = useMemo(
    () => ({
      all: scope === "all",
      onChange: (all: boolean) => setScope(all ? "all" : "month"),
      loadedFromDayKey,
    }),
    [scope, setScope, loadedFromDayKey],
  );

  return {
    scopeControl,
    savedFilters: saved.filters,
    current,
    applySheet,
    applySaved,
    saveCurrent,
    removeSaved,
  };
}
