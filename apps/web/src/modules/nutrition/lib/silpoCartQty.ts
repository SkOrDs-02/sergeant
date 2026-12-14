/**
 * Last validated: 2026-12-14
 * Status: Active
 *
 * Кількість рядка «У кошик Сільпо»: що означає число в степері, з чого
 * воно стартує і як крокує.
 *
 * Два різні товари. Фасований (`weighted: false`): кількість це штуки
 * каталогу, ціле ≥ 1, а `displayRatio` («400г») це вміст однієї штуки.
 * Ваговий (`weighted: true`, мʼясо, риба): кількість у кілограмах кратна
 * `step`, ціна `priceKop` за кілограм, а `displayRatio` («100г») лише
 * одиниця, за яку Сільпо показує ціну на сайті. До 2026-12-14 обидва
 * рахувались як фасовані: «324 ₴ / 100г» замість 32,40 за 100 г і кілограм
 * мʼяса на кожен рядок незалежно від списку.
 */
import { formatNumberUk } from "@sergeant/shared";
import { parseQuantity, toBase } from "@sergeant/nutrition-domain";
import type { SilpoCartMatchDto } from "@shared/api";

/** Крок вагового товару, коли каталог його не дав: 100 г. */
const DEFAULT_WEIGHT_STEP_KG = 0.1;
/** Без потреби зі списку ваговий рядок стартує з пів кілограма. */
const DEFAULT_WEIGHT_KG = 0.5;

type QtyMatch = Partial<
  Pick<SilpoCartMatchDto, "weighted" | "step" | "displayRatio">
>;

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function isWeightedMatch(match: QtyMatch | undefined): boolean {
  return match?.weighted === true;
}

/**
 * Крок степера: кілограми для вагового, 1 штука для фасованого.
 *
 * Крок вагового береться з каталогу лише в межах [1 г; 1 кг]. Живого хіта
 * з `step` ми ще не бачили, а тула кошика описує його в кілограмах («0.5
 * for 500g step»); крок 100 у грамах тут дав би степер по 100 кг. Крок
 * має бути цілим числом грамів: уся арифметика кроку тримається в трьох
 * знаках (`round3`), і крок 0,0011 кг дав би кількість поза сіткою.
 */
export function qtyStep(match: QtyMatch | undefined): number {
  if (!isWeightedMatch(match)) return 1;
  const step = match?.step;
  const wholeGrams =
    step != null && Math.abs(step * 1000 - Math.round(step * 1000)) < 1e-9;
  return step != null && wholeGrams && step >= 0.001 && step <= 1
    ? step
    : DEFAULT_WEIGHT_STEP_KG;
}

/** Найменша кількість, яку можна покласти: один крок. */
export function minQty(match: QtyMatch | undefined): number {
  return qtyStep(match);
}

/** Привести довільне число до сітки кроку товару, не нижче мінімуму. */
export function normalizeQty(match: QtyMatch | undefined, qty: number): number {
  const step = qtyStep(match);
  if (!Number.isFinite(qty)) return step;
  const snapped = round3(Math.round(qty / step) * step);
  return Math.max(step, snapped);
}

/** Кілька штук або кілограмів, що покривають `base` (у базовій одиниці), угору до кроку. */
function ceilToStep(value: number, step: number): number {
  // Епсилон: 0.3 / 0.1 у float дає 2.9999999999999996, а не 3.
  return round3(Math.ceil(value / step - 1e-9) * step);
}

/**
 * Стартова кількість рядка.
 *
 * - `need` («360 г») із маси: ваговому стає кілограмами вгору до кроку,
 *   фасованому стає числом упаковок за `displayRatio` того самого виміру.
 * - Голе число зі списку («2») фасованому означає штуки, як і раніше.
 * - Нічого з цього не зійшлось: 1 штука або {@link DEFAULT_WEIGHT_KG}.
 */
export function seedQty(
  match: QtyMatch | undefined,
  need: string | undefined,
  listCount: number | undefined,
): number {
  const needParsed = parseQuantity(need);
  const needBase = needParsed
    ? toBase(needParsed.value, needParsed.unit)
    : null;

  if (isWeightedMatch(match)) {
    const step = qtyStep(match);
    if (needBase?.dimension === "mass") {
      return Math.max(step, ceilToStep(needBase.base / 1000, step));
    }
    return normalizeQty(match, DEFAULT_WEIGHT_KG);
  }

  if (listCount != null && listCount > 0) {
    return Math.max(1, Math.round(listCount));
  }
  // Упаковки рахуємо лише тоді, коли API прямо сказав «не ваговий». Старий
  // API поля не шле, і вагове мʼясо з «100г» дало б 12 «упаковок» на 1,2 кг.
  if (match?.weighted !== false) return 1;
  const pack = parseQuantity(match.displayRatio);
  const packBase = pack ? toBase(pack.value, pack.unit) : null;
  if (
    needBase &&
    packBase &&
    packBase.base > 0 &&
    needBase.dimension === packBase.dimension
  ) {
    return Math.max(1, ceilToStep(needBase.base / packBase.base, 1));
  }
  return 1;
}

/** Кількість рядка кошика Сільпо після запису: без float-хвостів і з комою. */
export function formatCartLineQty(qty: number): string {
  return formatNumberUk(round3(qty));
}

/** Підпис кількості в степері: «0,4 кг» для вагового, «2» для фасованого. */
export function formatCartQty(
  match: QtyMatch | undefined,
  qty: number,
): string {
  if (isWeightedMatch(match)) return `${formatNumberUk(qty)}\u00a0кг`;
  return String(qty);
}
