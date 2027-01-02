/**
 * Варіанти позиції комори — фактичні покупки, які злились в одну картку
 * продукту («Молоко» = «Яготинське 2.6%» + «Галичина 1%»).
 *
 * Status: Active
 *
 * AI-DANGER: усе тут тримає ОДИН інваріант — сума `qty` варіантів дорівнює
 * `qty` позиції, і всі вони в одній базовій одиниці. Позиція, що показує
 * число, якого немає в її варіантах, бреше про залишок; тому кожна
 * операція (злиття, списання, обрізання) повертає повний набір варіантів
 * разом із перерахованою сумою, а не мутує половину стану.
 */
import {
  MAX_PANTRY_SOURCES,
  displayFoodName,
  matchFoodName,
  normalizeUnit,
  type PantryItem,
  type PantryItemSource,
} from "./pantryTextParser.js";
import { isValidDayKey } from "./nutritionLog.js";
import { baseUnitFor, massToVolumeIfKnown, toBase } from "./units.js";

/** Гасить float-похибку (0.1+0.2=0.30000000000000004) до кухонної точності. */
export function roundBase(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

/** Сума варіантів у базовій одиниці. */
export function sourcesTotal(
  sources: readonly PantryItemSource[] | null | undefined,
): number {
  if (!Array.isArray(sources)) return 0;
  return roundBase(
    sources.reduce((sum, s) => sum + (Number.isFinite(s.qty) ? s.qty : 0), 0),
  );
}

/**
 * Кількість позиції у базовій одиниці свого виміру, або `null` коли
 * одиниця немасштабована (`уп` — пакет може важити будь-що).
 */
export function itemQtyInBase(
  item: Pick<PantryItem, "name" | "qty" | "unit">,
): { qty: number; unit: string } | null {
  const qty = Number(item.qty);
  if (!Number.isFinite(qty) || qty <= 0) return null;
  const unit = item.unit ? normalizeUnit(item.unit) : null;
  if (!unit) return null;
  const based = toBase(qty, unit);
  if (!based) return null;
  // Маса рідини з відомою щільністю рахується в мл — інакше «Молоко 900 г»
  // і «Молоко 1 л» ніколи не зійшлись би в одну картку продукту.
  const out = massToVolumeIfKnown(based, item.name);
  return { qty: roundBase(out.base), unit: baseUnitFor(out.dimension) };
}

/**
 * Варіант, що представляє ВЖЕ наявний залишок позиції без історії покупок.
 *
 * Потрібен, коли до позиції, набитої руками, вперше доливається покупка з
 * чека: без цього запису сума варіантів була б меншою за кількість позиції,
 * і інваріант ламався б з першого ж поповнення.
 */
export function syntheticSource(
  item: Pick<PantryItem, "name" | "qty" | "unit">,
): PantryItemSource | null {
  const based = itemQtyInBase(item);
  if (!based) return null;
  return {
    name: displayFoodName(item.name),
    qty: based.qty,
    unit: based.unit,
    addedAt: null,
  };
}

/**
 * Обрізає список варіантів до {@link MAX_PANTRY_SOURCES}.
 *
 * Спершу вилітають найстаріші ВИЧЕРПАНІ варіанти (`qty` нуль) — вони вже
 * нічого не важать. Якщо вичерпаних немає, найстаріші зливаються в ОДИН
 * запис із сумарною кількістю і родовою назвою позиції: втратити історію
 * назв дешевше, ніж збрехати про суму.
 */
export function capSources(
  sources: readonly PantryItemSource[],
  genericName: string,
): PantryItemSource[] {
  let out = sources.filter((s) => Number.isFinite(s.qty));
  if (out.length <= MAX_PANTRY_SOURCES) return [...out];

  out = out.filter((s) => s.qty > 0);
  if (out.length <= MAX_PANTRY_SOURCES) return [...out];

  const foldCount = out.length - MAX_PANTRY_SOURCES + 1;
  const folded = out.slice(0, foldCount);
  const rest = out.slice(foldCount);
  const first = folded[0]!;
  return [
    {
      name: displayFoodName(genericName) || first.name,
      qty: sourcesTotal(folded),
      unit: first.unit,
      addedAt: first.addedAt,
      // Згорнуті покупки мали різні фасування — спільного «× N» у них немає.
      packCount: null,
    },
    ...rest,
  ];
}

/**
 * Зливає варіанти наявної позиції з новими, тримаючи інваріант суми.
 *
 * Нові варіанти додаються в кінець. Списання враховує дату покупки окремо:
 * чек може потрапити у комору пізніше за новішу покупку.
 */
export function mergeSources(
  existing: readonly PantryItemSource[] | null | undefined,
  incoming: readonly PantryItemSource[] | null | undefined,
  genericName: string,
  options?: { dedupe?: boolean },
): PantryItemSource[] {
  const a = Array.isArray(existing) ? existing : [];
  const b = Array.isArray(incoming) ? incoming : [];
  // Дедуп — захист від повторного імпорту ТОГО САМОГО чека. Ручне доливання
  // варіантів не несе власного «походження», тож дедупити його не можна.
  if (options?.dedupe === false) return capSources([...a, ...b], genericName);
  const seen = new Set(a.map(sourceKey));
  const fresh = b.filter((s) => {
    const key = sourceKey(s);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return capSources([...a, ...fresh], genericName);
}

/**
 * Ключ ідентичності покупки: назва + ПОЧАТКОВА кількість + одиниця + ДЕНЬ
 * ПОКУПКИ.
 *
 * Він робить повторний імпорт того самого чека безпечним: другий раз ті
 * самі рядки не додають кількість. Кількість у ключі — початкова
 * (`originalQty`, а за відсутності — поточна `qty`), а не залишок: після
 * списання «чек 900 мл → лишилось 800» повторний імпорт чека давав інший
 * ключ і подвоював покупку (1700 мл). Ціна — дві однакові покупки того
 * самого дня, ЯКЩО вони приїхали окремими рядками, зливаються в одну.
 * Це чесний розмін: рітейлер такі рядки й так віддає одним із `qty: 2`.
 *
 * Межа: повністю списаний варіант зникає зі списку (`consumeFromSources`),
 * тож повторний імпорт чека, який уже з'їдено до нуля, пройде як нова
 * покупка. Надійно це закриє лише журнал подій (ADR-0077).
 *
 * `addedAt` береться з дати ЧЕКА, а не з дати імпорту — інакше той самий
 * чек, підтверджений завтра, мав би інший ключ.
 */
function sourceKey(s: PantryItemSource): string {
  return JSON.stringify([
    matchFoodName(s.name),
    s.originalQty ?? s.qty,
    s.unit,
    s.addedAt ?? "",
  ]);
}

/** Чи це одна й та сама покупка (той самий ключ, що й у дедупі `mergeSources`). */
export function isSamePurchaseSource(
  a: PantryItemSource,
  b: PantryItemSource,
): boolean {
  return sourceKey(a) === sourceKey(b);
}

/**
 * Вага одного фасування для прификсовування порції в прийомі їжі —
 * з НАЙСВІЖІШОГО (за `addedAt`) варіанта, що її знає.
 *
 * `packGrams` є лише в покупках, довезених через чек Сільпо
 * (`useSilpoPantryReplenish.ts`): ручний ввід і синтетичний варіант
 * наявного залишку (`syntheticSource`) його не несуть. `addedAt: null`
 * рахується як найстаріший запис.
 */
export function latestPackGrams(
  sources: readonly PantryItemSource[] | null | undefined,
): number | null {
  if (!Array.isArray(sources) || sources.length === 0) return null;
  let best: PantryItemSource | null = null;
  for (const s of sources) {
    if (s.packGrams == null) continue;
    if (!best || (s.addedAt ?? "") >= (best.addedAt ?? "")) best = s;
  }
  return best?.packGrams ?? null;
}

/**
 * Списує `deductBase` (у базовій одиниці) з обраного варіанта.
 *
 * `preferredName` — назва варіанта, який обрала людина; `null` означає
 * «з найстарішого»: куплене раніше псується першим. Якщо в обраному
 * варіанті бракує, залишок добирається з решти, теж від найстарішого.
 * Вичерпані варіанти зникають зі списку.
 */
export function consumeFromSources(
  sources: readonly PantryItemSource[] | null | undefined,
  deductBase: number,
  preferredName?: string | null,
): PantryItemSource[] {
  return consumeFromSourcesDetailed(sources, deductBase, preferredName).sources;
}

function purchaseTime(addedAt: string | null): number {
  if (
    typeof addedAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(
      addedAt,
    ) ||
    !isValidDayKey(addedAt.slice(0, 10))
  ) {
    return -Infinity;
  }
  const time = Date.parse(addedAt);
  return Number.isFinite(time) ? time : -Infinity;
}

/**
 * Те саме, що {@link consumeFromSources}, але з недобором: скільки (у базовій
 * одиниці) не вистачило, коли списували більше, ніж лежить у варіантах.
 *
 * Варіант без додатної скінченної кількості пропускається: пошкоджений
 * залишок не має змінювати списання з придатних варіантів. Із результату
 * такий варіант зникає, як і вичерпаний.
 */
export function consumeFromSourcesDetailed(
  sources: readonly PantryItemSource[] | null | undefined,
  deductBase: number,
  preferredName?: string | null,
): { sources: PantryItemSource[]; shortfall: number } {
  const list = (Array.isArray(sources) ? sources : []).map((s) => ({ ...s }));
  if (list.length === 0 || !Number.isFinite(deductBase) || deductBase <= 0) {
    return { sources: list, shortfall: 0 };
  }

  const preferredKey = preferredName ? matchFoodName(preferredName) : "";
  // Сортуємо чергу списання, залишаючи порядок відображення варіантів.
  const order = list
    .map((source) => ({ source, time: purchaseTime(source.addedAt) }))
    .sort((a, b) => (a.time === b.time ? 0 : a.time - b.time));
  if (preferredKey) {
    const idx = order.findIndex(
      ({ source }) => matchFoodName(source.name) === preferredKey,
    );
    if (idx > 0) order.unshift(order.splice(idx, 1)[0]!);
  }

  let left = deductBase;
  for (const { source: cur } of order) {
    if (left <= 0) break;
    if (!Number.isFinite(cur.qty) || cur.qty <= 0) continue;
    const take = Math.min(cur.qty, left);
    // Початкова кількість покупки лишається ключем дедупу (`sourceKey`).
    if (cur.originalQty == null) cur.originalQty = cur.qty;
    cur.qty = roundBase(cur.qty - take);
    // Надпочата покупка більше не «2 × 250 мл»: фасування ціле, залишок ні.
    cur.packCount = null;
    left = roundBase(left - take);
  }

  return {
    sources: list.filter((s) => Number.isFinite(s.qty) && s.qty > 0),
    shortfall: left > 0 ? left : 0,
  };
}

/**
 * Чи тримається інваріант «сума варіантів = кількість позиції».
 *
 * Порівняння в базовій одиниці: позиція може лежати в `кг`, а варіанти —
 * завжди в `г`. Допуск 0.001 гасить float-похибку, а не приховує помилку
 * обліку: реальне розходження завжди більше за міліграм.
 */
export function pantrySourcesInvariantHolds(item: PantryItem): boolean {
  const sources = item.sources;
  if (!Array.isArray(sources) || sources.length === 0) return true;
  const based = itemQtyInBase(item);
  if (!based) return false;
  return Math.abs(sourcesTotal(sources) - based.qty) <= 0.001;
}
