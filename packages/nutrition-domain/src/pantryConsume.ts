/**
 * Конверсія «спожитих грамів» у кількість для списання зі складської позиції,
 * вираженої в її власній одиниці (`г`/`кг` — маса 1:1, `мл`/`л` — через
 * густину, `шт` — через вагу однієї штуки).
 *
 * DOM-free доменна логіка: споживають і `apps/web`, і майбутній pantry-surface
 * `apps/mobile`. Раніше жила inline у web-хуку `useNutritionPantries` і свідомо
 * пропускала немасові одиниці (див. F15 аудиту page-audit-08-nutrition).
 *
 * AI-CONTEXT: таблиці навмисно грубі — default 1.0 г/мл для рідин і 100 г/шт
 * для штучних продуктів. Це закриває inventory-drift із F15 (раніше «2 л
 * молока» чи «10 шт яєць» не списувались узагалі), не претендуючи на
 * нутриціологічну точність. Розширюй записи лише на запит продукту щодо
 * точнішого обліку залишків, а не «про всяк випадок».
 */
import {
  canonicalFoodKey,
  normalizeUnit,
  type PantryItem,
} from "./pantryTextParser.js";
import {
  consumeFromSourcesDetailed,
  roundBase,
  sourcesTotal,
} from "./pantrySources.js";
// Таблиця щільності живе в `density.ts` — її потребує і зведення одиниць
// (`units.ts`), і списання тут; спільний файл нижче за обома розриває цикл
// імпортів. Реекспорт зберігає сабпас `@sergeant/nutrition-domain/pantry-consume`.
import { densityFor } from "./density.js";
export {
  DEFAULT_DENSITY_G_PER_ML,
  DENSITY_G_PER_ML,
  densityFor,
  knownDensityGPerMl,
} from "./density.js";

/** Вага однієї штуки за замовчуванням, коли продукту немає в таблиці. г. */
export const DEFAULT_PIECE_WEIGHT_G = 100;

/**
 * Груба таблиця ваги однієї штуки (г) для позицій у `шт`.
 * Ключ — `canonicalFoodKey(name)`.
 */
export const PIECE_WEIGHT_G: Readonly<Record<string, number>> = {
  яйце: 60,
  яблуко: 180,
  груша: 180,
  банан: 120,
  апельсин: 200,
  мандарин: 80,
  помідор: 120,
  картопля: 120,
  морква: 80,
  цибуля: 90,
  перець: 150,
  кабачок: 300,
  баклажан: 250,
};

/** Вага однієї штуки (г) для продукту; default `DEFAULT_PIECE_WEIGHT_G`. */
export function pieceWeightFor(name: unknown): number {
  const key = canonicalFoodKey(name);
  // `Object.hasOwn`: назва «constructor» не має підхоплювати прототип.
  return Object.hasOwn(PIECE_WEIGHT_G, key)
    ? PIECE_WEIGHT_G[key]!
    : DEFAULT_PIECE_WEIGHT_G;
}

/**
 * Скільки списати з позиції в одиниці `unit`, споживши `gramsConsumed` грамів.
 *
 * - `г` → 1:1, `кг` → /1000.
 * - `мл`/`л` → ділимо на густину продукту (`л` ще /1000).
 * - `шт` → ділимо на вагу однієї штуки.
 * - відсутня одиниця → трактуємо як `г` (узгоджено з legacy-дефолтом consume).
 *
 * Повертає `null`, коли списання порахувати не можна: не-додатні/не-скінченні
 * грами, або одиниця без грубого масового відображення (напр. `уп` — пакет
 * може важити будь-що). Викликач у такому разі лишає позицію без змін.
 */
export function gramsToUnitQty(
  gramsConsumed: number,
  unit: string | null | undefined,
  name: unknown,
): number | null {
  if (!Number.isFinite(gramsConsumed) || gramsConsumed <= 0) return null;
  const u = normalizeUnit(unit) ?? "г";
  switch (u) {
    case "г":
      return gramsConsumed;
    case "кг":
      return gramsConsumed / 1000;
    case "мл":
      return gramsConsumed / densityFor(name);
    case "л":
      return gramsConsumed / densityFor(name) / 1000;
    case "шт":
      return gramsConsumed / pieceWeightFor(name);
    default:
      return null;
  }
}

/**
 * Списання з позиції комори — разом із варіантами.
 *
 * Повертає `null`, коли списати не можна (немає кількості, або одиниця без
 * грубого масового відображення) — викликач лишає позицію без змін.
 * Повертає `item: null`, коли позиція вичерпалась і має зникнути з комори.
 *
 * `variantName` — назва варіанта, який обрала людина. Без нього списується
 * найстаріший: куплене раніше псується першим. Інваріант суми тримається
 * тим, що кількість позиції перераховується з варіантів, а не окремо.
 */
export interface ApplyConsumeResult {
  item: PantryItem | null;
  deducted: number;
  unit: string | null;
  /**
   * Недобір: скільки не вистачило, коли списували більше, ніж лежало (в
   * одиниці `unit`). Є лише коли > 0 — UI може сказати «не вистачило 350 г».
   */
  shortfall?: number;
  /** Той самий недобір у грамах (те, що просили списати, мінус те, що було). */
  shortfallGrams?: number;
}

export function applyConsumeToPantryItem(
  item: PantryItem,
  gramsConsumed: number,
  variantName?: string | null,
): ApplyConsumeResult | null {
  const qty = Number(item.qty);
  if (!Number.isFinite(qty) || qty <= 0) return null;

  const sources = Array.isArray(item.sources) ? item.sources : null;
  if (sources && sources.length > 0) {
    // Варіанти завжди в базовій одиниці (`г`/`мл`/`шт`), а `item.unit` може
    // бути «л»/«кг» зі старих даних: арифметику ведемо в одиниці варіантів,
    // інакше «-0.2 л» віднімалось би від 1000 мл («999.8 л»).
    const baseUnit = normalizeUnit(sources[0]!.unit) ?? item.unit;
    const deduct = gramsToUnitQty(gramsConsumed, baseUnit, item.name);
    if (deduct == null) return null;
    const { sources: next, shortfall } = consumeFromSourcesDetailed(
      sources,
      deduct,
      variantName,
    );
    const total = sourcesTotal(next);
    const extra = shortfallFields(shortfall, deduct, gramsConsumed);
    if (next.length === 0 || total <= 0) {
      return { item: null, deducted: deduct, unit: baseUnit, ...extra };
    }
    return {
      item: { ...item, qty: total, unit: baseUnit, sources: next },
      deducted: deduct,
      unit: baseUnit,
      ...extra,
    };
  }

  const deduct = gramsToUnitQty(gramsConsumed, item.unit, item.name);
  if (deduct == null) return null;

  const remaining = qty - deduct;
  if (remaining <= 0) {
    return {
      item: null,
      deducted: deduct,
      unit: item.unit,
      ...shortfallFields(roundBase(-remaining), deduct, gramsConsumed),
    };
  }
  // Округлення до 0.001 (як у гілці з варіантами), а не до 0.1: крок 0.1 для
  // `кг`/`л` — це 100 г/мл, і порція < 50 г округлювалась назад до старого
  // залишку. `deducted` — фактична різниця qty до/після, щоб подія журналу
  // (ADR-0077) дорівнювала зміні залишку. Гілка вичерпання вище лишає сиру
  // `deduct`: перевитрату журнал має показати, а не обрізати.
  const newQty = roundBase(remaining);
  // Залишок < 0.0005 округлюється в нуль — позиція зникає, подія = увесь qty.
  if (newQty <= 0) return { item: null, deducted: qty, unit: item.unit };
  return {
    item: { ...item, qty: newQty },
    deducted: roundBase(qty - newQty),
    unit: item.unit,
  };
}

function shortfallFields(
  shortfall: number,
  deduct: number,
  gramsConsumed: number,
): { shortfall?: number; shortfallGrams?: number } {
  if (!(shortfall > 0) || !(deduct > 0)) return {};
  return {
    shortfall,
    shortfallGrams: roundBase((gramsConsumed * shortfall) / deduct),
  };
}
