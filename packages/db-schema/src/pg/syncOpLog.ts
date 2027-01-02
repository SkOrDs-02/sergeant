// Status: Active.
import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  customType,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import { SYNC_OP_LOG_OPS, SYNC_OP_LOG_STATUSES } from "../shared/index.js";
import { user } from "./auth.js";

/** Postgres `xid8` (64-бітний номер транзакції); драйвер `pg` віддає рядком. */
const xid8 = customType<{ data: string; driverData: string }>({
  dataType: () => "xid8",
});

/**
 * Postgres schema for `sync_op_log` table.
 * Mirrors migration 027_sync_op_log.sql.
 *
 * Stage 2 / PR #021 із `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md` — per-row
 * операційний лог для v2 sync. Append-only. Кожен `applied` рядок
 * є authoritative-операцією; `duplicate` — sentinel-replay (cached
 * відповідь на повтор того самого `idempotency_key`); `rejected` —
 * apply-шлях відхилив op (LWW-конфлікт, FK-violation, не-whitelisted
 * table тощо). Партиціювання + архівація заплановано окремо як PR #050.
 */
export const syncOpLog = pgTable(
  "sync_op_log",
  {
    /** BIGSERIAL у БД; serializer-и завжди coerce-ять у `number` (rule #1). */
    id: bigserial({ mode: "number" }).primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** ULID/UUID-shaped, ≤64 chars (enforced на API-шарі). */
    idempotencyKey: text("idempotency_key").notNull(),
    /** Whitelisted на API-шарі: routine_entries, routine_streaks (initial). */
    tableName: text("table_name").notNull(),
    op: text({ enum: SYNC_OP_LOG_OPS }).notNull(),
    /** Повний row payload (PK + поля). Розмір обмежено на API-шарі (≤256 KB). */
    row: jsonb().notNull(),
    /** Client-supplied — використовується для per-row LWW vs `updated_at`. */
    clientTs: timestamp("client_ts", { withTimezone: true }).notNull(),
    /** Server ingest time — стабільний для cursor-замовлення. */
    serverTs: timestamp("server_ts", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** X-Origin-Device-Id; pull виключає ops з того самого пристрою. */
    originDeviceId: text("origin_device_id"),
    status: text({ enum: SYNC_OP_LOG_STATUSES }).notNull(),
    /** Машинно-читабельна причина для duplicate/rejected (≤120 char). */
    rejectReason: text("reject_reason"),
    /**
     * Транзакція, що вставила оп (міграція 147). Pull читає лише рядки,
     * старші за найстарішу активну транзакцію, щоб курсор по BIGSERIAL
     * `id` не перескакував оп-и довгої транзакції. NULL = рядок до 147.
     */
    txId: xid8("tx_id").default(sql`pg_current_xact_id()`),
  },
  (table) => [
    uniqueIndex("sync_op_log_user_idem_key").on(
      table.userId,
      table.idempotencyKey,
    ),
    index("sync_op_log_user_id_idx").on(table.userId, table.id),
    index("sync_op_log_user_table_server_ts_idx").on(
      table.userId,
      table.tableName,
      table.serverTs,
    ),
  ],
);

/**
 * Postgres schema for `sync_op_log_floor` (міграція 166, ADR-0105 §3.1).
 *
 * Нижня межа журналу per-user: максимальний `id` `sync_op_log`, видалений
 * retention-ом для цього користувача. Pull із `since < floor_id` віддає
 * `410 sync_cursor_expired`. Рядка немає = межа 0 (retention нічого не
 * видаляв).
 */
export const syncOpLogFloor = pgTable("sync_op_log_floor", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  /** BIGINT у БД; серіалізатори приводять до `number` (rule #1). */
  floorId: bigint("floor_id", { mode: "number" }).notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
