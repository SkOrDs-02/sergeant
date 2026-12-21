// Status: Active. Опційне читання журналу SSE між процесами API.
import pool from "../../db.js";
import { syncDurationMs, syncOperationsTotal } from "../../obs/metrics.js";
import { selectPullPage } from "./syncV2Pull.js";

export interface StreamRow {
  id: string | number;
  table_name: string;
  op: "insert" | "update" | "delete";
  row: unknown;
  client_ts: Date;
  server_ts: Date;
  origin_device_id: string | null;
}

interface Reader {
  userId: string;
  device: string | null;
  since: number;
  send: (row: StreamRow) => void;
  expired: () => void;
}

interface Hit extends StreamRow {
  slot: number;
  oversized: boolean;
  expired: boolean;
}

// Звичайна сторінка обмежена 250 × 4 КіБ JSON. Більші рядки читаємо
// по одному через штатний pull. Номер слота адресує лише знімок групи.
const BATCH = 250;
const POLL_MS = 1000;
const DRAIN_MS = 100;
const readers = new Set<Reader>();
let timer: NodeJS.Timeout | undefined;
let running = false;

function count(outcome: string, amount = 1): void {
  syncOperationsTotal.inc(
    { op: "v2_stream_log", module: "v2", outcome },
    amount,
  );
}

async function readGroup(group: Reader[]): Promise<boolean> {
  const { rows } = await pool.query<Hit>(
    `SELECT s.slot::int AS slot, s.cursor_id < COALESCE(f.floor_id,0) AS expired, op.id, op.table_name, op.op, op.client_ts,
       op.server_ts, op.origin_device_id, op.bytes > 4096 AS oversized,
       CASE WHEN op.bytes <= 4096 THEN op.row END AS row
     FROM unnest($1::text[], $2::bigint[], $3::text[])
       WITH ORDINALITY AS s(uid, cursor_id, device, slot)
     LEFT JOIN sync_op_log_floor f ON f.user_id = s.uid
     LEFT JOIN LATERAL (
       SELECT id, table_name, op, client_ts, server_ts, origin_device_id,
              row, octet_length(row::text) AS bytes
       FROM sync_op_log
       WHERE s.cursor_id >= COALESCE(f.floor_id,0) AND user_id = s.uid AND id > s.cursor_id AND status = 'applied'
         AND (s.device IS NULL OR origin_device_id IS DISTINCT FROM s.device OR table_name = 'finyk_prefs')
         AND (tx_id IS NULL OR tx_id < pg_snapshot_xmin(pg_current_snapshot()))
       ORDER BY id LIMIT 1
     ) op ON true
     WHERE op.id IS NOT NULL OR s.cursor_id < COALESCE(f.floor_id,0)`,
    [
      group.map((r) => r.userId),
      group.map((r) => r.since),
      group.map((r) => r.device),
    ],
  );
  let delivered = 0;
  if (rows.length === 0) count("empty");
  for (const hit of rows) {
    const reader = group[hit.slot - 1];
    if (!reader || !readers.has(reader)) continue;
    try {
      if (hit.expired) {
        count("expired");
        reader.expired();
        continue;
      }
      let row: StreamRow = hit;
      if (hit.oversized) {
        const page = await selectPullPage(
          reader.userId,
          reader.since,
          reader.device,
          1,
        );
        const first = page.rows[0];
        if (!first || !readers.has(reader)) continue;
        row = first;
      }
      reader.send(row);
      reader.since = Number(row.id);
      delivered++;
    } catch {
      // Один зіпсований запис не повинен зупинити решту одержувачів.
      count("error");
    }
  }
  if (delivered) count("ok", delivered);
  return delivered > 0;
}

function schedule(delay: number): void {
  if (running || timer || !readers.size) return;
  timer = setTimeout(() => void tick(), delay);
  timer.unref();
}

async function tick(): Promise<void> {
  timer = undefined;
  running = true;
  let busy = false;
  const start = performance.now();
  try {
    const snapshot = [...readers];
    for (let i = 0; i < snapshot.length; i += BATCH) {
      const group = snapshot.slice(i, i + BATCH).filter((r) => readers.has(r));
      if (!group.length) continue;
      try {
        if (await readGroup(group)) busy = true;
      } catch {
        count("error");
      }
    }
  } finally {
    running = false;
    schedule(busy ? DRAIN_MS : POLL_MS);
    syncDurationMs.observe(
      { op: "v2_stream_log", module: "v2" },
      performance.now() - start,
    );
  }
}

export function followStreamLog(input: Reader): () => void {
  const reader = { ...input };
  readers.add(reader);
  schedule(POLL_MS);
  return () => {
    readers.delete(reader);
    if (!readers.size && timer) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
}
