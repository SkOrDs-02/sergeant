import {
  canonicalFoodKey,
  displayFoodName,
  matchFoodName,
  normalizeUnit,
  type PantryItem,
  type PantryItemSource,
} from "./pantryTextParser.js";
import {
  mergeSources,
  roundBase,
  sourcesTotal,
  syntheticSource,
} from "./pantrySources.js";
import { newPantryItemId } from "./pantryItemId.js";
import {
  baseUnitFor,
  fromBaseToUnit,
  massToVolumeIfKnown,
  toBase,
} from "./units.js";

interface BaseUnit {
  base: "г" | "мл" | "шт";
  value: number;
}

/**
 * Кількість у базовій одиниці. `name` потрібне не для косметики: маса
 * рідини з ВІДОМОЮ щільністю зводиться до мл (`massToVolumeIfKnown`), і
 * саме це дозволяє «Молоко 900 г» із чека долитись у «Молоко 1 л».
 * Продукт без щільності лишається у своєму вимірі й далі.
 */
function toBaseUnit(
  qty: unknown,
  unit: unknown,
  name?: unknown,
): BaseUnit | null {
  const q = Number(qty);
  if (!Number.isFinite(q)) return null;
  // Одна арифметика з `units.ts`: власна копія таблиць розʼїжджалась би з
  // коморою й списком покупок на тих самих даних.
  const based = toBase(q, String(unit || "").toLowerCase());
  if (!based) return null;
  const out = massToVolumeIfKnown(based, name);
  return { base: baseUnitFor(out.dimension), value: out.base };
}

// Convert a base-unit value back to a human-friendly unit, preferring the
// existing pantry entry's unit so що "1 кг борошна" + "200 г" лишається у
// кг, а не перетворюється на 1200 г (M9 з аудиту).
//
// Число НЕ округлюється до «гарного»: колишній `roundNice` (ціле від 10, один
// знак нижче) з'їдав доливання («10 кг» + «400 г» = 10 кг) і тягнув
// «1 кг» + «250 г» до 1.3. Точність зберігання — `roundBase` (0.001 базової
// одиниці), до сотих кг/л зводить уже показ (`displayDecimalsFor`).
function fromBaseUnit(
  base: BaseUnit,
  preferredUnit: string | null,
): { qty: number; unit: string } {
  const pref = String(preferredUnit || "").toLowerCase();
  if (base.base === "г" && pref === "кг") {
    return { qty: roundBase(fromBaseToUnit(base.value, "кг")), unit: "кг" };
  }
  if (base.base === "мл" && pref === "л") {
    return { qty: roundBase(fromBaseToUnit(base.value, "л")), unit: "л" };
  }
  return { qty: roundBase(base.value), unit: base.base };
}

/**
 * Чия display-назва виграє, коли дві позиції злились в одну.
 *
 * Базове правило — **перемагає та, що вже лежить у коморі**. Користувач її
 * бачить; тихо перейменовувати позицію на кожному доливанні («Яготинське
 * молоко» → «молоко», бо дописали «500 мл молока») було б несподівано.
 * Перейменування лишається явною дією через редагування позиції.
 *
 * Єдиний виняток — «гоєння» записів, збережених до розділення display/match:
 * якщо назви збігаються **з точністю до регістру** (однаковий `matchFoodName`)
 * і збережена не має жодної великої літери, а нова має — беремо нову. Так
 * комора, набита раніше суцільним нижнім регістром, поступово підхоплює
 * правильні бренди («яготинське молоко» → «Яготинське молоко»), і при цьому
 * жодна відмінкова/множинна форма (аліас) назву не перезаписує.
 */
function pickDisplayName(existing: unknown, incoming: unknown): string {
  const cur = displayFoodName(existing);
  const next = displayFoodName(incoming);
  if (!cur) return next;
  if (!next) return cur;
  if (matchFoodName(cur) !== matchFoodName(next)) return cur;
  const curHasUpper = cur !== cur.toLowerCase();
  const nextHasUpper = next !== next.toLowerCase();
  return !curHasUpper && nextHasUpper ? next : cur;
}

/**
 * Позиція з варіантами тримає `qty`/`unit` у БАЗОВІЙ одиниці — інакше
 * інваріант «сума варіантів = кількість позиції» довелось би доводити через
 * конверсію на кожному читанні. Зручна одиниця (`кг`/`л`) лишається тільки
 * позиціям без варіантів, набитим руками.
 */
function withSources(
  base: PantryItem,
  sources: readonly PantryItemSource[],
): PantryItem {
  const first = sources[0];
  if (!first) return { ...base, sources: null };
  return {
    ...base,
    qty: sourcesTotal(sources),
    unit: first.unit,
    sources: [...sources],
  };
}

/**
 * Варіанти наявної позиції: власні, або синтетичний із її залишку — щоб
 * перше ж доливання з чека не «загубило» те, що вже лежало в коморі.
 */
function existingSourcesOf(item: PantryItem): readonly PantryItemSource[] {
  if (Array.isArray(item.sources) && item.sources.length > 0) {
    return item.sources;
  }
  const synthetic = syntheticSource(item);
  return synthetic ? [synthetic] : [];
}

/**
 * Результат злиття з сигналом про кількість, яку злити не вдалося.
 *
 * `dropped` — вхідні позиції з кількістю й одиницею, які не злились із
 * наявною позицією тієї ж назви, бо одиниці несумісні («кава 3 г» поверх
 * «кава 2 уп»), і яких НЕ додано окремим рядком. Політика «несумісне не
 * зливати» лишається, але кількість не зникає мовчки: викликач бачить її й
 * може спитати людину або додати окремою позицією.
 */
/**
 * Що сталося з КОЖНОЮ вхідною позицією (за індексом у `newItems`): у який
 * рядок вона лягла і скільки додано В ОДИНИЦІ ЦЬОГО РЯДКА (після конвертації).
 * Подія журналу й відкат будуються саме з цього запису, а не з вгадування
 * цілі за назвою після злиття.
 *
 * - `merged` — кількість додана до наявного рядка (`rowId`);
 * - `created` — позицію створено (нова назва); id = `it.id` або новий;
 * - `separate` — для несумісного виміру створено окремий рядок поруч;
 * - `dropped` — кількість не злилась і НЕ додана (викликач може покласти її
 *   окремим рядком; `rowId` — id вхідної позиції для цього);
 * - `noop` — нічого не змінилось (дубль покупки, гола назва поверх наявної).
 */
export type MergeOutcome =
  "merged" | "created" | "separate" | "dropped" | "noop";

export interface MergeItemResult {
  inputIndex: number;
  outcome: MergeOutcome;
  /** Рядок, до якого/в якому лягла позиція; `null`, якщо в рядка немає id чи `noop`. */
  rowId: string | null;
  /** Додано в одиниці `rowUnit`; `null`, коли вхідна позиція без кількості. */
  addedInRowUnit: number | null;
  rowUnit: string | null;
  /** Варіант без чека, створений при ручному поповненні рядка з покупками. */
  addedSource?: PantryItemSource;
  /** Заповнює `mergeItemsIntoPlacesDetailed`: місце рядка. */
  pantryId?: string | null;
}

export interface MergeItemsResult {
  items: PantryItem[];
  dropped: PantryItem[];
  /** Рівно по одному запису на кожну вхідну позицію, у її порядку. */
  results: MergeItemResult[];
}

export function mergeItems(
  oldItems: readonly PantryItem[] | unknown,
  newItems: readonly PantryItem[] | unknown,
): PantryItem[] {
  return mergeItemsDetailed(oldItems, newItems).items;
}

export function mergeItemsDetailed(
  oldItems: readonly PantryItem[] | unknown,
  newItems: readonly PantryItem[] | unknown,
): MergeItemsResult {
  const dropped: PantryItem[] = [];
  const results: MergeItemResult[] = [];
  const a = (Array.isArray(oldItems) ? oldItems : []) as PantryItem[];
  const b = (Array.isArray(newItems) ? newItems : []) as PantryItem[];
  const merged: PantryItem[] = [...a];

  for (let inputIndex = 0; inputIndex < b.length; inputIndex++) {
    const it = b[inputIndex] as PantryItem;
    const record = (
      outcome: MergeOutcome,
      rowId: string | null,
      addedInRowUnit: number | null,
      rowUnit: string | null,
      addedSource?: PantryItemSource,
    ): void => {
      results.push({
        inputIndex,
        outcome,
        rowId,
        addedInRowUnit,
        rowUnit,
        ...(addedSource && { addedSource }),
      });
    };
    // `display` іде у показ і в новий запис, `key` — лише у зіставлення.
    const display = displayFoodName(it?.name);
    if (!display) {
      record("noop", null, null, null);
      continue;
    }
    const key = canonicalFoodKey(display);

    const rawQty =
      it?.qty != null &&
      it.qty !== ("" as unknown) &&
      Number.isFinite(Number(it.qty))
        ? Number(it.qty)
        : null;
    // Від'ємна кількість (повернення в чеку) не віднімає з комори: списання
    // йде лише через журнал consume, а не через поповнення.
    if (rawQty != null && rawQty < 0) {
      record("noop", null, null, null);
      continue;
    }
    const rawUnit = it?.unit ? normalizeUnit(it.unit) : null;
    const incomingSources: readonly PantryItemSource[] = Array.isArray(
      it?.sources,
    )
      ? it.sources
      : [];

    // Гола назва без кількості/одиниці лишається голою: «є вдома, скільки —
    // не знаю». Раніше їй підставлялось «1 шт», і `isPantryItemLowStock`
    // (поріг `шт: 1`) одразу показував «Закінчується» на щойно доданому
    // продукті (рішення власника 2026-11-25, FULL-20261125-UX-1). Кількість
    // `null` — уже наявний у моделі спосіб сказати «не вводили»; нової
    // колонки чи sync-поля це не потребує. Гола назва до наявної позиції
    // нічого не додає (кількість лишається), а позиція без кількості
    // «апґрейдиться» першою явною (гілка нижче).
    //
    // Виняток: позиція з цим продуктом уже лежить у штуках із відомою
    // кількістю. Тоді гола назва означає «купив ще один» і додає 1 шт, як
    // було до рішення: «огірок» поверх «огірок 4 шт» дає 5. Сигналу
    // low-stock це не створює, бо кількість лише росте.
    const bare = rawQty == null && !rawUnit;
    const addsToCountedPieces =
      bare &&
      merged.some(
        (x) =>
          canonicalFoodKey(x?.name) === key &&
          x?.qty != null &&
          (x.qty as unknown) !== "" &&
          Number.isFinite(Number(x.qty)) &&
          Number(x.qty) > 0 &&
          normalizeUnit(x?.unit ?? "") === "шт",
      );
    const incomingQty: number | null = addsToCountedPieces ? 1 : rawQty;
    const incomingUnit: string | null = addsToCountedPieces ? "шт" : rawUnit;

    // Гібрид: сумуємо лише якщо є qty+unit і одиниці сумісні (або однакові)
    if (incomingQty != null && incomingUnit) {
      const baseIncoming = toBaseUnit(incomingQty, incomingUnit, display);
      if (baseIncoming) {
        const idx = merged.findIndex((x) => {
          const nx = canonicalFoodKey(x?.name);
          if (nx !== key) return false;
          const qx =
            x?.qty != null &&
            (x.qty as unknown) !== "" &&
            Number.isFinite(Number(x.qty))
              ? Number(x.qty)
              : null;
          const ux = x?.unit ? normalizeUnit(x.unit) : null;
          if (qx == null || !ux) return false;
          const baseX = toBaseUnit(qx, ux, x?.name);
          return !!baseX && baseX.base === baseIncoming.base;
        });

        if (idx >= 0) {
          // `merged[idx]` гарантовано існує всередині `idx >= 0` блоку,
          // але `noUncheckedIndexedAccess` цього не виводить — non-null
          // assertion безпечніший, ніж runtime-fallback (повернув би
          // баг-mask: silent skip злиття одиниць).
          const cur = merged[idx]!;
          const qx = Number(cur.qty);
          const ux = normalizeUnit(cur.unit);
          const baseX = toBaseUnit(qx, ux, cur.name);
          if (baseX) {
            const name = pickDisplayName(cur.name, display);
            const hasSources =
              incomingSources.length > 0 ||
              (Array.isArray(cur.sources) && cur.sources.length > 0);
            if (hasSources) {
              // Ручне доливання до позиції-картки («молоко 200 мл» поверх
              // двох покупок з чека) варіантів не несе. Без синтетичного
              // запису його кількість зникла б: qty позиції перераховується
              // з варіантів, і те, чого в них немає, просто не існує.
              const addedSource =
                incomingSources.length === 0
                  ? syntheticSource({
                      name: display,
                      qty: incomingQty,
                      unit: incomingUnit,
                    })
                  : null;
              // Картка продукту: числа лишаються в базовій одиниці, а
              // «Яготинське 2.6%» не зникає разом із брендом.
              const beforeTotal = sourcesTotal(existingSourcesOf(cur));
              const updated = withSources(
                { ...cur, name },
                mergeSources(
                  existingSourcesOf(cur),
                  addedSource ? [addedSource] : incomingSources,
                  name,
                  // Дедуп потрібен лише покупці з чека (її несе власний
                  // варіант). Ручне доливання без варіантів — нова подія,
                  // навіть якщо схоже на попереднє: «молоко 200 мл» двічі
                  // це 400 мл, а не 200.
                  { dedupe: incomingSources.length > 0 },
                ),
              );
              merged[idx] = updated;
              // Дубль покупки (дедуп) кількості не додав: це `noop`.
              const added = roundBase(Number(updated.qty) - beforeTotal);
              if (added > 0)
                record(
                  "merged",
                  cur.id ?? null,
                  added,
                  updated.unit ?? null,
                  addedSource ?? undefined,
                );
              else record("noop", cur.id ?? null, null, updated.unit ?? null);
              continue;
            }
            const totalBase: BaseUnit = {
              base: baseX.base,
              value: baseX.value + baseIncoming.value,
            };
            const out = fromBaseUnit(totalBase, ux);
            merged[idx] = {
              ...cur,
              name,
              qty: out.qty,
              unit: out.unit,
            };
            record(
              "merged",
              cur.id ?? null,
              roundBase(fromBaseToUnit(baseIncoming.value, out.unit)),
              out.unit,
            );
            continue;
          }
        }
      }
    }

    // Невимірна одиниця («уп», «пляшка»): конвертувати нічого, але при ТОЧНОМУ
    // збігу нормалізованої одиниці кількості просто додаються — «кава 2 уп»
    // + «кава 3 уп» = 5 уп. Різні невимірні одиниці («уп» vs «пляшка») не
    // зливаються й падають у `dropped` нижче.
    if (
      incomingQty != null &&
      incomingUnit &&
      !toBaseUnit(incomingQty, incomingUnit, display)
    ) {
      const sameUnitIdx = merged.findIndex((x) => {
        if (canonicalFoodKey(x?.name) !== key) return false;
        if (!x?.unit || normalizeUnit(x.unit) !== incomingUnit) return false;
        if (Array.isArray(x.sources) && x.sources.length > 0) return false;
        return (
          x.qty != null &&
          (x.qty as unknown) !== "" &&
          Number.isFinite(Number(x.qty))
        );
      });
      if (sameUnitIdx >= 0) {
        const cur = merged[sameUnitIdx]!;
        merged[sameUnitIdx] = {
          ...cur,
          name: pickDisplayName(cur.name, display),
          qty: roundBase(Number(cur.qty) + incomingQty),
          unit: incomingUnit,
        };
        record("merged", cur.id ?? null, incomingQty, incomingUnit);
        continue;
      }
    }

    // Якщо не сумуємо — перевіряємо чи є запис з тим самим (канонічним) імʼям
    const sameNameIdx = merged.findIndex(
      (x) => canonicalFoodKey(x?.name) === key,
    );

    // Маса і обʼєм — РІЗНІ позиції, навіть за однакової назви: щільність
    // невідома, тож «Молоко 900 г» і «Молоко 1 л» не мають спільного числа.
    // Раніше друга з них мовчки зникала — dedup-гілка нижче лишала стару
    // кількість і викидала нову покупку взагалі.
    if (sameNameIdx >= 0 && incomingQty != null && incomingUnit) {
      const baseIncoming = toBaseUnit(incomingQty, incomingUnit, display);
      const cur = merged[sameNameIdx]!;
      const baseCur = toBaseUnit(cur.qty, normalizeUnit(cur.unit), cur.name);
      if (baseIncoming && baseCur && baseIncoming.base !== baseCur.base) {
        const fresh: PantryItem = {
          id: it?.id || newPantryItemId(),
          name: display,
          qty: incomingQty,
          unit: incomingUnit,
          notes: it?.notes ?? null,
        };
        const separateRow =
          incomingSources.length > 0
            ? withSources(fresh, incomingSources)
            : fresh;
        merged.push(separateRow);
        record(
          "separate",
          fresh.id ?? null,
          Number(separateRow.qty),
          separateRow.unit ?? null,
        );
        continue;
      }
    }

    if (sameNameIdx >= 0) {
      // Аналогічно вище: `findIndex` повернув валідний індекс,
      // отже `merged[sameNameIdx]` є.
      const cur = merged[sameNameIdx]!;
      const winningName = pickDisplayName(cur.name, display);
      const curQty =
        cur?.qty != null &&
        (cur.qty as unknown) !== "" &&
        Number.isFinite(Number(cur.qty))
          ? Number(cur.qty)
          : null;
      const curUnit = cur?.unit ? normalizeUnit(cur.unit) : null;

      // Якщо існуючий без qty/unit — замінюємо на новий (з qty/unit має пріоритет)
      if (curQty == null && !curUnit && (incomingQty != null || incomingUnit)) {
        merged[sameNameIdx] = {
          ...cur,
          name: winningName,
          qty: incomingQty,
          unit: incomingUnit,
          notes: cur.notes ?? it?.notes ?? null,
        };
      } else if (winningName !== cur.name) {
        // Точний дубль / несумісні одиниці — кількість не чіпаємо, але
        // «гоєння» регістру пропускати немає причин.
        merged[sameNameIdx] = { ...cur, name: winningName };
      }
      // Кількість в усіх інших випадках лишаємо як є. Якщо вхідна кількість
      // так і не потрапила в позицію (несумісні одиниці) — віддаємо її
      // викликачу, а не губимо мовчки.
      const landed = curQty == null && !curUnit;
      if (!landed && incomingQty != null) {
        dropped.push({
          ...it,
          name: display,
          qty: incomingQty,
          unit: incomingUnit,
        });
        record("dropped", it?.id ?? null, incomingQty, incomingUnit);
      } else if (landed && (incomingQty != null || incomingUnit)) {
        // Наявна гола позиція «апґрейдиться» першою явною кількістю.
        record("merged", cur.id ?? null, incomingQty, incomingUnit);
      } else {
        record("noop", cur.id ?? null, null, null);
      }
      continue;
    }

    const fresh: PantryItem = {
      // data-40: id призначається РАЗ, коли позиція потрапляє в список. Якщо
      // позиція вже мала id (переїзд між місцями) — він зберігається.
      id: it?.id || newPantryItemId(),
      name: display,
      qty: incomingQty,
      unit: incomingUnit,
      notes: it?.notes ?? null,
    };
    const createdRow =
      incomingSources.length > 0 ? withSources(fresh, incomingSources) : fresh;
    merged.push(createdRow);
    record(
      "created",
      fresh.id ?? null,
      createdRow.qty == null ? null : Number(createdRow.qty),
      createdRow.unit ?? null,
    );
  }

  return { items: merged, dropped, results };
}
