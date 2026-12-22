/**
 * Last validated: 2026-12-22
 * Status: Active
 */
import { useCallback, useState } from "react";
import type { useTransactionFilters } from "./useTransactionFilters";

export function useTransactionsSearchToggle({
  searchActive,
  setSearchQuery,
}: Pick<
  ReturnType<typeof useTransactionFilters>,
  "searchActive" | "setSearchQuery"
>) {
  // Рядок пошуку живе за значком лупи; запит із адреси відкриває його сам.
  // Закриття прибирає запит: інакше список лишився б звуженим без пояснення.
  const [searchRequested, setSearchRequested] = useState(false);
  const searchOpen = searchRequested || searchActive;
  const toggleSearch = useCallback(() => {
    if (searchOpen) setSearchQuery("");
    setSearchRequested(!searchOpen);
  }, [searchOpen, setSearchQuery]);
  return { searchOpen, toggleSearch };
}
