/**
 * Шар БД спільного кешу рішень моделі про категорію товару комори (фаза Б
 * спеки `docs/work/specs/pantry-categorization-ai.md`, таблиця
 * `pantry_category_cache`, міграція 184).
 *
 * AI-DANGER: у таблиці немає жодного посилання на користувача, і цей модуль
 * його не передає й не запамʼятовує: жоден запит тут не приймає `userId`.
 * Лічильник зустрічей росте без памʼяті, ким саме (§3 спеки). Додавати
 * користувача в сигнатури нижче не можна.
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
 * Знайти рішення за назвами й зарахувати кожному зустріч (+1), одним
 * запитом. Той, хто не знайшовся, у відповідь не потрапляє.
 *
 * Зустріч рахується на кожне читання, де клієнт НЕ мав рішення в локальному
 * дзеркалі (веб питає лише про такі назви), тож один користувач не накручує
 * лічильник повторами. Хто саме питав, не зберігається ніде.
 */
export async function lookupAndCount(
  nameNorms: readonly string[],
  catalogVersion: number,
): Promise<Map<string, CacheEntry>> {
  const out = new Map<string, CacheEntry>();
  if (nameNorms.length === 0) return out;
  const { rows } = await query<CacheRow>(
    `UPDATE pantry_category_cache
        SET encounters = LEAST(encounters + 1, $3::int)
      WHERE catalog_version = $1
        AND name_norm = ANY($2::text[])
  RETURNING name_norm, category_id, source, resolved_at`,
    [catalogVersion, [...nameNorms], ENCOUNTERS_CAP],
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

/**
 * Записати відповідь моделі. `ON CONFLICT DO NOTHING`: рішення, що вже є
 * (чужий паралельний запис чи правка людини), ніколи не перезаписується
 * машинним, і та сама назва не може змінити категорію. `true`, коли рядок
 * справді вставлено.
 */
export async function storeAiResolution(r: AiResolution): Promise<boolean> {
  const { rows } = await query<{ name_norm: string }>(
    `INSERT INTO pantry_category_cache
            (name_norm, catalog_version, category_id, source, model_response)
     VALUES ($1, $2, $3, 'ai', $4::jsonb)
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

export interface MirrorCursor {
  afterMs: number;
  afterName: string;
}

export interface MirrorPage {
  entries: CacheEntry[];
  nextCursor: MirrorCursor | null;
}

/**
 * Сторінка дзеркала для офлайн-читання клієнта: рядки поточної версії
 * каталогу після курсора `(resolved_at, name_norm)`, за зростанням.
 *
 * Курсор у мілісекундах збігається із збереженим значенням (колонка
 * `TIMESTAMPTZ(3)`), тож порівняння точне, а рядок курсора не повертається
 * вдруге. Мілісекунди в timestamptz повертаються без float:
 * `'epoch' + мс * interval '1 ms'`.
 */
export async function readMirrorPage(
  catalogVersion: number,
  cursor: MirrorCursor,
  limit: number,
): Promise<MirrorPage> {
  const { rows } = await query<CacheRow>(
    `SELECT name_norm, category_id, source, resolved_at
       FROM pantry_category_cache
      WHERE catalog_version = $1
        AND (resolved_at, name_norm) >
            ('epoch'::timestamptz + $2::bigint * interval '1 millisecond', $3::text)
      ORDER BY resolved_at, name_norm
      LIMIT $4`,
    [catalogVersion, cursor.afterMs, cursor.afterName, limit + 1],
    { op: "pantry_category_cache.mirror_page" },
  );
  const hasMore = rows.length > limit;
  const entries = rows.slice(0, limit).map(toEntry);
  const last = entries.at(-1);
  return {
    entries,
    nextCursor:
      hasMore && last
        ? { afterMs: last.resolvedAtMs, afterName: last.nameNorm }
        : null,
  };
}
