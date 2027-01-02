import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  DEFAULT_PLACE_ID,
  fromBaseToUnit,
  isSamePurchaseSource,
  mergeItemsIntoPlaces,
  mergeItemsIntoPlacesDetailed,
  newPantryItemId,
  roundBase,
  sourcesTotal,
  toBase,
  updatePantry,
  type Pantry,
  type PantryItemSource,
  type PlacedPantryItem,
} from "@sergeant/nutrition-domain";
import { appendNutritionPantryEvent } from "../lib/nutritionStorage";
import { restorePantryRow } from "../lib/restorePantryRow";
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
 * увесь шлях запису поповнення: ручний (`upsertItem`), запис зі структурним
 * результатом для «Купив» і додавання з «Не розібрав»
 * (`upsertItemForAutoImport`, ім'я історичне: автоімпорт Сільпо прибрано,
 * чеки йдуть карткою в панелі), відкат (`revertReplenish`) і підказка
 * «шт чи г?» (UX-4). Отримує лише те, від чого
 * реально залежить: знімок комор, куди класти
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
  /** null — створено рядок без відомої кількості. */
  addedQty: number | null;
  unit: string | null;
  isNewPosition: boolean;
  /** Варіант покупки, який приніс цей запис; «Повернути» прибирає саме його. */
  source: PantryItemSource | null;
  /**
   * Id рядка, у який лягло це поповнення (наявний, новий чи окремий поруч).
   * `addedQty`/`unit` - у одиницях САМЕ цього рядка. «Повернути» віднімає від
   * нього, а не від першого рядка за назвою.
   */
  rowId?: string | null;
  /** Кількість лягла окремим рядком через несумісні одиниці (для тосту). */
  separate?: boolean;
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
      ...(item?.ambiguousQty === true ? { ambiguousQty: true } : {}),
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

  // Останній відомий стан комор. Оновлюється на кожному рендері і ОДРАЗУ після
  // кожного злиття: два виклики `mergeParsedItems` в одному тіку (повтор
  // імпорту чека) бачать результат один одного, а не однаковий знімок.
  const pantriesRef = useRef<readonly Pantry[]>(pantries);
  useEffect(() => {
    pantriesRef.current = pantries;
  });
  // Лінії, що вже відкочені (одноразовий токен «Повернути»).
  const revertedLines = useRef<WeakSet<PantryReplenishLine>>(new WeakSet());

  // Витягнуто з колишнього тіла `upsertItem`: злиття по місцях + одна
  // 'replenish'-подія на позицію з відомою кількістю. Використовується і
  // прямим шляхом (немає неоднозначних чисел), і з дозволу підказки
  // «шт чи г?» нижче - обидва мають записати рівно те саме.
  //
  // Подія й лінія відкату будуються з РЕЗУЛЬТАТУ злиття по кожній вхідній
  // позиції (`MergeItemResult`): у який рядок вона лягла і скільки додано в
  // одиницях цього рядка. Жодного вгадування цілі за назвою після злиття.
  const mergeParsedItems = (
    rawItems: PantryItem[],
    options: { silent?: boolean } = {},
  ): PantryReplenishLine[] => {
    if (!rawItems.length) return [];
    // Id призначаємо ДО злиття: розрахунок і updater `setPantries` бачать одні
    // й ті самі id, тож рядок, який злиття створить, відомий викликачу.
    const items = rawItems.map((it) => ({
      ...it,
      id: it.id || newPantryItemId(),
    }));
    const detail = mergeItemsIntoPlacesDetailed(
      pantriesRef.current,
      items,
      placeOf,
    );
    const resultOf = (i: number) => detail.results[i];
    const placements: PantryItemsAddedEntry[] = items.map((item, i) => ({
      name: item.name,
      pantryId: resultOf(i)?.pantryId ?? placeOf(item.name),
    }));

    // Кількість, що не злилась (несумісні одиниці без виміру: «кава 200 г»
    // поверх «кава 2 уп»), не губимо: вона лягає окремим рядком з id вхідної
    // позиції.
    const droppedRows: { row: PantryItem; place: string }[] = [];
    items.forEach((item, i) => {
      const r = resultOf(i);
      if (r?.outcome !== "dropped" || r.rowId == null) return;
      const wanted = placeOf(item.name);
      droppedRows.push({
        row: {
          ...item,
          id: r.rowId,
          name: displayFoodName(item.name),
          qty: r.addedInRowUnit,
          unit: r.rowUnit,
          notes: item.notes ?? null,
        },
        place:
          r.pantryId && pantriesRef.current.some((p) => p.id === r.pantryId)
            ? wanted && pantriesRef.current.some((p) => p.id === wanted)
              ? wanted
              : (r.pantryId ?? DEFAULT_PLACE_ID)
            : DEFAULT_PLACE_ID,
      });
    });
    const appendDropped = (acc: Pantry[]): Pantry[] =>
      droppedRows.reduce(
        (cur, { row, place }) =>
          updatePantry(cur, place, (p) => ({
            ...p,
            items: [...(Array.isArray(p.items) ? p.items : []), row],
          })),
        acc,
      );
    pantriesRef.current = appendDropped(detail.pantries);
    setPantries((cur) =>
      appendDropped(mergeItemsIntoPlaces(cur, items, placeOf)),
    );

    // W1-PANTRY-APPEND стадія 2: одна 'replenish'-подія на кожну позицію, що
    // справді додала кількість. Після злиття гола назва теж може дати +1
    // до вже порахованого поштучного залишку. Дублі без змін подій не дають.
    const lines: PantryReplenishLine[] = [];
    // Рядки, створені САМЕ цим пакетом: наступна позиція пакета може влитись у
    // щойно створений рядок («сіль» без кількості + «сіль 1 кг» → `created`
    // + `merged`), і відкат мусить видалити такий рядок, а не лишити «сіль 0».
    const createdHere = new Set<string>();
    items.forEach((_, i) => {
      const r = resultOf(i);
      if (
        r?.rowId &&
        (r.outcome === "created" ||
          r.outcome === "separate" ||
          r.outcome === "dropped")
      ) {
        createdHere.add(r.rowId);
      }
    });
    items.forEach((item, i) => {
      const r = resultOf(i);
      if (!r || r.outcome === "noop") return;
      const addedQty = r.addedInRowUnit;
      if (addedQty === null && (r.outcome !== "created" || !r.rowId)) return;
      if (addedQty !== null && !Number.isFinite(addedQty)) return;
      const pantryId =
        r.pantryId ?? placements[i]?.pantryId ?? placeOf(item.name);
      if (addedQty !== null)
        appendNutritionPantryEvent({
          id: null,
          pantryId,
          itemId: r.rowId,
          itemKey: canonicalFoodKey(item.name),
          kind: "replenish",
          deltaQty: addedQty,
          absQty: null,
          unit: r.rowUnit,
          source: "manual",
          mealId: null,
        });
      lines.push({
        pantryId,
        itemName: item.name,
        addedQty,
        unit: r.rowUnit,
        isNewPosition:
          r.outcome !== "merged" ||
          (r.rowId != null && createdHere.has(r.rowId)),
        source:
          addedQty === null
            ? null
            : (item.sources?.[0] ?? r.addedSource ?? null),
        rowId: r.rowId,
        separate: r.outcome === "separate" || r.outcome === "dropped",
      });
    });
    if (!options.silent) {
      const separated = items
        .map((item, i) => ({ item, r: resultOf(i) }))
        .filter(
          ({ r }) => r?.outcome === "separate" || r?.outcome === "dropped",
        )
        .map(({ item, r }) => ({
          ...item,
          qty: r?.addedInRowUnit ?? item.qty,
          unit: r?.rowUnit ?? item.unit,
        }));
      if (separated.length > 0) onItemsAdded?.(placements, separated);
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
   * Варіант `upsertItem` для шляхів з відкатом («Купив» зі списку покупок,
   * додавання з «Не розібрав») - повертає лінії «ключ + додана кількість»,
   * потрібні для «Повернути» (`revertReplenish` нижче).
   * Неоднозначні позиції (`ambiguousQty`) просто пропускаються: ці шляхи
   * несуть явну одиницю, тож підказка «шт чи г?» тут не має предмета, а
   * мовчазний запис без явного підтвердження одиниці - гірший компроміс,
   * ніж пропустити рідкісний край.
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
   * «Повернути» (перенесення зі списку покупок, текстове додавання): віднімає рівно
   * додане від ТОГО рядка, у який воно лягло (`line.rowId`), у його одиниці.
   * Одиниця рядка могла змінитись (людина відредагувала): конвертуємо в межах
   * виміру; інший вимір чи зниклий рядок - нічого не віднімаємо й не пишемо
   * подію. Нижня межа 0. Рядок, створений цією дією, видаляється, коли його
   * кількість після віднімання нуль (ніхто не доливав), інакше лише
   * зменшується. Комора - ledger: рядок не мутується мовчки, кожна зміна йде
   * компенсуючою дельта-подією `replenish` з від'ємною `deltaQty` в одиниці
   * рядка (не чекпойнтом `adjust`: абсолют зі знімка розводив би журнал зі
   * станом).
   */
  const revertReplenish = (
    allLines: PantryReplenishLine[],
  ): { unreverted: number } => {
    // Одноразовий токен: друга «Повернути» тієї ж дії (повторний тап до
    // закриття тосту, Cmd/Ctrl+Z) не віднімає вдруге. Токен - сама лінія.
    const lines = allLines.filter((l) => !revertedLines.current.has(l));
    for (const l of lines) revertedLines.current.add(l);
    let unreverted = 0;
    const rows: PlacedPantryItem[] = pantriesRef.current.flatMap((p) =>
      (Array.isArray(p.items) ? p.items : []).map((it) => ({
        ...it,
        pantryId: p.id,
      })),
    ) as PlacedPantryItem[];
    const groups = new Map<
      string,
      {
        row: PlacedPantryItem;
        lines: PantryReplenishLine[];
        sources: PantryItemSource[];
      }
    >();
    for (const line of lines) {
      // Рядок за id; для ліній без id (старий рядок без id) - перший рядок
      // тієї ж назви в цьому місці.
      const row = line.rowId
        ? rows.find((x) => x.id === line.rowId)
        : rows.find(
            (x) =>
              x.pantryId === line.pantryId &&
              matchFoodName(x.name) === matchFoodName(line.itemName),
          );
      if (!row) continue;
      const key = row.id ?? `${row.pantryId}\0${matchFoodName(row.name)}`;
      const group = groups.get(key) ?? { row, lines: [], sources: [] };
      group.lines.push(line);
      if (line.source) group.sources.push(line.source);
      groups.set(key, group);
    }
    for (const { row, lines: gl, sources } of groups.values()) {
      const rowUnit = row.unit ? normalizeUnit(row.unit) : null;
      let sub = 0;
      for (const line of gl) {
        if (line.addedQty === null) continue;
        const lineUnit = line.unit ? normalizeUnit(line.unit) : null;
        if (!rowUnit || !lineUnit) {
          if (!rowUnit && !lineUnit) sub += line.addedQty;
          else unreverted += 1;
          continue;
        }
        if (lineUnit === rowUnit) {
          sub += line.addedQty;
          continue;
        }
        const from = toBase(line.addedQty, lineUnit);
        const to = toBase(1, rowUnit);
        if (from && to && from.dimension === to.dimension) {
          sub += fromBaseToUnit(from.base, rowUnit);
        } else {
          unreverted += 1;
        }
      }
      const isNew = gl.some((l) => l.isNewPosition);
      // Нове значення рахується з АКТУАЛЬНОГО рядка (`cur` в updater-і), а не з
      // `row` зі знімка: зміна, що прийшла в тому ж тіку (синк, списання), не
      // перезаписується абсолютним qty зі застарілого ref.
      const compute = (item: PantryItem) => {
        const remaining = Array.isArray(item.sources)
          ? [...item.sources]
          : null;
        let removedSource = false;
        if (remaining) {
          for (const src of sources) {
            const idx = remaining.findIndex((s) =>
              isSamePurchaseSource(s, src),
            );
            if (idx >= 0) {
              remaining.splice(idx, 1);
              removedSource = true;
            }
          }
        }
        const nextSources =
          remaining && remaining.length > 0 ? remaining : null;
        const nextQty = nextSources
          ? sourcesTotal(nextSources)
          : Math.max(0, roundBase((item.qty ?? 0) - sub));
        const removeUnquantified =
          item.qty == null &&
          gl.some(
            (l) =>
              l.addedQty === null &&
              l.pantryId === row.pantryId &&
              l.unit === (item.unit ?? null) &&
              matchFoodName(l.itemName) === matchFoodName(item.name),
          );
        return {
          changed: sub !== 0 || removedSource || removeUnquantified,
          nextSources,
          nextQty,
          removed: removeUnquantified || (isNew && nextQty === 0),
        };
      };
      // Чиста функція над списком комор: застосовує відкат до АКТУАЛЬНОГО
      // рядка й віддає зміну кількості (`delta`, знакову). `delta === null` -
      // рядок не змінено (зник, змінили вимір, нічого віднімати).
      const applyRevert = (
        all: readonly Pantry[],
      ): { next: Pantry[]; delta: number | null } => {
        const out: { delta: number | null } = { delta: null };
        const next = updatePantry([...all], row.pantryId, (p) => {
          const items = Array.isArray(p.items) ? [...p.items] : [];
          const idx = items.findIndex((x) =>
            row.id
              ? x?.id === row.id
              : matchFoodName(x?.name) === matchFoodName(row.name),
          );
          const item = items[idx];
          if (idx < 0 || !item) return p;
          // Одиницю рядка змінили на інший вимір, поки відкат чекав: не
          // віднімаємо наосліп.
          const curUnit = item.unit ? normalizeUnit(item.unit) : null;
          if (curUnit !== rowUnit) return p;
          const live = compute(item);
          if (!live.changed) return p;
          const before = item.qty ?? 0;
          out.delta = roundBase((live.removed ? 0 : live.nextQty) - before);
          if (live.removed) items.splice(idx, 1);
          else
            items[idx] = {
              ...item,
              qty: live.nextQty,
              sources: live.nextSources,
            };
          return { ...p, items };
        });
        return { next, delta: out.delta };
      };
      // Рішення (чи міняли рядок і на скільки) береться синхронно з ref, щоб
      // подію не писати з updater-а React (він ледачий і може бігти двічі).
      const probe = applyRevert(pantriesRef.current);
      if (probe.delta === null) continue;
      pantriesRef.current = probe.next;
      setPantries((cur) => applyRevert(cur).next);
      if (probe.delta !== 0) {
        // Компенсація - ДЕЛЬТА (-sub), а не абсолют зі знімка: чекпойнт
        // `adjust` зі знімка затер би зміну, що прийшла в тому ж тіку
        // (синк, списання), і розвів журнал зі станом.
        appendNutritionPantryEvent({
          id: null,
          pantryId: row.pantryId,
          itemId: row.id ?? null,
          itemKey: canonicalFoodKey(row.name),
          kind: "replenish",
          deltaQty: probe.delta,
          absQty: null,
          unit: row.unit ?? null,
          source: "manual",
          mealId: null,
        });
      }
    }
    return { unreverted };
  };

  /**
   * «Повернути» після правки чи видалення рядка: він знову такий, як був, на
   * своєму місці. `upsertItem` тут не годиться: він доливає кількість і обирає
   * місце за назвою. Стан читаємо з ref, бо тап по тосту приходить через
   * кілька рендерів.
   */
  const restoreRow = (
    before: PlacedPantryItem,
    { revive = false }: { revive?: boolean } = {},
  ) => {
    const done = restorePantryRow(pantriesRef.current, before, revive);
    if (!done) return;
    pantriesRef.current = done.pantries;
    setPantries(
      (cur) => restorePantryRow(cur, before, revive)?.pantries ?? cur,
    );
    const checkpoint = (
      pantryId: string,
      absQty: number,
      unit: string | null,
    ) =>
      appendNutritionPantryEvent({
        id: null,
        pantryId,
        itemId: before.id ?? null,
        itemKey: canonicalFoodKey(before.name),
        kind: "adjust",
        deltaQty: null,
        absQty,
        unit,
        source: "manual",
        mealId: null,
      });
    if (done.movedFrom) checkpoint(done.movedFrom, 0, null);
    if (before.qty != null) {
      checkpoint(done.home, before.qty, before.unit ?? null);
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
    restoreRow,
    ambiguousPantryItems,
    resolveAmbiguousPantryItem,
    dismissAmbiguousPantryItem,
  };
}
