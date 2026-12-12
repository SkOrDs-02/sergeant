import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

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
    userId: text("user_id").notNull(),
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
  ],
);
