/**
 * zakaz.ua (stores-api) normalizer: картка одного товару магазину.
 *
 * Джерело точкове: сервер питає рівно одну картку за штрихкодом, який
 * людина щойно відсканувала і якого немає ні в каталозі, ні в OFF
 * (`modules/nutrition/zakazLookup.ts`). Беремо лише факти з етикетки
 * виробника: назву, торгову марку, КБЖВ і сіль/цукри/насичені жири на
 * 100 г. Опис, фото, ціни й склад НЕ беремо навмисно: це вже вміст
 * вітрини, а не факти етикетки (рішення 2026-12-14, див. журнал рішень
 * у `docs/product/modules/nutrition.md`).
 */

// ── Raw upstream types ───────────────────────────────────────────────────────

export interface ZakazProduct {
  ean?: string | null;
  sku?: string | null;
  title?: string | null;
  weight?: number | null;
  nutrition_facts?: Record<string, unknown> | null;
  producer?: { trademark?: string | null } | null;
}

export interface ZakazProductResponse {
  product?: ZakazProduct | null;
}

// ── Normalized output type ───────────────────────────────────────────────────

export interface NormalizedZakazBarcode {
  name: string;
  brand: string | null;
  kcal_100g: number | null;
  protein_100g: number | null;
  fat_100g: number | null;
  carbs_100g: number | null;
  servingSize: null;
  servingGrams: null;
  source: "zakaz";
  imageUrl: null;
  nutrients: {
    fiber_100g: number | null;
    sugars_100g: number | null;
    saturatedFat_100g: number | null;
    salt_100g: number | null;
    alcohol_100g: null;
  };
}

// ── Implementation ───────────────────────────────────────────────────────────

const KJ_PER_KCAL = 4.184;

/** Кома як десятковий роздільник і пробіл між тисячами: "1 046,00" → "1046.00". */
function normalizeNumberText(raw: string): string {
  return raw.replace(/(\d)[\s\u00a0\u202f]+(?=\d)/g, "$1").replace(/,/g, ".");
}

function firstNumber(raw: string): number | null {
  const m = normalizeNumberText(raw).match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** "2.80г" → 2.8. Інший формат або відʼємне число дає `null`. */
export function parseZakazGrams(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? value : null;
  }
  if (typeof value !== "string") return null;
  return firstNumber(value);
}

/**
 * Енергія приходить рядком: "53.00ккал", інколи з кілоджоулями поруч або
 * лише в них. Перевага за ккал; лише кДж переводимо діленням на 4,184.
 */
export function parseZakazEnergyKcal(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? value : null;
  }
  if (typeof value !== "string") return null;
  const s = normalizeNumberText(value.toLowerCase());
  const kcal = s.match(/(\d+(?:\.\d+)?)\s*ккал|(\d+(?:\.\d+)?)\s*kcal/);
  if (kcal) return Number(kcal[1] ?? kcal[2]);
  const kj = s.match(/(\d+(?:\.\d+)?)\s*(?:кдж|kj)/);
  if (kj) return Math.round((Number(kj[1]) / KJ_PER_KCAL) * 10) / 10;
  return firstNumber(s);
}

/**
 * Порожня картка: stores-api на невідомий штрихкод відповідає 200 із
 * заглушкою (`sku: null`, `title` дорівнює самому коду), а не 404. Такий
 * рядок означає «немає в цьому магазині».
 */
function isPlaceholder(p: ZakazProduct): boolean {
  const title = (p.title ?? "").trim();
  return !p.sku || !title || /^\d+$/.test(title);
}

export function normalizeZakazBarcode(
  data: ZakazProductResponse | null | undefined,
): NormalizedZakazBarcode | null {
  const p = data?.product;
  if (!p || isPlaceholder(p)) return null;
  const nf = p.nutrition_facts ?? {};

  const kcal = parseZakazEnergyKcal(nf["ingredient_energy"]);
  const protein = parseZakazGrams(nf["ingredient_protein"]);
  const fat = parseZakazGrams(nf["ingredient_fat"]);
  const carbs = parseZakazGrams(nf["ingredient_carbohydrates"]);
  // Без жодного макроса картка нічого не дає для логу їжі: краще чесний
  // miss і ручне введення, ніж назва без чисел.
  if (kcal == null && protein == null && fat == null && carbs == null) {
    return null;
  }

  return {
    name: (p.title ?? "").trim(),
    brand: p.producer?.trademark?.trim() || null,
    kcal_100g: kcal,
    protein_100g: protein,
    fat_100g: fat,
    carbs_100g: carbs,
    servingSize: null,
    servingGrams: null,
    source: "zakaz",
    imageUrl: null,
    nutrients: {
      fiber_100g: parseZakazGrams(nf["ingredient_fiber"]),
      sugars_100g: parseZakazGrams(nf["ingredient_sugars"]),
      saturatedFat_100g: parseZakazGrams(nf["ingredient_fats_saturated"]),
      salt_100g: parseZakazGrams(nf["ingredient_salt"]),
      alcohol_100g: null,
    },
  };
}
