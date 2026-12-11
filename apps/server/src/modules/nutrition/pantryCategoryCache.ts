/**
 * Шар БД спільного кешу рішень моделі про категорію товару комори (фаза Б
 * спеки `docs/work/specs/pantry-categorization-ai.md`, таблиця
 * `pantry_category_cache`, міграція 184).
 *
 * AI-DANGER: у таблиці немає жодного посилання на користувача, і цей модуль
 * його не передає й не запамʼятовує: жоден запит тут не приймає `userId`.
 * Лічильник зустрічей росте без памʼяті, ким саме (§3 спеки). Додавати
 * користувача в сигнатури нижче не можна. Дзеркала таблиці (читання всіх
 * рядків) немає свідомо: вільні назви несуть персональні дані.
 */
import { query } from "../../db.js";

export type CategorySource = "ai" | "human";

export interface CacheEntry {
  nameNorm: string;
  categoryId: string;
  source: CategorySource;
  /** Epoch-мілісекунди `resolved_at` (число: timestamptz читається як Date). */
  resolvedAtMs: number;
}

interface CacheRow {
  name_norm: string;
  category_id: string;
  source: CategorySource;
  resolved_at: Date | string;
}

function toEntry(row: CacheRow): CacheEntry {
  return {
    nameNorm: row.name_norm,
    categoryId: row.category_id,
    source: row.source,
    resolvedAtMs: new Date(row.resolved_at).getTime(),
  };
}

/** Стеля лічильника: int4 не переповниться, а поріг промоції це 3. */
const ENCOUNTERS_CAP = 1_000_000;

/**
 * Знайти рішення за назвами; з `countEncounter: true` зарахувати кожному
 * знайденому зустріч (+1), одним запитом. Той, хто не знайшовся, у відповідь
 * не потрапляє.
 *
 * Лічильник зустрічей: перший, хто спитав про назву, дає `encounters = 1`
 * (вставка моделлю, `storeAiResolution`); кожне НОВЕ питання клієнта про
 * назву, якої він ще не мав, додає 1. Повторні опитування після `pending`
 * (`countEncounter: false`, прапорець `poll` у запиті) не додають: це та сама
 * зустріч, інакше один користувач, що чекає відповіді, накручував би поріг
 * промоції (3) наодинці. Хто саме питав, не зберігається ніде.
 */
export async function lookupAndCount(
  nameNorms: readonly string[],
  catalogVersion: number,
  opts: { countEncounter: boolean } = { countEncounter: true },
): Promise<Map<string, CacheEntry>> {
  const out = new Map<string, CacheEntry>();
  if (nameNorms.length === 0) return out;
  const { rows } = opts.countEncounter
    ? await query<CacheRow>(
        `UPDATE pantry_category_cache
            SET encounters = LEAST(encounters + 1, $3::int)
          WHERE catalog_version = $1
            AND name_norm = ANY($2::text[])
      RETURNING name_norm, category_id, source, resolved_at`,
        [catalogVersion, [...nameNorms], ENCOUNTERS_CAP],
        { op: "pantry_category_cache.lookup_count" },
      )
    : await query<CacheRow>(
        `SELECT name_norm, category_id, source, resolved_at
           FROM pantry_category_cache
          WHERE catalog_version = $1
            AND name_norm = ANY($2::text[])`,
        [catalogVersion, [...nameNorms]],
        { op: "pantry_category_cache.lookup" },
      );
  for (const row of rows) out.set(row.name_norm, toEntry(row));
  return out;
}

export interface AiResolution {
  nameNorm: string;
  catalogVersion: number;
  categoryId: string;
  /** Сира відповідь моделі для аудиту кураторства (§3 спеки). */
  modelResponse: Record<string, unknown>;
}

/** Чи є рядок за ключем (Гейт 3 між запитами: не питати модель удруге). */
export async function cacheEntryExists(
  nameNorm: string,
  catalogVersion: number,
): Promise<boolean> {
  const { rows } = await query<{ one: number }>(
    `SELECT 1 AS one FROM pantry_category_cache
      WHERE name_norm = $1 AND catalog_version = $2`,
    [nameNorm, catalogVersion],
    { op: "pantry_category_cache.exists" },
  );
  return rows.length > 0;
}

/**
 * Записати відповідь моделі з `encounters = 1`: той, хто першим спитав,
 * і є першою зустріччю. `ON CONFLICT DO NOTHING`: рішення, що вже є
 * (чужий паралельний запис чи правка людини), ніколи не перезаписується
 * машинним, і та сама назва не може змінити категорію. `true`, коли рядок
 * справді вставлено.
 */
export async function storeAiResolution(r: AiResolution): Promise<boolean> {
  const { rows } = await query<{ name_norm: string }>(
    `INSERT INTO pantry_category_cache
            (name_norm, catalog_version, category_id, source, encounters, model_response)
     VALUES ($1, $2, $3, 'ai', 1, $4::jsonb)
     ON CONFLICT (name_norm, catalog_version) DO NOTHING
     RETURNING name_norm`,
    [
      r.nameNorm,
      r.catalogVersion,
      r.categoryId,
      JSON.stringify(r.modelResponse),
    ],
    { op: "pantry_category_cache.store_ai" },
  );
  return rows.length > 0;
}
