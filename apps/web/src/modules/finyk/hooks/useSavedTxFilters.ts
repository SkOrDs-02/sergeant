/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Стан збережених фільтрів «Операцій»: читання з пристрою (повторне, щойно
 * `webKVStore` прогрітий: `useStorageReady`, як у `useTransferSuggestions`),
 * додавання, видалення й повернення видаленого.
 */
import { useCallback, useState } from "react";
import { useStorageReady } from "../../../core/db/storageReady";
import {
  addSavedFilter,
  readSavedTxFilters,
  writeSavedTxFilters,
  type SavedTxFilter,
  type TxFilterSnapshot,
} from "../pages/transactions/savedTxFilters";

function newId(): string {
  return `sf_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function useSavedTxFilters() {
  const kvReady = useStorageReady();
  const [filters, setFilters] = useState<SavedTxFilter[]>(readSavedTxFilters);
  const [readWithKv, setReadWithKv] = useState(kvReady);
  if (kvReady && !readWithKv) {
    setReadWithKv(true);
    setFilters(readSavedTxFilters());
  }

  const save = useCallback(
    (name: string, snapshot: TxFilterSnapshot): SavedTxFilter => {
      const entry: SavedTxFilter = {
        id: newId(),
        name: name.trim(),
        ...snapshot,
      };
      setFilters((current) => {
        const next = addSavedFilter(current, entry);
        writeSavedTxFilters(next);
        return next;
      });
      return entry;
    },
    [],
  );

  const remove = useCallback((id: string) => {
    setFilters((current) => {
      const next = current.filter((f) => f.id !== id);
      writeSavedTxFilters(next);
      return next;
    });
  }, []);

  const restore = useCallback((entry: SavedTxFilter) => {
    setFilters((current) => {
      const next = addSavedFilter(current, entry);
      writeSavedTxFilters(next);
      return next;
    });
  }, []);

  return { filters, save, remove, restore };
}
