/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * «Покласти куплене в комору» зі списку покупок.
 *
 * Що робить: кожна позначена позиція їде в комору структурно (назва +
 * розібрана кількість), зі списку прибирається ЛИШЕ те, що справді лягло.
 * Позиція з неясною одиницею («Нутелла 350» - шт чи г?) лишається в списку,
 * а питання показується тут же, на вкладці «Покупки» (раніше воно жило в
 * памʼяті на вкладці «Комора», а позиція зі списку зникала). Після дії тост
 * «N позицій у коморі» з «Повернути».
 *
 * AI-CONTEXT: питання не зберігає копію позиції, а ВИВОДИТЬСЯ з позначених
 * позицій списку: у стані лежать лише id тих, кого вже спитали. Тому воно
 * повертається, коли людина пішла з вкладки (чи з модуля) і повернулась, а
 * позиції лишились позначеними, і показує свіжу кількість. Id переживають
 * розмонтування модуля в `ASKED_SHOP_IDS` (памʼять сесії, не сховище).
 *
 * AI-CONTEXT: кожна зміна кількості пише подію `replenish` (ADR-0077) -
 * це робить `upsertItemForAutoImport`; відкат іде через `revertReplenish`
 * (чекпойнт `adjust`), журнал не мутується.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { pluralUa } from "@sergeant/shared";
import type { useToast } from "@shared/hooks/useToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import {
  canonicalFoodKey,
  matchFoodName,
  type PantryItem,
} from "../lib/pantryTextParser";
import { rememberAmbiguousUnitChoice } from "../lib/pantryAmbiguousUnitMemory";
import type { AmbiguousPantryUnit } from "../lib/pantryAmbiguousUnitMemory";
import { shoppingItemToPantryItem } from "../lib/shoppingToPantry";
import { pickShoppingEntries } from "../lib/shoppingListRestore";
import {
  joinToastSentences,
  pantryNotMergedMessage,
} from "../lib/pantryNotMerged";
import type { UseShoppingListResult } from "./useShoppingList";
import type { useNutritionPantries } from "./useNutritionPantries";
import { resolveAmbiguousItemWithMemory } from "./usePantryReplenishWrite";

type PantryController = ReturnType<typeof useNutritionPantries>;
type Toast = ReturnType<typeof useToast>;

interface ReadyEntry {
  shopId: string;
  item: PantryItem;
}

/** Id позицій списку, про які вже питали; живе довше за розмонтований модуль. */
const ASKED_SHOP_IDS = new Set<string>();

/** Лише для тестів: скинути памʼять питань між кейсами. */
export function resetAskedShoppingUnits(): void {
  ASKED_SHOP_IDS.clear();
}

interface AmbiguousEntry {
  shopId: string;
  item: PantryItem;
}

export interface ShoppingToPantry {
  /** Позначені позиції, які можна класти (без тих, що чекають відповіді). */
  readyCount: number;
  addCheckedToPantry: () => void;
  /** Неоднозначні позиції для питання «шт чи г?». */
  ambiguousItems: PantryItem[];
  /** id позицій списку, що чекають відповіді (для позначки в рядку). */
  ambiguousShopIds: ReadonlySet<string>;
  resolveAmbiguous: (idx: number, unit: AmbiguousPantryUnit) => void;
  dismissAmbiguous: (idx: number) => void;
}

export function useShoppingToPantry({
  shopping,
  pantry,
  toast,
}: {
  shopping: UseShoppingListResult;
  pantry: PantryController;
  toast: Toast;
}): ShoppingToPantry {
  const [asked, setAsked] = useState<ReadonlySet<string>>(
    () => new Set(ASKED_SHOP_IDS),
  );
  useEffect(() => {
    ASKED_SHOP_IDS.clear();
    for (const id of asked) ASKED_SHOP_IDS.add(id);
  }, [asked]);
  // Тост-відкат читає свіжий стан у мить тапу, а не знімок моменту дії.
  const shoppingRef = useRef(shopping);
  const pantryRef = useRef(pantry);
  useEffect(() => {
    shoppingRef.current = shopping;
    pantryRef.current = pantry;
  });

  // Питання стосується лише позначеної позиції з досі неясною одиницею:
  // зняту з позначки чи прибрану, а також ту, що вже має запамʼятану
  // одиницю, воно не заслуговує (інакше при повторній позначці воно
  // вискакувало б само).
  const live = useMemo<AmbiguousEntry[]>(
    () =>
      shopping.checkedItems
        .filter((i) => asked.has(i.id))
        .map((i) => ({
          shopId: i.id,
          item: resolveAmbiguousItemWithMemory(shoppingItemToPantryItem(i)),
        }))
        .filter((e) => e.item.name && e.item.ambiguousQty),
    [shopping.checkedItems, asked],
  );
  if (live.length !== asked.size) setAsked(new Set(live.map((e) => e.shopId)));
  const ambiguousShopIds = useMemo(
    () => new Set(live.map((e) => e.shopId)),
    [live],
  );

  const commit = useCallback(
    (entries: ReadyEntry[]) => {
      if (entries.length === 0) return;
      // Прибрані позиції (а не знімок усього списку): «Повернути» поверне
      // лише їх, нічого не стерши з того, що додали за цей час.
      const ids = new Set(entries.map((e) => e.shopId));
      const removed = pickShoppingEntries(
        shoppingRef.current.shoppingList,
        (i) => ids.has(i.id),
      );
      const p = pantryRef.current;
      // Позиції без кількості, яких у коморі не було: «Повернути» мусить
      // прибрати саме їх (лінії відкату є лише для позицій з кількістю).
      const newBare = entries
        .filter(
          (e) =>
            e.item.qty == null &&
            !p.pantryItems.some(
              (x) => matchFoodName(x.name) === matchFoodName(e.item.name),
            ),
        )
        .map((e) => e.item.name);
      const lines = p.upsertItemForAutoImport(
        entries.map((e) => e.item),
        { silent: true },
      );
      shoppingRef.current.removeItems(entries.map((e) => e.shopId));
      const n = entries.length;
      // Кількість, що лягла окремим рядком (несумісні одиниці), іде в той
      // самий тост: один зведений, а не два поспіль.
      const separated = lines.filter((l) => l.rowId);
      const base = `${n} ${pluralUa(n, {
        one: "позиція",
        few: "позиції",
        many: "позицій",
      })} у коморі`;
      showUndoToast(toast, {
        msg: separated.length
          ? joinToastSentences([base, pantryNotMergedMessage(separated)])
          : base,
        onUndo: () => {
          pantryRef.current.revertReplenish(lines);
          for (const name of newBare) pantryRef.current.removeItem(name);
          shoppingRef.current.restoreItems(removed);
        },
      });
    },
    [toast],
  );

  const addCheckedToPantry = useCallback(() => {
    const ready: ReadyEntry[] = [];
    const asking: AmbiguousEntry[] = [];
    for (const shopItem of shoppingRef.current.checkedItems) {
      if (ambiguousShopIds.has(shopItem.id)) continue;
      const item = resolveAmbiguousItemWithMemory(
        shoppingItemToPantryItem(shopItem),
      );
      if (!item.name) continue;
      if (item.ambiguousQty) asking.push({ shopId: shopItem.id, item });
      else ready.push({ shopId: shopItem.id, item });
    }
    if (asking.length > 0)
      setAsked((cur) => new Set([...cur, ...asking.map((e) => e.shopId)]));
    commit(ready);
  }, [ambiguousShopIds, commit]);

  const resolveAmbiguous = useCallback(
    (idx: number, unit: AmbiguousPantryUnit) => {
      const entry = live[idx];
      if (!entry) return;
      rememberAmbiguousUnitChoice(canonicalFoodKey(entry.item.name), unit);
      // Кількість беремо з позиції списку зараз, а не зі знімка на момент
      // питання: людина могла її виправити. Якщо одиниця вже ясна - лишаємо.
      const current = shoppingRef.current.checkedItems.find(
        (i) => i.id === entry.shopId,
      );
      if (!current) return;
      const fresh = shoppingItemToPantryItem(current);
      const { ambiguousQty, ...rest } = fresh;
      const item: PantryItem = ambiguousQty ? { ...rest, unit } : fresh;
      setAsked((cur) => new Set([...cur].filter((id) => id !== entry.shopId)));
      commit([{ shopId: entry.shopId, item }]);
    },
    [live, commit],
  );

  const dismissAmbiguous = useCallback(
    (idx: number) => {
      const entry = live[idx];
      if (!entry) return;
      setAsked((cur) => new Set([...cur].filter((id) => id !== entry.shopId)));
    },
    [live],
  );

  const readyCount = shopping.checkedItems.filter(
    (i) => !ambiguousShopIds.has(i.id),
  ).length;

  return {
    readyCount,
    addCheckedToPantry,
    ambiguousItems: live.map((e) => e.item),
    ambiguousShopIds,
    resolveAmbiguous,
    dismissAmbiguous,
  };
}
