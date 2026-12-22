/**
 * Last validated: 2026-12-22
 * Status: Active
 */
import { useCallback } from "react";
import { failedCopy } from "@shared/i18n/failedCopy";
import type { useToast } from "@shared/hooks/useToast";
import { exportTransactionsCsv } from "./exportTransactionsCsv";
import type { useTransactionFilters } from "./useTransactionFilters";

export function useTransactionsCsvExport(
  {
    selMonth,
    filtered,
    getEffectiveCat,
  }: Pick<
    ReturnType<typeof useTransactionFilters>,
    "selMonth" | "filtered" | "getEffectiveCat"
  >,
  toast: ReturnType<typeof useToast>,
) {
  // CSV-експорт видимого місяця. `monthKey` збирається з `selMonth` (у
  // ньому `month` — індекс 0..11, як у `Date`), щоб імʼя файла називало
  // саме той місяць, який людина бачила на екрані.
  return useCallback(
    async function exportCsv(): Promise<void> {
      const monthKey = `${selMonth.year}-${String(selMonth.month + 1).padStart(
        2,
        "0",
      )}`;
      try {
        const { count, result } = await exportTransactionsCsv(
          filtered,
          getEffectiveCat,
          monthKey,
        );
        // Закрили аркуш «Поділитись» без вибору — це не вивантаження, тост
        // «Вивантажено…» тут збрехав би.
        if (result !== "cancelled") {
          toast?.success(`Вивантажено операцій: ${count}`);
        }
      } catch {
        // Повтор безпечний: файл збирається заново з того, що на екрані. Кнопка
        // в тості теж жест користувача, тож `navigator.share` знову дозволений.
        toast?.error(failedCopy("вивантажити операції"), undefined, {
          label: "Повторити",
          onClick: () => void exportCsv(),
        });
      }
    },
    [filtered, getEffectiveCat, selMonth, toast],
  );
}
