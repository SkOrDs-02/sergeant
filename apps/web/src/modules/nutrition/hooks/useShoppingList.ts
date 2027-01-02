/**
 * Last validated: 2026-07-05
 * Status: Active
 */
import { useCallback, useLayoutEffect, useRef, useState } from "react";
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
  setGeneratedList: (
    categories: ShoppingCategory[] | null | undefined,
  ) => boolean;
  addItem: (input: AddShoppingItemInput) => boolean;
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

  const [storageErr, setStorageErr] = useState("");
  const currentList = useRef(shoppingList);
  useLayoutEffect(() => {
    currentList.current = shoppingList;
  }, [shoppingList]);
  const updateList = useCallback(
    (update: (list: ShoppingList) => ShoppingList): boolean => {
      // Дві швидкі дії й відповідь генерації працюють з останнім прийнятим списком.
      const next = update(currentList.current);
      if (!persistShoppingList(next)) {
        setStorageErr(SHOPPING_NOT_SAVED);
        return false;
      }
      currentList.current = next;
      setStorageErr("");
      setShoppingList(next);
      return true;
    },
    [setShoppingList],
  );

  const firstPullPending = usePantryFirstPullPending();
  const syncing = firstPullPending && shoppingList.categories.length === 0;

  const toggle = useCallback(
    (categoryName: string, itemId: string) => {
      updateList((list) => toggleShoppingItem(list, categoryName, itemId));
    },
    [updateList],
  );

  const clearChecked = useCallback(() => {
    updateList(removeCheckedItems);
  }, [updateList]);

  const clearAll = useCallback(() => {
    updateList(() => ({ categories: [] }));
  }, [updateList]);

  const removeItems = useCallback(
    (ids: readonly string[]) => {
      if (ids.length === 0) return;
      const drop = new Set(ids);
      updateList((list) => ({
        ...list,
        categories: list.categories
          .map((cat) => ({
            ...cat,
            items: cat.items.filter((item) => !drop.has(item.id)),
          }))
          .filter((cat) => cat.items.length > 0),
      }));
    },
    [updateList],
  );

  const restoreItems = useCallback(
    (entries: readonly RemovedShoppingEntry[]) => {
      updateList((list) => restoreShoppingEntries(list, entries));
    },
    [updateList],
  );

  const [preview, setPreview] = useState<ShoppingCategory[] | null>(null);
  const previewGeneratedList = useCallback(
    (next: ShoppingCategory[] | null | undefined) => setPreview(next ?? []),
    [],
  );
  const setGeneratedList = useCallback(
    // Merge, не replace: ручні позиції (`source: "manual"`) переживають
    // регенерацію AI-списку — див. `mergeGeneratedShoppingList`.
    (categories: ShoppingCategory[] | null | undefined) =>
      updateList((list) => mergeGeneratedShoppingList(list, categories)),
    [updateList],
  );

  const addItem = useCallback(
    (input: AddShoppingItemInput) => {
      if (syncing) return false;
      return updateList((list) => addManualShoppingItem(list, input));
    },
    [syncing, updateList],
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
