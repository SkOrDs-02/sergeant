import { useState, type Dispatch, type SetStateAction } from "react";
import {
  DEFAULT_PLACE_ID,
  isSamePurchaseSource,
  mergeItemsIntoPlaces,
  mergeItemsIntoPlacesDetailed,
  newPantryItemId,
  sourcesTotal,
  updatePantry,
  type Pantry,
  type PantryItemSource,
  type PlacedPantryItem,
} from "@sergeant/nutrition-domain";
import { appendNutritionPantryEvent } from "../lib/nutritionStorage";
import {
  canonicalFoodKey,
  displayFoodName,
  matchFoodName,
  normalizeUnit,
  parseLoosePantryText,
  type PantryItem,
} from "../lib/pantryTextParser";
import {
  getRememberedAmbiguousUnit,
  rememberAmbiguousUnitChoice,
  type AmbiguousPantryUnit,
} from "../lib/pantryAmbiguousUnitMemory";
import type { PantryItemsAddedEntry } from "./useNutritionPantries";

/**
 * Винесено з `useNutritionPantries.ts` (Hard Rule #18, max-lines 600) -
 * увесь шлях запису поповнення: ручний (`upsertItem`), автоімпорт Сільпо
 * (`upsertItemForAutoImport`), відкат автоімпорту (`revertReplenish`,
 * спека `docs/work/specs/silpo-pantry-auto-import.md` § «Механіка
 * відкату») і підказка «шт чи г?» (UX-4). Отримує лише те, від чого
 * реально залежить: поточні позиції (для `existsBefore`), куди класти
 * (`placeOf`) і сирий `setPantries` - решта `useNutritionPantries` про цю
 * логіку більше нічого не знає.
 */

/**
 * Лінія одного поповнення - «ключ позиції комори + додана кількість»
 * (спека § «Механіка відкату»). `isNewPosition` - позицію СТВОРИВ саме цей
 * запис (у коморі її не було до нього): «Повернути» видаляє таку позицію
 * повністю, коли відкат приводить її до нуля, а не лишає порожній рядок.
 */
export interface PantryReplenishLine {
  pantryId: string;
  itemName: string;
  addedQty: number;
  unit: string | null;
  isNewPosition: boolean;
  /** Варіант покупки, який приніс цей запис; «Повернути» прибирає саме його. */
  source: PantryItemSource | null;
  /**
   * Id окремого рядка, що ліг поруч через несумісні одиниці. «Повернути»
   * прибирає саме його за id, а не віднімає від іншого рядка тієї ж назви.
   */
  rowId?: string | null;
  /**
   * Id наявного рядка, у який ЗЛИЛОСЬ це поповнення (коли в коморі кілька рядків
   * тієї ж назви в різних вимірах). «Повернути» віднімає від нього, а не від
   * першого рядка за назвою.
   */
  targetId?: string | null;
}

export interface UsePantryReplenishWriteParams {
  /** Знімок комор цього рендеру: з нього рахується, що не злилось (`dropped`). */
  pantries: readonly Pantry[];
  pantryItems: readonly PlacedPantryItem[];
  placeOf: (name: unknown) => string;
  setPantries: Dispatch<SetStateAction<Pantry[]>>;
  /**
   * Другий аргумент: кількості, що не злились з наявною позицією
   * (несумісні одиниці: «кава 200 г» поверх «кава 2 уп») і лягли ОКРЕМИМ
   * рядком, - щоб викликач показав один зведений тост.
   */
  onItemsAdded?:
    | ((items: PantryItemsAddedEntry[], separated?: PantryItem[]) => void)
    | undefined;
}

/**
 * Єдина нормалізація для всіх шляхів наповнення комори: ручний ввід,
 * сканер, відповідь AI. Раніше AI-шлях клав `items` у стан як є, тому
 * модель, що повернула «гр» замість «г», плодила окрему позицію поруч
 * із уже наявною.
 *
 * `name` проходить через `displayFoodName`, а не через match-нормалізацію:
 * зі сканера сюди приходять бренди («Coca-Cola Zero», «Яготинське»), і
 * зіставлення все одно робиться окремим ключем.
 */
export function normalizeIncomingItems(
  raw: PantryItem | PantryItem[],
): PantryItem[] {
  return (Array.isArray(raw) ? raw : [raw])
    .map((item) => ({
      name: displayFoodName(item?.name),
      qty:
        item?.qty == null || !Number.isFinite(Number(item.qty))
          ? null
          : Number(item.qty),
      unit: item?.unit != null ? normalizeUnit(item.unit) : null,
      notes: item?.notes ?? null,
      sources: Array.isArray(item?.sources) ? item.sources : null,
    }))
    .filter((item) => item.name);
}

/**
 * Якщо цей продукт уже отримував явний вибір «шт чи г?» (UX-4), застосовує
 * його мовчки і знімає `ambiguousQty` - саме тому вдруге не питаємо про той
 * самий товар. Продукт, про який ще не питали, повертається без змін: тоді
 * прапорець доходить до UI і викликає підказку.
 */
export function resolveAmbiguousItemWithMemory(item: PantryItem): PantryItem {
  if (!item.ambiguousQty) return item;
  const remembered = getRememberedAmbiguousUnit(canonicalFoodKey(item.name));
  if (!remembered) return item;
  const { ambiguousQty: _drop, ...rest } = item;
  void _drop;
  return { ...rest, unit: remembered };
}

export function usePantryReplenishWrite({
  pantries,
  pantryItems,
  placeOf,
  setPantries,
  onItemsAdded,
}: UsePantryReplenishWriteParams) {
  // UX-4 (аудит 2026-09-01) - позиції з `upsertItem`, чиє хвостове число без
  // одиниці лишилось неоднозначним ПІСЛЯ перевірки памʼяті (нижче). Не
  // мерджаться в комору, доки людина не тапне «шт» чи «г» - один тап у
  // тому самому потоці, без модалки (`PantryAmbiguousQtyPrompt`).
  const [ambiguousPantryItems, setAmbiguousPantryItems] = useState<
    PantryItem[]
  >([]);

  // Витягнуто з колишнього тіла `upsertItem`: злиття по місцях + одна
  // 'replenish'-подія на позицію з відомою кількістю. Використовується і
  // прямим шляхом (немає неоднозначних чисел), і з дозволу підказки
  // «шт чи г?» нижче - обидва мають записати рівно те саме.
  const mergeParsedItems = (
    rawItems: PantryItem[],
    options: { silent?: boolean } = {},
  ): PantryReplenishLine[] => {
    if (!rawItems.length) return [];
    // Id призначаємо ДО злиття: і розрахунок зі знімка, і updater `setPantries`
    // бачать одні й ті самі id, тож подія й лінія відкату можуть послатись на
    // рядок, який злиття створить окремо (різні виміри: «помідор 4 шт» +
    // «помідор 2100 г»). Інакше `mergeItems` видавав би випадковий id, невідомий
    // викликачу, а подія йшла б з id НАЯВНОГО рядка (N1).
    const items = rawItems.map((it) => ({
      ...it,
      id: it.id || newPantryItemId(),
    }));
    // Місце фіксується ДО `setPantries`: і подія, і колбек нижче мають
    // читати те саме місце, яке щойно вирішило злиття, а не перерахунок
    // над уже зміненим станом. `existsBefore` - теж ДО злиття: після
    // `setPantries` кожна позиція вже «існує», і відкат (`revertReplenish`)
    // не зміг би відрізнити щойно створену від давньої.
    const placements: PantryItemsAddedEntry[] = items.map((item) => ({
      name: item.name,
      pantryId: placeOf(item.name),
    }));
    // Окремо від `placements` - той спливає в публічний `onItemsAdded`
    // (лише `{name, pantryId}`, не наш внутрішній деталь запису).
    const existsBefore = items.map((item) =>
      pantryItems.some(
        (x) => matchFoodName(x.name) === matchFoodName(item.name),
      ),
    );
    // Що не злилось, рахуємо зі знімка рендеру (не з updater-а: його React
    // може виконати відкладено). Таку кількість не губимо мовчки: вона лягає
    // окремим рядком, а людина чує про це в тості. Окремий рядок простіший і
    // чесніший за питання: перерахунок «200 г кави» в «уп» був би вигадкою.
    const { dropped, pantries: afterMerge } = mergeItemsIntoPlacesDetailed(
      pantries,
      items,
      placeOf,
    );
    // Окремий рядок, який `mergeItems` створив сам (маса проти обʼєму чи штук
    // проти грамів), коли така назва вже лежала в коморі: id рядка = id вхідної
    // позиції, і саме на нього мусить іти подія та лінія відкату.
    // Рядок, у який злилась кількість: той із наявних тієї ж назви, що змінився.
    const mergedIntoId = (
      item: PantryItem,
      pantryId: string,
    ): string | null => {
      const key = canonicalFoodKey(item.name);
      const before = pantries.find((p) => p.id === pantryId)?.items ?? [];
      const after = afterMerge.find((p) => p.id === pantryId)?.items ?? [];
      for (const row of after) {
        if (canonicalFoodKey(row?.name) !== key || !row?.id) continue;
        const was = before.find((x) => x?.id === row.id);
        if (
          was &&
          (was.qty !== row.qty ||
            was.unit !== row.unit ||
            was.sources?.length !== row.sources?.length)
        )
          return row.id;
      }
      return null;
    };
    const freshSeparate = items.map((item, i) => {
      if (!existsBefore[i]) return null;
      if (pantries.some((q) => q.items?.some((x) => x?.id === item.id)))
        return null;
      for (const p of afterMerge) {
        const row = (Array.isArray(p.items) ? p.items : []).find(
          (x) => x?.id === item.id,
        );
        if (row) return { rowId: item.id as string, pantryId: p.id };
      }
      return null;
    });
    const pending = [...dropped];
    const separate: PantryItem[] = [];
    // Місце окремого рядка: бажане, а якщо його вже немає - дефолтне.
    const separatePlace = new Map<string, string>();
    const isDropped = (item: PantryItem): boolean => {
      const at = pending.findIndex(
        (d) =>
          canonicalFoodKey(d.name) === canonicalFoodKey(item.name) &&
          d.qty === item.qty &&
          d.unit === item.unit,
      );
      if (at < 0) return false;
      const [d] = pending.splice(at, 1);
      if (d) {
        const row = { ...d, id: d.id || newPantryItemId() };
        const wanted = placeOf(row.name);
        separatePlace.set(
          row.id,
          pantries.some((p) => p.id === wanted) ? wanted : DEFAULT_PLACE_ID,
        );
        separate.push(row);
      }
      return true;
    };
    const droppedFlags = items.map(isDropped);
    setPantries((cur) => mergeItemsIntoPlaces(cur, items, placeOf));
    if (separate.length > 0) {
      setPantries((cur) =>
        separate.reduce((acc, row) => {
          const target = separatePlace.get(row.id ?? "") ?? DEFAULT_PLACE_ID;
          return updatePantry(acc, target, (p) => ({
            ...p,
            items: [...(Array.isArray(p.items) ? p.items : []), row],
          }));
        }, cur),
      );
    }
    // W1-PANTRY-APPEND стадія 2 - паралельно до запису `qty` вище: одна
    // 'replenish'-подія на кожну позицію з відомою кількістю. Позиції без
    // qty (гола назва - «сіль») дельту не несуть, тож пропускаємо.
    const lines: PantryReplenishLine[] = [];
    items.forEach((item, i) => {
      if (item.qty == null || !Number.isFinite(item.qty)) return;
      const fresh = freshSeparate[i];
      if (!droppedFlags[i] && fresh) {
        appendNutritionPantryEvent({
          id: null,
          pantryId: fresh.pantryId,
          itemId: fresh.rowId,
          itemKey: canonicalFoodKey(item.name),
          kind: "replenish",
          deltaQty: item.qty,
          absQty: null,
          unit: item.unit,
          source: "manual",
          mealId: null,
        });
        lines.push({
          pantryId: fresh.pantryId,
          itemName: item.name,
          addedQty: item.qty,
          unit: item.unit,
          isNewPosition: true,
          source: null,
          rowId: fresh.rowId,
        });
        return;
      }
      if (droppedFlags[i]) {
        // Окремий рядок: подія пишеться з id нової позиції, а лінія для
        // відкату несе `rowId`: `revertReplenish` шукає за назвою й відняв би
        // кількість від іншого рядка.
        const row = separate.find(
          (r) =>
            canonicalFoodKey(r.name) === canonicalFoodKey(item.name) &&
            r.qty === item.qty &&
            r.unit === item.unit,
        );
        appendNutritionPantryEvent({
          id: null,
          pantryId:
            (row?.id ? separatePlace.get(row.id) : undefined) ??
            placements[i]?.pantryId ??
            placeOf(item.name),
          itemId: row?.id ?? null,
          itemKey: canonicalFoodKey(item.name),
          kind: "replenish",
          deltaQty: item.qty,
          absQty: null,
          unit: item.unit,
          source: "manual",
          mealId: null,
        });
        if (row?.id) {
          lines.push({
            pantryId: separatePlace.get(row.id) ?? DEFAULT_PLACE_ID,
            itemName: item.name,
            addedQty: item.qty,
            unit: item.unit,
            isNewPosition: true,
            source: null,
            rowId: row.id,
          });
        }
        return;
      }
      const pantryId = placements[i]?.pantryId ?? placeOf(item.name);
      // Покупку, яка вже є серед варіантів позиції, злиття відкидає як дубль:
      // кількість не росте, тож і поповнення в ledger, і лінії для відкату
      // бути не повинно, інакше споживання розійдеться з qty.
      const source = item.sources?.[0] ?? null;
      const key = canonicalFoodKey(item.name);
      const targetId = mergedIntoId(item, pantryId);
      const existing =
        (targetId ? pantryItems.find((x) => x.id === targetId) : undefined) ??
        pantryItems.find(
          (x) => x.pantryId === pantryId && canonicalFoodKey(x.name) === key,
        );
      if (
        source &&
        existing?.sources?.some((s) => isSamePurchaseSource(s, source))
      ) {
        return;
      }
      appendNutritionPantryEvent({
        id: null,
        pantryId,
        // Нова позиція дістає id лише всередині `mergeItems`, тож до її появи
        // в списку id невідомий — журнал ключується на `itemKey`.
        itemId: existing?.id ?? null,
        itemKey: canonicalFoodKey(item.name),
        kind: "replenish",
        deltaQty: item.qty,
        absQty: null,
        unit: item.unit,
        source: "manual",
        mealId: null,
      });
      lines.push({
        pantryId,
        itemName: item.name,
        addedQty: item.qty,
        unit: item.unit,
        isNewPosition: !(existsBefore[i] ?? false),
        source,
        targetId: existing?.id ?? null,
      });
    });
    if (!options.silent) {
      if (separate.length > 0) onItemsAdded?.(placements, separate);
      else onItemsAdded?.(placements);
    }
    return lines;
  };

  /** `false`, коли з введеного не вийшло жодної позиції (голе «200 г»). */
  const upsertItem = (raw: string | PantryItem | PantryItem[]): boolean => {
    const parsed =
      typeof raw === "string"
        ? parseLoosePantryText(raw)
        : normalizeIncomingItems(raw);
    if (!parsed.length) return false;

    // UX-4 - голе хвостове число без одиниці (`ambiguousQty`) не мерджиться
    // мовчки. Продукт, про який людина вже одного разу відповіла «шт» чи
    // «г», проходить одразу (`resolveAmbiguousItemWithMemory`); решта чекає
    // явного тапу в `PantryAmbiguousQtyPrompt`.
    const resolved = parsed.map(resolveAmbiguousItemWithMemory);
    const ready = resolved.filter((item) => !item.ambiguousQty);
    const pending = resolved.filter((item) => item.ambiguousQty);

    if (ready.length > 0) mergeParsedItems(ready);
    if (pending.length > 0) {
      setAmbiguousPantryItems((cur) => [...cur, ...pending]);
    }
    return true;
  };

  /**
   * Варіант `upsertItem` для автоімпорту Сільпо (спека
   * `docs/work/specs/silpo-pantry-auto-import.md`) - повертає лінії «ключ +
   * додана кількість», потрібні для «Повернути» (`revertReplenish` нижче).
   * Неоднозначні позиції (`ambiguousQty`) просто пропускаються: чек завжди
   * несе явну одиницю через `receiptQtyToBase`, тож підказка «шт чи г?» тут
   * не має предмета, а мовчазний запис без явного підтвердження одиниці -
   * гірший компроміс, ніж пропустити рідкісний край.
   */
  const upsertItemForAutoImport = (
    items: PantryItem[],
    options: { silent?: boolean } = {},
  ): PantryReplenishLine[] => {
    const parsed = normalizeIncomingItems(items);
    if (!parsed.length) return [];
    const ready = parsed
      .map(resolveAmbiguousItemWithMemory)
      .filter((item) => !item.ambiguousQty);
    if (!ready.length) return [];
    return mergeParsedItems(ready, options);
  };

  /**
   * «Повернути» в тості автоімпорту - віднімає рівно додане й видаляє
   * позиції, які створив саме цей імпорт (спека § «Механіка відкату»).
   * Нижня межа 0: якщо продукт устигли частково спожити між імпортом і
   * «Повернути», відкат обрізається на нулі, а не йде в мінус. Позиція, яку
   * до цього імпорту в коморі НЕ було і яка після відкату має 0, видаляється
   * цілком - інші лишаються в списку з нульовим залишком (той самий
   * контракт, що й ручне редагування кількості).
   */
  const revertReplenish = (lines: PantryReplenishLine[]) => {
    // Кінцевий стан рахуємо зі знімка ДО `setPantries`: updater React
    // виконує відкладено, тож значення, присвоєні всередині нього, подія
    // ledger нижче ще не бачила б. Лінії однієї позиції (кілька чеків з
    // тим самим продуктом) групуються й відкочуються разом.
    // Окремі рядки (несумісні одиниці) прибираються за id з компенсуючою
    // подією журналу: комора - ledger, подію `replenish` не мутуємо.
    for (const line of lines) {
      if (!line.rowId) continue;
      const row = pantryItems.find((x) => x.id === line.rowId);
      if (!row) continue;
      setPantries((cur) =>
        updatePantry(cur, row.pantryId, (p) => ({
          ...p,
          items: (Array.isArray(p.items) ? p.items : []).filter(
            (x) => x?.id !== line.rowId,
          ),
        })),
      );
      appendNutritionPantryEvent({
        id: null,
        pantryId: row.pantryId,
        itemId: line.rowId,
        itemKey: canonicalFoodKey(line.itemName),
        kind: "adjust",
        deltaQty: null,
        absQty: 0,
        unit: line.unit,
        source: "manual",
        mealId: null,
      });
    }
    const groups = new Map<
      string,
      {
        line: PantryReplenishLine;
        addedQty: number;
        sources: PantryItemSource[];
      }
    >();
    for (const line of lines) {
      if (line.rowId) continue;
      const key = matchFoodName(line.itemName);
      if (!key) continue;
      const groupKey = `${line.pantryId}\0${line.targetId ?? key}`;
      const group = groups.get(groupKey) ?? { line, addedQty: 0, sources: [] };
      group.addedQty += line.addedQty;
      if (line.source) group.sources.push(line.source);
      group.line = {
        ...group.line,
        isNewPosition: group.line.isNewPosition || line.isNewPosition,
      };
      groups.set(groupKey, group);
    }
    for (const { line, addedQty, sources } of groups.values()) {
      const key = matchFoodName(line.itemName);
      const current =
        (line.targetId
          ? pantryItems.find((x) => x.id === line.targetId)
          : undefined) ??
        pantryItems.find(
          (x) => x.pantryId === line.pantryId && matchFoodName(x.name) === key,
        );
      if (!current) continue;
      // Позиція з варіантами рахує кількість з них, тож прибрати треба сам
      // варіант: інакше наступне злиття перерахує qty і повернута покупка
      // знову зʼявиться в коморі.
      const remaining = Array.isArray(current.sources)
        ? [...current.sources]
        : null;
      if (remaining) {
        for (const src of sources) {
          const idx = remaining.findIndex((s) => isSamePurchaseSource(s, src));
          if (idx >= 0) remaining.splice(idx, 1);
        }
      }
      const nextSources = remaining && remaining.length > 0 ? remaining : null;
      const nextQty = nextSources
        ? sourcesTotal(nextSources)
        : Math.max(0, (current.qty ?? 0) - addedQty);
      const removed = line.isNewPosition && nextQty === 0;
      setPantries((cur) =>
        updatePantry(cur, line.pantryId, (p) => {
          const items = Array.isArray(p.items) ? [...p.items] : [];
          const idx = items.findIndex((x) =>
            current.id ? x?.id === current.id : matchFoodName(x?.name) === key,
          );
          const item = items[idx];
          if (idx < 0 || !item) return p;
          if (removed) items.splice(idx, 1);
          else items[idx] = { ...item, qty: nextQty, sources: nextSources };
          return { ...p, items };
        }),
      );
      appendNutritionPantryEvent({
        id: null,
        pantryId: line.pantryId,
        itemId: current.id ?? null,
        itemKey: canonicalFoodKey(line.itemName),
        kind: "adjust",
        deltaQty: null,
        absQty: nextQty,
        unit: current.unit ?? line.unit,
        source: "manual",
        mealId: null,
      });
    }
  };

  /**
   * Тап «шт» чи «г» на підказці: пише позицію з обраною одиницею й
   * запамʼятовує вибір для цього продукту (канон nutrition §6 - не питати
   * вдруге про той самий товар). Індекс адресує `ambiguousPantryItems`, не
   * комору.
   */
  const resolveAmbiguousPantryItem = (
    idx: number,
    unit: AmbiguousPantryUnit,
  ) => {
    const item = ambiguousPantryItems[idx];
    if (!item) return;
    rememberAmbiguousUnitChoice(canonicalFoodKey(item.name), unit);
    const { ambiguousQty: _drop, ...rest } = item;
    void _drop;
    mergeParsedItems([{ ...rest, unit }]);
    setAmbiguousPantryItems((cur) => cur.filter((_, i) => i !== idx));
  };

  /** Скасовує додавання позиції з підказки - товар нікуди не пишеться. */
  const dismissAmbiguousPantryItem = (idx: number) => {
    setAmbiguousPantryItems((cur) => cur.filter((_, i) => i !== idx));
  };

  return {
    mergeParsedItems,
    upsertItem,
    upsertItemForAutoImport,
    revertReplenish,
    ambiguousPantryItems,
    resolveAmbiguousPantryItem,
    dismissAmbiguousPantryItem,
  };
}
