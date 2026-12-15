/**
 * Спільна база продуктів зі штрихкодом, які люди ввели з етикетки
 * (спека `docs/work/specs/nutrition-shared-products.md`, міграція 188).
 *
 * AI-CONTEXT (рішення власника 2026-12-14): внесок видно всім одразу після
 * автоперевірки, без ручної модерації. Для одного коду діє версія, яку ввело
 * більше різних людей, за нічиєї перша за часом; три скарги від різних
 * людей ховають версію. Автор у видачу не потрапляє ніколи.
 *
 * AI-DANGER: `user_id` у цьому модулі живе лише в SQL. Жоден тип, що
 * повертається назовні (`BarcodeProduct`), його не несе; тест у
 * `productContributions.test.ts` стереже, що видача не містить автора.
 */
import type {
  BarcodeProduct,
  ProductContributionInput,
} from "@sergeant/shared/schemas";
import { query } from "../../db.js";

/** Скільки скарг від різних людей ховає версію (Р5 спеки). */
export const REPORT_HIDE_THRESHOLD = 3;

/** Ворота Атвотера, ті самі числа, що в `productCatalog.ts`. */
const ATWATER_ABS_TOLERANCE_KCAL = 30;
const ATWATER_REL_TOLERANCE = 0.25;

/**
 * Ключ версії: значення так, як друкує етикетка (ккал до цілого, макроси до
 * 0,1 г). Однаковий ключ = та сама версія; назва й марка не входять.
 */
export function contributionVersionKey(
  input: Pick<
    ProductContributionInput,
    "kcal_100g" | "protein_100g" | "fat_100g" | "carbs_100g"
  >,
): string {
  const kcal =
    input.kcal_100g == null ? "-" : String(Math.round(input.kcal_100g));
  const g = (v: number | null) => (v == null ? "-" : v.toFixed(1));
  return [
    kcal,
    g(input.protein_100g),
    g(input.fat_100g),
    g(input.carbs_100g),
  ].join("|");
}

export type QualityVerdict =
  { ok: true } | { ok: false; reason: "no_macros" | "atwater" };

/**
 * Автоперевірка (Р3): щонайменше один макрос, і калорійність сходиться з
 * макросами за Атвотером у межах `max(30 ккал, 25%)`. Межі значень уже
 * тримає схема запиту. Якщо бракує хоч одного з чотирьох чисел, Атвотер не
 * рахується, як і в каталозі (`atwater_delta_kcal` тоді NULL).
 */
export function checkContributionQuality(
  input: ProductContributionInput,
): QualityVerdict {
  const { kcal_100g: k, protein_100g: p, fat_100g: f, carbs_100g: c } = input;
  if (k == null && p == null && f == null && c == null) {
    return { ok: false, reason: "no_macros" };
  }
  if (k != null && p != null && f != null && c != null) {
    const fromMacros = 4 * p + 9 * f + 4 * c;
    const delta = Math.abs(k - fromMacros);
    const allowed = Math.max(
      ATWATER_ABS_TOLERANCE_KCAL,
      ATWATER_REL_TOLERANCE * fromMacros,
    );
    if (delta > allowed) return { ok: false, reason: "atwater" };
  }
  return { ok: true };
}

/** Створити чи оновити версію автора; відкликаний внесок повертається. */
export async function saveContribution(
  userId: string,
  barcode: string,
  input: ProductContributionInput,
): Promise<string> {
  const versionKey = contributionVersionKey(input);
  await query(
    `INSERT INTO product_contributions
       (barcode, user_id, name, brand,
        kcal_100g, protein_100g, fat_100g, carbs_100g,
        fiber_100g, sugars_100g, saturated_fat_100g, salt_100g,
        version_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     ON CONFLICT (barcode, user_id) DO UPDATE
       SET name = EXCLUDED.name,
           brand = EXCLUDED.brand,
           kcal_100g = EXCLUDED.kcal_100g,
           protein_100g = EXCLUDED.protein_100g,
           fat_100g = EXCLUDED.fat_100g,
           carbs_100g = EXCLUDED.carbs_100g,
           fiber_100g = EXCLUDED.fiber_100g,
           sugars_100g = EXCLUDED.sugars_100g,
           saturated_fat_100g = EXCLUDED.saturated_fat_100g,
           salt_100g = EXCLUDED.salt_100g,
           version_key = EXCLUDED.version_key,
           withdrawn_at = NULL,
           updated_at = NOW()`,
    [
      barcode,
      userId,
      input.name.trim(),
      input.brand?.trim() || null,
      input.kcal_100g,
      input.protein_100g,
      input.fat_100g,
      input.carbs_100g,
      input.fiber_100g ?? null,
      input.sugars_100g ?? null,
      input.saturatedFat_100g ?? null,
      input.salt_100g ?? null,
      versionKey,
    ],
    { op: "product_contributions.upsert" },
  );
  return versionKey;
}

/** Відкликати свій внесок (Р7). Чужий рядок `WHERE user_id` не зачепить. */
export async function withdrawContribution(
  userId: string,
  barcode: string,
): Promise<void> {
  await query(
    `UPDATE product_contributions
        SET withdrawn_at = NOW(), updated_at = NOW()
      WHERE barcode = $1 AND user_id = $2 AND withdrawn_at IS NULL`,
    [barcode, userId],
    { op: "product_contributions.withdraw" },
  );
}

interface WinnerRow {
  name: string;
  brand: string | null;
  kcal_100g: number | null;
  protein_100g: number | null;
  fat_100g: number | null;
  carbs_100g: number | null;
  fiber_100g: number | null;
  sugars_100g: number | null;
  saturated_fat_100g: number | null;
  salt_100g: number | null;
  version_key: string;
}

/**
 * Переможна неприхована версія (Р4, Р5): більше різних авторів, за нічиєї
 * та, чий перший внесок старший. Назва й числа беруться з першого внеску
 * цієї версії.
 */
async function findWinner(barcode: string): Promise<WinnerRow | null> {
  const { rows } = await query<WinnerRow>(
    `WITH hidden AS (
       SELECT version_key
         FROM product_contribution_reports
        WHERE barcode = $1
        GROUP BY version_key
       HAVING count(*) >= $2
     ),
     versions AS (
       SELECT version_key, count(*) AS votes, min(created_at) AS first_at
         FROM product_contributions
        WHERE barcode = $1
          AND withdrawn_at IS NULL
          AND version_key NOT IN (SELECT version_key FROM hidden)
        GROUP BY version_key
     ),
     winner AS (
       SELECT version_key FROM versions
        ORDER BY votes DESC, first_at ASC
        LIMIT 1
     )
     SELECT c.name, c.brand, c.kcal_100g, c.protein_100g, c.fat_100g,
            c.carbs_100g, c.fiber_100g, c.sugars_100g,
            c.saturated_fat_100g, c.salt_100g, c.version_key
       FROM product_contributions c
       JOIN winner w ON w.version_key = c.version_key
      WHERE c.barcode = $1 AND c.withdrawn_at IS NULL
      ORDER BY c.created_at ASC
      LIMIT 1`,
    [barcode, REPORT_HIDE_THRESHOLD],
    { op: "product_contributions.winner" },
  );
  return rows[0] ?? null;
}

/** Видача для сканера: переможна версія як `BarcodeProduct` без автора. */
export async function lookupContribution(
  barcode: string,
): Promise<BarcodeProduct | null> {
  const row = await findWinner(barcode);
  if (!row) return null;
  const hasExtra =
    row.fiber_100g != null ||
    row.sugars_100g != null ||
    row.saturated_fat_100g != null ||
    row.salt_100g != null;
  return {
    name: row.name,
    brand: row.brand,
    kcal_100g: row.kcal_100g,
    protein_100g: row.protein_100g,
    fat_100g: row.fat_100g,
    carbs_100g: row.carbs_100g,
    servingSize: null,
    servingGrams: null,
    source: "user",
    imageUrl: null,
    ...(hasExtra
      ? {
          nutrients: {
            fiber_100g: row.fiber_100g,
            sugars_100g: row.sugars_100g,
            saturatedFat_100g: row.saturated_fat_100g,
            salt_100g: row.salt_100g,
            alcohol_100g: null,
          },
        }
      : {}),
  };
}

/**
 * Скарга на версію, яку зараз видно (Р5). Одна людина рахується один раз
 * (PK). Повертає `null`, якщо скаржитись нема на що.
 */
export async function reportCurrentVersion(
  userId: string,
  barcode: string,
): Promise<{ hidden: boolean } | null> {
  const winner = await findWinner(barcode);
  if (!winner) return null;
  await query(
    `INSERT INTO product_contribution_reports (barcode, version_key, user_id)
     VALUES ($1, $2, $3)
     ON CONFLICT DO NOTHING`,
    [barcode, winner.version_key, userId],
    { op: "product_contribution_reports.insert" },
  );
  const { rows } = await query<{ n: number }>(
    `SELECT count(*)::int AS n FROM product_contribution_reports
      WHERE barcode = $1 AND version_key = $2`,
    [barcode, winner.version_key],
    { op: "product_contribution_reports.count" },
  );
  return { hidden: (rows[0]?.n ?? 0) >= REPORT_HIDE_THRESHOLD };
}
