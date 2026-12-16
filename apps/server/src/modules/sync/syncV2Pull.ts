import type { Request, Response } from "express";
import pool from "../../db.js";
import { parseQuery } from "../../http/validate.js";
import { SyncV2PullSchema } from "../../http/schemas.js";
import { decryptOpRowForPull } from "../../lib/healthTextCrypto.js";
import {
  syncOpLogPullLagMs,
  syncOpLogPullQueueDepth,
  syncPullPageBytes,
  syncPullTruncatedTotal,
} from "../../obs/metrics.js";
import { env } from "../../env/env.js";
import { elapsedMs } from "../../lib/timing.js";
import { readOriginDeviceId, recordSyncV2 } from "./syncV2-core.js";
import {
  SYNC_OP_LOG_FLOOR_SQL,
  SyncCursorExpiredError,
  isCursorExpired,
} from "./syncOpLogFloor.js";

type WithSessionUser = Request & { user?: { id: string } };

interface PullRow {
  /**
   * Нижня межа журналу користувача (`sync_op_log_floor`, міграція 166);
   * bigint -> string. Є в кожному рядку результату, включно з єдиним
   * «порожнім» рядком (усі поля опа `null`), коли сторінка порожня.
   */
  floor_id?: string | number | null;
  /** `pg_snapshot_xmin` снапшота цього ж запиту (xid8 як текст). */
  snapshot_xmin?: string | null;
  id: string;
  table_name: string;
  op: "insert" | "update" | "delete";
  row: unknown;
  client_ts: Date;
  server_ts: Date;
  origin_device_id: string | null;
  /** `octet_length(row::text)` (int4). */
  row_bytes: number;
  /**
   * `LEAD(id) OVER (ORDER BY id)` - id наступного кандидата сторінки або
   * `null`; bigint, `pg` віддає string (Hard Rule #1).
   */
  next_id: string | null;
}

/** Бюджет сторінки pull у байтах (ADR-0105): env або дефолт 2 MiB. */
const PULL_MAX_BYTES_DEFAULT = 2_097_152;
export function pullByteBudget(): number {
  const v = env.SYNC_V2_PULL_MAX_BYTES;
  return Number.isFinite(v) && v >= 1 ? Math.floor(v) : PULL_MAX_BYTES_DEFAULT;
}

/**
 * Сторінка журналу під байтовим бюджетом (ADR-0105). Спільна для `/pull` і
 * replay у SSE-стрімі: обидва читають той самий журнал, і жоден не має
 * тягнути в Node більше за бюджет. Повертає й нижню межу журналу (`floorId`):
 * для простроченого курсора (`since < floorId`) журнал не читається, `rows`
 * порожні, а рішення про 410 приймає виклик.
 */
export async function selectPullPage(
  userId: string,
  since: number,
  originDeviceId: string | null,
  limit: number,
): Promise<{
  rows: PullRow[];
  truncatedByBudget: boolean;
  floorId: number;
  snapshotXmin: string | null;
}> {
  const budget = pullByteBudget();
  // ADR-0105 §1: бюджет рахує сам Postgres. `page` бере до `limit` рядків,
  // `sized` додає суму `octet_length(row::text)` ПОПЕРЕДНІХ рядків вікна;
  // лишаються рядки, чий префікс ще менший за бюджет (перший завжди).
  // Рядки понад бюджет у Node не потрапляють.
  //
  // ADR-0105 §3: нижня межа журналу (`fl`) читається в тому ж запиті, без
  // окремого round-trip. `fl LEFT JOIN sized` дає щонайменше один рядок і
  // для порожньої сторінки, тож межу видно завжди. Прострочений курсор
  // (`$2 < floor_id`) не читає журнал узагалі (умова в `page`).
  // `finyk_prefs` повертається і автору (виняток із origin-фільтра): його оп у
  // журналі несе повний ЗЛИТИЙ знімок рядка, і клієнт мусить побачити, що сервер
  // прийняв чи відсіяв за LWW (P1); поверх знімка він кладе власні ще не
  // відправлені дельти. Стереже `syncV2Pull.finykPrefsOrigin.test.ts`.
  // eslint-disable-next-line no-restricted-syntax -- інтерполюється лише константа `SYNC_OP_LOG_FLOOR_SQL` з нашого коду; усі значення - $-параметри.
  const result = await pool.query<PullRow>(
    `WITH fl AS (
       SELECT ${SYNC_OP_LOG_FLOOR_SQL}::bigint AS floor_id,
              pg_snapshot_xmin(pg_current_snapshot())::text AS snapshot_xmin
     ), page AS (
       SELECT id, table_name, op, row, client_ts, server_ts, origin_device_id,
              octet_length(row::text) AS row_bytes
         FROM sync_op_log
        WHERE user_id = $1
          AND id > $2
          AND $2 >= (SELECT floor_id FROM fl)
          AND status = 'applied'
          AND (origin_device_id IS DISTINCT FROM $3 OR table_name = 'finyk_prefs')
          AND (tx_id IS NULL OR tx_id < pg_snapshot_xmin(pg_current_snapshot()))
        ORDER BY id ASC
        LIMIT $4
     ), sized AS (
       SELECT page.*,
              COALESCE(SUM(row_bytes) OVER (
                ORDER BY id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
              ), 0) AS bytes_before,
              LEAD(id) OVER (ORDER BY id) AS next_id
         FROM page
     )
     SELECT fl.floor_id, fl.snapshot_xmin, s.id, s.table_name, s.op, s.row, s.client_ts,
            s.server_ts, s.origin_device_id, s.row_bytes, s.next_id
       FROM fl
       LEFT JOIN sized s ON s.bytes_before < $5
      ORDER BY s.id ASC`,
    [userId, since, originDeviceId, limit, budget],
  );
  const floorId = Number(result.rows[0]?.floor_id ?? 0) || 0;
  // Рядок `fl` без опа (порожня сторінка) - лише носій межі.
  const rows = result.rows.filter((r) => r.id != null);
  // Обрізано бюджетом, коли за останнім збереженим рядком у вікні сторінки
  // ще був кандидат. `LEAD` дивиться на один рядок уперед і не змушує
  // Postgres буферизувати всю сторінку разом із payload-ами, як
  // `COUNT(*) OVER ()` (рев'ю #1646).
  const lastRow = rows[rows.length - 1];
  return {
    rows,
    truncatedByBudget: lastRow != null && lastRow.next_id != null,
    floorId,
    snapshotXmin: result.rows[0]?.snapshot_xmin ?? null,
  };
}

/**
 * Чи притримав вотермарк видимості рядки за `since` (аудит sync #11).
 * Довга транзакція кластера (міграція деплою) ховає всі новіші оп-и, і без
 * цього прапора новий пристрій отримав би порожню останню сторінку й
 * позначив початковий pull завершеним. `xmin` - зі снапшота запиту сторінки,
 * тож перевірка ловить рівно ті рядки, які сторінка відкинула. Діапазон
 * короткий: викликається лише на останній сторінці.
 */
async function hasHeldBackRows(
  userId: string,
  since: number,
  originDeviceId: string | null,
  snapshotXmin: string,
): Promise<boolean> {
  const result = await pool.query<{ held_back: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM sync_op_log
        WHERE user_id = $1
          AND id > $2
          AND status = 'applied'
          AND (origin_device_id IS DISTINCT FROM $3 OR table_name = 'finyk_prefs')
          AND tx_id >= $4::xid8
     ) AS held_back`,
    [userId, since, originDeviceId, snapshotXmin],
  );
  return result.rows[0]?.held_back === true;
}

export async function syncV2Pull(req: Request, res: Response): Promise<void> {
  const start = process.hrtime.bigint();
  const user = (req as WithSessionUser).user!;

  let since: number;
  let limit: number;
  try {
    ({ since, limit } = parseQuery(SyncV2PullSchema, req));
  } catch (err) {
    recordSyncV2("v2_pull", "invalid", {
      ms: elapsedMs(start),
      userId: user.id,
    });
    throw err;
  }
  const originDeviceId = readOriginDeviceId(req);

  try {
    const { rows, truncatedByBudget, floorId, snapshotXmin } =
      await selectPullPage(user.id, since, originDeviceId, limit);
    if (isCursorExpired(since, floorId)) {
      recordSyncV2("v2_pull", "invalid", {
        ms: elapsedMs(start),
        userId: user.id,
        extra: { since, floor_id: floorId, reason: "sync_cursor_expired" },
      });
      throw new SyncCursorExpiredError(floorId);
    }

    const opsOut = rows.map((r) => ({
      id: Number(r.id),
      table: r.table_name,
      op: r.op,
      row: decryptOpRowForPull(r.table_name, r.row),
      client_ts: r.client_ts.toISOString(),
      server_ts: r.server_ts.toISOString(),
      origin_device_id: r.origin_device_id,
    }));

    // Не лише `length === limit`: обрізана бюджетом сторінка коротша за limit,
    // але за курсором ще є оп-и.
    const nextCursor =
      opsOut.length === limit || truncatedByBudget
        ? opsOut[opsOut.length - 1]!.id
        : null;
    const heldBack =
      nextCursor === null &&
      snapshotXmin !== null &&
      (await hasHeldBackRows(user.id, since, originDeviceId, snapshotXmin));

    const pageBytes = rows.reduce(
      (acc, r) => acc + (Number(r.row_bytes) || 0),
      0,
    );
    try {
      syncPullPageBytes.observe(pageBytes);
      if (truncatedByBudget) syncPullTruncatedTotal.inc();
    } catch {
      /* metrics must never break a request */
    }

    try {
      syncOpLogPullQueueDepth.observe(opsOut.length);
      if (rows.length > 0) {
        const newest = rows[rows.length - 1]!.server_ts;
        const lagMs = Date.now() - newest.getTime();
        if (lagMs >= 0 && Number.isFinite(lagMs)) {
          syncOpLogPullLagMs.observe(lagMs);
        }
      }
    } catch {
      /* metrics must never break a request */
    }

    recordSyncV2("v2_pull", opsOut.length === 0 ? "empty" : "ok", {
      ms: elapsedMs(start),
      bytes: pageBytes,
      userId: user.id,
      extra: { since, limit, returned: opsOut.length },
    });

    res.json({
      ops: opsOut,
      next_cursor: nextCursor,
      ...(heldBack ? { held_back: true } : {}),
    });
  } catch (err) {
    // 410 уже записано як `invalid` вище; не дублюємо його як `error`.
    if (err instanceof SyncCursorExpiredError) throw err;
    recordSyncV2("v2_pull", "error", {
      ms: elapsedMs(start),
      userId: user.id,
    });
    throw err;
  }
}
