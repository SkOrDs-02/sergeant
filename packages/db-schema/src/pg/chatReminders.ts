// Status: Active.
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { user } from "./auth.js";

/**
 * Postgres schema for `chat_reminders` table.
 * Mirrors migration 182_chat_reminders.sql.
 *
 * Одноразові нагадування, створені з чату. `status`: pending | sent |
 * cancelled (CHECK у SQL). `body` ≤ 280 символів (CHECK у SQL). Колонок
 * bigint немає.
 */
export const chatReminders = pgTable(
  "chat_reminders",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    body: text().notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    status: text().notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (table) => [
    index("chat_reminders_due_pending_idx")
      .on(table.dueAt)
      .where(sql`${table.status} = 'pending'`),
    index("chat_reminders_user_status_idx").on(table.userId, table.status),
    check(
      "chat_reminders_body_check",
      sql`char_length(${table.body}) BETWEEN 1 AND 280`,
    ),
    check(
      "chat_reminders_status_check",
      sql`${table.status} IN ('pending', 'sent', 'cancelled')`,
    ),
  ],
);
