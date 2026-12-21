/**
 * Last validated: 2026-07-05
 * Status: Active
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useSqliteTickOverlay } from "@shared/hooks/useSqliteTickOverlay";
import {
  loadShoppingList,
  persistShoppingList,
  toggleShoppingItem,
  removeCheckedItems,
  getCheckedItems,
  migrateShoppingListCategories,
  addManualShoppingItem,
  mergeGeneratedShoppingList,
  type AddShoppingItemInput,
  type ShoppingCategory,
  type ShoppingItem,
  type ShoppingList,
} from "../lib/shoppingListStorage";
import { getCachedNutritionSqliteState } from "../lib/sqliteReader";
import { useNutritionSqliteReadTick } from "../lib/sqliteReadGate";
import {
  restoreShoppingEntries,
  type RemovedShoppingEntry,
} from "../lib/shoppingListRestore";
import { usePantryFirstPullPending } from "./usePantryFirstPullPending";

const SHOPPING_NOT_SAVED =
  "Список не збережено: хмара ще не підтягнулась. Спробуй за хвилину.";

export interface UseShoppingListResult {
  shoppingList: ShoppingList;
  toggle: (categoryName: string, itemId: string) => void;
  clearChecked: () => void;
  clearAll: () => void;
  preview: ShoppingCategory[] | null;
  setPreview: (next: ShoppingCategory[] | null) => void;
  previewGeneratedList: (
    categories: ShoppingCategory[] | null | undefined,
  ) => void;
  setGeneratedList: (categories: ShoppingCategory[] | null | undefined) => void;
  addItem: (input: AddShoppingItemInput) => void;
  checkedItems: ShoppingItem[];
  /** Прибирає позиції за id (ті, що справді лягли в комору). */
  removeItems: (ids: readonly string[]) => void;
  /** Повертає прибрані позиції за id (undo), решту списку не чіпає. */
  restoreItems: (entries: readonly RemovedShoppingEntry[]) => void;
  /** Новий пристрій чекає першого pull: список порожній, ввід заблоковано. */
  syncing: boolean;
  /** Останній запис не зберігся (гейт до першого pull); порожній рядок — усе гаразд. */
  storageErr: string;
}

export function useShoppingList(): UseShoppingListResult {
  const sqliteCacheTick = useNutritionSqliteReadTick();
  const [shoppingList, setShoppingList] = useSqliteTickOverlay<ShoppingList>(
    sqliteCacheTick,
    () => {
      const cache = getCachedNutritionSqliteState();
      return cache.refreshedAt === null
        ? undefined
        : migrateShoppingListCategories(cache.shoppingList);
    },
    () => loadShoppingList(),
  );

  // Те саме, що у воді: запис, відкинутий гейтом «до першого pull», не
  // зникає мовчки. Помилка лише після дії людини, не після монтування.
  const editedRef = useRef(false);
  const [storageErr, setStorageErr] = useState("");
  useEffect(() => {
    const ok = persistShoppingList(shoppingList);
    if (editedRef.current) setStorageErr(ok ? "" : SHOPPING_NOT_SAVED);
  }, [shoppingList]);

  const firstPullPending = usePantryFirstPullPending();
  const syncing = firstPullPending && shoppingList.categories.length === 0;

  const toggle = useCallback(
    (categoryName: string, itemId: string) => {
      editedRef.current = true;
      setShoppingList((list) => toggleShoppingItem(list, categoryName, itemId));
    },
    [setShoppingList],
  );

  const clearChecked = useCallback(() => {
    editedRef.current = true;
    setShoppingList((list) => removeCheckedItems(list));
  }, [setShoppingList]);

  const clearAll = useCallback(() => {
    editedRef.current = true;
    setShoppingList({ categories: [] });
  }, [setShoppingList]);

  const removeItems = useCallback(
    (ids: readonly string[]) => {
      if (ids.length === 0) return;
      editedRef.current = true;
      const drop = new Set(ids);
      setShoppingList((list) => ({
        ...list,
        categories: list.categories
          .map((cat) => ({
            ...cat,
            items: cat.items.filter((item) => !drop.has(item.id)),
          }))
          .filter((cat) => cat.items.length > 0),
      }));
    },
    [setShoppingList],
  );

  const restoreItems = useCallback(
    (entries: readonly RemovedShoppingEntry[]) => {
      editedRef.current = true;
      setShoppingList((list) => restoreShoppingEntries(list, entries));
    },
    [setShoppingList],
  );

  const [preview, setPreview] = useState<ShoppingCategory[] | null>(null);
  const previewGeneratedList = useCallback(
    (next: ShoppingCategory[] | null | undefined) => setPreview(next ?? []),
    [],
  );
  const setGeneratedList = useCallback(
    // Merge, не replace: ручні позиції (`source: "manual"`) переживають
    // регенерацію AI-списку — див. `mergeGeneratedShoppingList`.
    (categories: ShoppingCategory[] | null | undefined) => {
      editedRef.current = true;
      setShoppingList((list) => mergeGeneratedShoppingList(list, categories));
    },
    [setShoppingList],
  );

  const addItem = useCallback(
    (input: AddShoppingItemInput) => {
      if (syncing) return;
      editedRef.current = true;
      setShoppingList((list) => addManualShoppingItem(list, input));
    },
    [setShoppingList, syncing],
  );

  const checkedItems = getCheckedItems(shoppingList);

  return {
    shoppingList,
    toggle,
    clearChecked,
    clearAll,
    preview,
    setPreview,
    previewGeneratedList,
    setGeneratedList,
    addItem,
    checkedItems,
    removeItems,
    restoreItems,
    syncing,
    storageErr,
  };
}
