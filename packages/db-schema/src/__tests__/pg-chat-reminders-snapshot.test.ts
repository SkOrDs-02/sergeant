// Status: Active.
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { user } from "../pg/auth.js";
import { chatReminders } from "../pg/chatReminders.js";

describe("Postgres: нагадування з чату (міграція 182)", () => {
  const config = getTableConfig(chatReminders);

  it("сканує за часом лише очікувані нагадування", () => {
    const pending = config.indexes.find(
      (entry) => entry.config.name === "chat_reminders_due_pending_idx",
    );
    expect(pending?.config.columns).toMatchObject([{ name: "due_at" }]);
    const where = pending?.config.where;
    expect(where && new PgDialect().sqlToQuery(where).sql).toMatch(
      /"status" = 'pending'$/,
    );
    expect(chatReminders.status.default).toBe("pending");
    expect(chatReminders.sentAt.notNull).toBe(false);
  });

  it("зберігає обмеження довжини й станів та видаляє нагадування разом з акаунтом", () => {
    const dialect = new PgDialect();
    const checks = Object.fromEntries(
      config.checks.map((constraint) => [
        constraint.name,
        dialect
          .sqlToQuery(constraint.value)
          .sql.replaceAll('"chat_reminders".', ""),
      ]),
    );
    expect(checks["chat_reminders_body_check"]).toBe(
      'char_length("body") BETWEEN 1 AND 280',
    );
    expect(checks["chat_reminders_status_check"]).toBe(
      "\"status\" IN ('pending', 'sent', 'cancelled')",
    );
    expect(config.foreignKeys).toHaveLength(1);
    const relation = config.foreignKeys[0]!;
    expect(relation.onDelete).toBe("cascade");
    expect(relation.reference().foreignTable).toBe(user);
    expect(relation.reference().columns).toEqual([chatReminders.userId]);
  });
});
