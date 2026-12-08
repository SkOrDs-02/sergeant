import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";

import {
  cancelChatReminder,
  createChatReminder,
  listChatReminders,
  serializeChatReminder,
  type ChatReminderRow,
} from "./chatReminders.js";

const NOW = new Date("2026-12-04T10:00:00Z");
const ID = "11111111-1111-4111-8111-111111111111";

function row(over: Partial<ChatReminderRow> = {}): ChatReminderRow {
  return {
    id: ID,
    user_id: "u1",
    body: "сплатити оренду",
    due_at: new Date("2026-12-05T16:00:00Z"),
    status: "pending",
    created_at: NOW,
    sent_at: null,
    ...over,
  };
}

function poolWith(
  handler: (sql: string, params?: unknown[]) => { rows: unknown[] },
) {
  const query = vi.fn(async (sql: string, p?: unknown[]) => handler(sql, p));
  return { query, pool: { query } as unknown as Pool };
}

describe("serializeChatReminder", () => {
  it("віддає id рядком і дати ISO-рядками", () => {
    expect(serializeChatReminder(row())).toEqual({
      id: ID,
      body: "сплатити оренду",
      due_at: "2026-12-05T16:00:00.000Z",
      status: "pending",
      created_at: "2026-12-04T10:00:00.000Z",
      sent_at: null,
    });
  });
});

describe("createChatReminder", () => {
  const ok = (sql: string) =>
    sql.includes("INSERT") ? { rows: [row()] } : { rows: [{ ok: false }] };

  it("створює і повертає push_ready з наявності підписки", async () => {
    const pool = poolWith(ok);
    const res = await createChatReminder(pool.pool, {
      userId: "u1",
      body: "x",
      dueAt: new Date("2026-12-05T16:00:00Z"),
      now: NOW,
    });
    expect(res.reminder.id).toBe(ID);
    expect(res.pushReady).toBe(false);
  });

  it("відхиляє час у минулому (поза допуском) і далі ніж за рік", async () => {
    const pool = poolWith(ok);
    await expect(
      createChatReminder(pool.pool, {
        userId: "u1",
        body: "x",
        dueAt: new Date(NOW.getTime() - 5 * 60_000),
        now: NOW,
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      createChatReminder(pool.pool, {
        userId: "u1",
        body: "x",
        dueAt: new Date(NOW.getTime() + 400 * 86_400_000),
        now: NOW,
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(pool.query).not.toHaveBeenCalled();
  });

  it("допускає хвилину в минулому", async () => {
    const pool = poolWith(ok);
    await expect(
      createChatReminder(pool.pool, {
        userId: "u1",
        body: "x",
        dueAt: new Date(NOW.getTime() - 30_000),
        now: NOW,
      }),
    ).resolves.toBeDefined();
  });

  it("на ліміті активних віддає 409 REMINDER_LIMIT", async () => {
    const pool = poolWith(() => ({ rows: [] }));
    await expect(
      createChatReminder(pool.pool, {
        userId: "u1",
        body: "x",
        dueAt: new Date("2026-12-05T16:00:00Z"),
        now: NOW,
      }),
    ).rejects.toMatchObject({ status: 409, code: "REMINDER_LIMIT" });
  });
});

describe("listChatReminders", () => {
  it("фільтрує за власником і статусом", async () => {
    const pool = poolWith(() => ({ rows: [row()] }));
    const out = await listChatReminders(pool.pool, "u1", "pending");
    expect(out).toHaveLength(1);
    expect(pool.query.mock.calls[0]?.[1]).toEqual(["u1", "pending"]);
  });
});

describe("cancelChatReminder", () => {
  it("pending -> cancelled", async () => {
    const pool = poolWith((sql) =>
      sql.startsWith("UPDATE")
        ? { rows: [row({ status: "cancelled" })] }
        : { rows: [] },
    );
    expect((await cancelChatReminder(pool.pool, "u1", ID)).status).toBe(
      "cancelled",
    );
  });

  it("повторне скасування ідемпотентне", async () => {
    const pool = poolWith((sql) =>
      sql.startsWith("UPDATE")
        ? { rows: [] }
        : { rows: [row({ status: "cancelled" })] },
    );
    expect((await cancelChatReminder(pool.pool, "u1", ID)).status).toBe(
      "cancelled",
    );
  });

  it("надіслане - 409, чуже чи невідоме - 404", async () => {
    const sent = poolWith((sql) =>
      sql.startsWith("UPDATE")
        ? { rows: [] }
        : { rows: [row({ status: "sent" })] },
    );
    await expect(cancelChatReminder(sent.pool, "u1", ID)).rejects.toMatchObject(
      {
        status: 409,
        code: "REMINDER_ALREADY_SENT",
      },
    );
    const none = poolWith(() => ({ rows: [] }));
    await expect(cancelChatReminder(none.pool, "u1", ID)).rejects.toMatchObject(
      {
        status: 404,
      },
    );
    await expect(
      cancelChatReminder(none.pool, "u1", "not-a-uuid"),
    ).rejects.toMatchObject({ status: 404 });
  });
});
