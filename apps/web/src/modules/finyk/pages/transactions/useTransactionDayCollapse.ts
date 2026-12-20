/** Status: Active */
import type { ManualExpense } from "@sergeant/finyk-domain/domain/personalization";
import { useCallback, useEffect, useState, useRef } from "react";
import {
  findAddedManualExpenseDayKey,
  DAY_COLLAPSE_KEY,
  isDayExpanded,
  dayKeyFromTx,
  readDayCollapse,
  writeDayCollapse,
} from "./transactionsLib";
export function useTransactionDayCollapse(
  manualExpenses: ManualExpense[] | undefined,
) {
  // Day collapse/expand state. Persisted as a sparse override map:
  // absence → collapsed, крім «Сьогодні» (`isDayExpanded`).
  // Explicit boolean overrides the default and survives across sessions.
  const [todayDayKey] = useState(() =>
    dayKeyFromTx(Math.floor(Date.now() / 1000)),
  );
  const [dayOverrides, setDayOverrides] = useState(() => readDayCollapse());

  // Sync with other tabs: another Finyk tab toggling the same day should
  // immediately reflect here, matching how the rest of the module treats
  // localStorage as the single source of truth.
  useEffect(() => {
    function onStorage(e: StorageEvent) {
      if (e.key !== DAY_COLLAPSE_KEY) return;
      const next = readDayCollapse();
      // Diff before committing — a cross-tab event that doesn't actually
      // change our overrides shouldn't force a re-render (page-audit-05 F18).
      setDayOverrides((prev) =>
        JSON.stringify(prev) === JSON.stringify(next) ? prev : next,
      );
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const toggleDay = useCallback(
    (key: string) => {
      setDayOverrides((prev) => {
        const expanded = isDayExpanded(prev, key, todayDayKey);
        const next = { ...prev, [key]: !expanded };
        writeDayCollapse(next);
        return next;
      });
    },
    [todayDayKey],
  );

  // B6 · Щойно доданий ручний запис не має «зникати» у згорнутій групі.
  // Дні лишаються згорнутими за замовчуванням (inbox-style — свідоме
  // рішення нижче), але саме день створеного запису розгортаємо, щоб
  // людина побачила свою транзакцію одразу після тосту «Витрату додано».
  //
  // Чому тут, а не в місці збереження (`FinykApp` → `ManualExpenseSheet`):
  // стан розгортання живе в цьому хуці, тож ефект дивиться на прихід
  // нового запису в `manualExpenses` і покриває будь-яке джерело
  // додавання (FAB-шит, quick-add, HubChat) без прокидання коллбеків
  // через три файли.
  //
  // Розгортаємо день САМОЇ транзакції (у формі є «Не сьогодні? Змінити
  // дату»), а не сьогоднішній, і через той самий `dayOverrides` /
  // `writeDayCollapse` — стан переживає перезавантаження, а наступний
  // тап користувача по хедеру знову згортає день (ручний override
  // перемагає, бо ефект спрацьовує лише на НОВИЙ id).
  const knownManualExpenseIdsRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    const list = manualExpenses ?? [];
    const known = knownManualExpenseIdsRef.current;
    knownManualExpenseIdsRef.current = new Set(list.map((e) => e.id));
    // Перший прогін — лише baseline: список, з яким екран змонтувався,
    // не є «щойно доданим».
    if (!known) return;
    const dayKey = findAddedManualExpenseDayKey(known, list);
    if (!dayKey) return;
    setDayOverrides((prev) => {
      if (prev[dayKey]) return prev;
      const next = { ...prev, [dayKey]: true };
      writeDayCollapse(next);
      return next;
    });
  }, [manualExpenses]);

  return { todayDayKey, dayOverrides, toggleDay };
}
