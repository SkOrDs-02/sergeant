/**
 * pgvector реалізація `VectorStore`. Працює з таблицею `ai_memories`
 * (міграція 025), HALFVEC(1024) + HNSW + hash-партиціонування.
 *
 * Контракт у `types.ts → VectorStore`. Тут — single conccrete impl.
 *
 * Notes:
 *  - bigint у pg-driver-і повертається як string. Коеrcимо у `number`
 *    у serializer (rule #1, AGENTS.md). Стовпчик `id` BIGSERIAL,
 *    тому JS-side завжди бачимо `Number(row.id)`.
 *  - `halfvec` та `vector` мають однаковий wire-format-стрічний
 *    `[x, y, z, ...]`. pgvector сам каст-ить literals → halfvec при
 *    INSERT.
 *  - Cosine distance у pgvector — `<=>` оператор. distance ∈ [0, 2],
 *    similarity = 1 - distance/2 ∈ [0, 1] (для нормалізованих
 *    вeкторів — completely-equivalent з cosine similarity).
 */

import type pg from "pg";
import { env } from "../../env.js";
import { logger } from "../../obs/logger.js";
import { runWithBypassContext, runWithUserContext } from "../../dbContext.js";
import type {
  InTransactionHook,
  MemoryQueryOptions,
  MemoryQueryResult,
  MemorySource,
  MemoryWrite,
  VectorStore,
} from "./types.js";

/**
 * Серіалізує Float32Array у формат, який pgvector приймає у літералі:
 * `'[0.1,0.2,0.3]'`. NaN / Infinity не валідні (Voyage їх не
 * повертає, але safety check захищає від будь-яких артефактів).
 */
function serializeEmbedding(vec: Float32Array): string {
  const parts: string[] = [];
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i];
    if (!Number.isFinite(v)) {
      throw new Error(
        `Embedding contains non-finite value at index ${i}: ${v}`,
      );
    }
    parts.push(v!.toString());
  }
  return `[${parts.join(",")}]`;
}

/**
 * Валідує `userId` перед SQL-параметризацією. Better Auth `user.id`
 * — ULID (26 chars, alphanumeric). Сторонні значення можуть зʼявитись
 * з тестів або кривих міграцій. Якщо userId порожній — ANN-запит
 * без partition-key крутить весь HNSW (тобто на ~1M рядках — катастрофа).
 */
function assertNonEmptyUserId(userId: string): void {
  if (!userId || userId.length === 0) {
    throw new Error("userId is required for vector store operations");
  }
}

interface PgVectorRow {
  id: string;
  source: string;
  source_ref: string | null;
  content: string;
  embedding_provider: string;
  embedding_model: string;
  embedding_version: string;
  metadata: Record<string, unknown>;
  created_at: Date;
  distance: string | number;
}

function rowToResult(row: PgVectorRow): MemoryQueryResult {
  const distance =
    typeof row.distance === "string" ? Number(row.distance) : row.distance;
  // Cosine distance ∈ [0, 2]; similarity = 1 - distance/2 ∈ [0, 1].
  const score = Math.max(0, Math.min(1, 1 - distance / 2));

  return {
    id: Number(row.id),
    source: row.source as MemorySource,
    sourceRef: row.source_ref,
    content: row.content,
    embeddingMeta: {
      provider: row.embedding_provider,
      model: row.embedding_model,
      version: row.embedding_version,
      dim: env.VOYAGE_EMBEDDING_DIM,
    },
    metadata: row.metadata ?? {},
    score,
    createdAt: row.created_at,
  };
}

/**
 * Створює pgvector-store, привʼязаний до конкретного `pg.Pool`.
 * У production — global pool з `db.ts`; у тестах — pool, що
 * вказує на testcontainer.
 */
export function createPgVectorStore(pool: pg.Pool): VectorStore {
  return {
    async upsert(input: MemoryWrite[]): Promise<void> {
      if (input.length === 0) return;

      for (const row of input) assertNonEmptyUserId(row.userId);

      // RLS-контекст: батч одного користувача (звичайний випадок: джоба
      // ingest-черги) пишемо під його `app.user_id`, щоб WITH CHECK політики
      // відсікав чужий `user_id`. Змішаний батч не належить жодному
      // користувачеві й іде під bypass.
      const firstUserId = input[0]!.userId;
      const singleUser = input.every((row) => row.userId === firstUserId);
      const run = <T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> =>
        singleUser
          ? runWithUserContext(pool, firstUserId, fn)
          : runWithBypassContext(pool, fn);

      await run(async (client) => {
        // Один SQL, мульти-row INSERT через UNNEST для performance.
        // Без UNNEST — N окремих INSERT-ів, кожен з round-trip-ом.
        // На 32-batch-у це ~50 мс vs ~500 мс.
        //
        // Конфлікт unique (user_id, source, source_ref) → ON CONFLICT
        // не використовуємо: партиція не має unique-constraint-у на
        // ці 3 стовпці (PARTITION BY HASH дозволяє лише через PK).
        // Замість — caller відповідальний за unique-логіку (PR2:
        // queue-row має idempotency-key).
        const placeholders: string[] = [];
        const values: unknown[] = [];
        let idx = 1;
        for (const row of input) {
          placeholders.push(
            `($${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}::halfvec, $${idx++}, $${idx++}, $${idx++}, $${idx++}::jsonb)`,
          );
          values.push(
            row.userId,
            row.source,
            row.sourceRef,
            row.content,
            serializeEmbedding(row.embedding),
            row.embeddingMeta.provider,
            row.embeddingMeta.model,
            row.embeddingMeta.version,
            JSON.stringify(row.metadata ?? {}),
          );
        }

        const sql = `
          INSERT INTO ai_memories (
            user_id, source, source_ref, content,
            embedding,
            embedding_provider, embedding_model, embedding_version,
            metadata
          ) VALUES ${placeholders.join(", ")}
        `;

        await client.query(sql, values);
      });
    },

    async query(opts: MemoryQueryOptions): Promise<MemoryQueryResult[]> {
      assertNonEmptyUserId(opts.userId);
      if (opts.topK <= 0) return [];

      return runWithUserContext(pool, opts.userId, async (client) => {
        // ef_search per-session — впливає лише на цей конект.
        // SET LOCAL обмежує scope до транзакції (її відкриває
        // `runWithUserContext`, там же ставиться `app.user_id`).
        const efSearch = opts.efSearch ?? env.AI_MEMORY_HNSW_EF_SEARCH;
        // eslint-disable-next-line no-restricted-syntax -- SET LOCAL does not accept $-params; efSearch is integer-coerced via Math.floor, source is env-validated.
        await client.query(
          `SET LOCAL hnsw.ef_search = ${Math.floor(efSearch)}`,
        );

        const params: unknown[] = [
          opts.userId,
          serializeEmbedding(opts.embedding),
          opts.topK,
        ];
        // PR-23 (`/forget` slash-команда, migration 067): додаємо
        // `deleted_at IS NULL` як hard read-filter. Soft-deleted rows
        // лишаються у table 7 днів (cleanup cron), але виключаються з
        // recall / digest / RAG. Partial index `ai_memories_active_idx`
        // (`(user_id, created_at DESC) WHERE deleted_at IS NULL`) робить
        // це efficiency-neutral — planner вибирає його для recall hot-path.
        let where = `user_id = $1 AND deleted_at IS NULL`;
        if (opts.sources && opts.sources.length > 0) {
          // Source enum — guard-нутий у CHECK constraint, тож параметрицькі
          // значення безпечні. Використовуємо ANY($N::text[]) для
          // динамічного списку без string-concat-у.
          params.push(opts.sources);
          where += ` AND source = ANY($${params.length}::text[])`;
        }

        // PR-24 (embedding-vendor-abstraction): фільтруємо за активною
        // embedding-моделлю, щоб ANN-пошук не змішував вектори різних
        // моделей. Сьогодні всі рядки — voyage-3.5-lite, тому фільтр
        // behavior-neutral. Але при майбутньому перемиканні провайдера
        // (подвійний запис → backfill → switch) без цього фільтру HNSW
        // повернув би vectors з іншою basis-space, що ламає recall.
        //
        // Примітка для майбутнього: якщо потрібна справжня multi-model
        // coexistence (запити до кількох моделей одночасно), варто
        // розглянути partial index на (user_id, embedding) WHERE
        // embedding_model = 'X' або `hnsw.iterative_scan` — щоб планувальник
        // зміг використати HNSW-індекс для ORDER BY ... LIMIT навіть при
        // наявності додаткового WHERE-предиката. Деталі — у
        // docs/start/instructions/embedding-provider-migration.md.
        params.push(env.VOYAGE_EMBEDDING_MODEL);
        where += ` AND embedding_model = $${params.length}`;

        const sql = `
          SELECT
            id,
            source,
            source_ref,
            content,
            embedding_provider,
            embedding_model,
            embedding_version,
            metadata,
            created_at,
            embedding <=> $2::halfvec AS distance
          FROM ai_memories
          WHERE ${where}
          ORDER BY embedding <=> $2::halfvec
          LIMIT $3
        `;

        const result = await client.query<PgVectorRow>(sql, params);
        return result.rows.map(rowToResult);
      });
    },

    async deleteBySource(
      userId: string,
      source: MemorySource,
      sourceRef: string,
    ): Promise<void> {
      assertNonEmptyUserId(userId);
      await runWithUserContext(pool, userId, (client) =>
        client.query(
          `DELETE FROM ai_memories
           WHERE user_id = $1 AND source = $2 AND source_ref = $3`,
          [userId, source, sourceRef],
        ),
      );
    },

    async deleteAllForUser(
      userId: string,
      afterDelete?: InTransactionHook,
    ): Promise<number> {
      assertNonEmptyUserId(userId);
      return runWithUserContext(pool, userId, async (client) => {
        const result = await client.query(
          `DELETE FROM ai_memories WHERE user_id = $1`,
          [userId],
        );
        // B11: DLQ (`ai_memory_ingest_failed`, міграція 069) тримає повний
        // текст пам'яті в `payload_json`, а `user_id` без FK — каскад його не
        // дістає, і replay міг би воскресити стерте. Чистимо разом.
        await client.query(
          `DELETE FROM ai_memory_ingest_failed WHERE user_id = $1`,
          [userId],
        );
        if (afterDelete) await afterDelete(client);
        return result.rowCount ?? 0;
      });
    },

    async health(): Promise<{ ok: boolean; provider: "pgvector" }> {
      try {
        const result = await pool.query<{ has_vector: boolean }>(
          `SELECT EXISTS(
             SELECT 1 FROM pg_extension WHERE extname = 'vector'
           ) AS has_vector`,
        );
        return {
          ok: result.rows[0]?.has_vector === true,
          provider: "pgvector",
        };
      } catch (error) {
        logger.warn({
          msg: "ai_memory_pgvector_health_failed",
          error: error instanceof Error ? error.message : String(error),
        });
        return { ok: false, provider: "pgvector" };
      }
    },
  };
}
