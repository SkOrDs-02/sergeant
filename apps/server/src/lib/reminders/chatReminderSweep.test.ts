import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";

const sendToUserQuietly = vi.hoisted(() => vi.fn());
vi.mock("../../push/send.js", () => ({ sendToUserQuietly }));

const {
  runChatReminderSweep,
  CHAT_REMINDER_TITLE,
  CHAT_REMINDER_LATE_TITLE,
  LATE_AFTER_MS,
} = await import("./chatReminderSweep.js");

const NOW = new Date("2026-12-04T10:00:00Z");

function fakePool(opts: {
  due: { id: string; user_id: string }[];
  claim: Record<string, { body: string; due_at: Date } | null>;
  expired?: number;
}) {
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    if (sql.includes("status = 'cancelled'")) {
      return { rows: [], rowCount: opts.expired ?? 0 };
    }
    if (sql.includes("SELECT r.id")) return { rows: opts.due, rowCount: 0 };
    const claimed = opts.claim[String(params?.[0])];
    return { rows: claimed ? [claimed] : [], rowCount: claimed ? 1 : 0 };
  });
  return { pool: { query } as unknown as Pool, query };
}

describe("runChatReminderSweep", () => {
  beforeEach(() => sendToUserQuietly.mockReset());

  it("шле claimed нагадування з текстом людини і нейтральним заголовком", async () => {
    const { pool } = fakePool({
      due: [{ id: "a", user_id: "u1" }],
      claim: {
        a: {
          body: "сплатити оренду",
          due_at: new Date(NOW.getTime() - 60_000),
        },
      },
    });
    const res = await runChatReminderSweep(pool, NOW);
    expect(res).toMatchObject({ sent: 1, late: 0, deduped: 0 });
    const [userId, payload] = sendToUserQuietly.mock.calls[0] ?? [];
    expect(userId).toBe("u1");
    expect(payload).toMatchObject({
      title: CHAT_REMINDER_TITLE,
      body: "сплатити оренду",
    });
  });

  it("програний claim нічого не шле (дедуп)", async () => {
    const { pool } = fakePool({
      due: [{ id: "a", user_id: "u1" }],
      claim: { a: null },
    });
    const res = await runChatReminderSweep(pool, NOW);
    expect(res.deduped).toBe(1);
    expect(sendToUserQuietly).not.toHaveBeenCalled();
  });

  it("запізніле більше ніж на 6 год іде з позначкою «Пропущене»", async () => {
    const { pool } = fakePool({
      due: [{ id: "a", user_id: "u1" }],
      claim: {
        a: { body: "x", due_at: new Date(NOW.getTime() - LATE_AFTER_MS - 1) },
      },
    });
    const res = await runChatReminderSweep(pool, NOW);
    expect(res.late).toBe(1);
    expect(sendToUserQuietly.mock.calls[0]?.[1]).toMatchObject({
      title: CHAT_REMINDER_LATE_TITLE,
    });
  });

  it("давно прострочені закриває без пуша", async () => {
    const { pool } = fakePool({ due: [], claim: {}, expired: 3 });
    const res = await runChatReminderSweep(pool, NOW);
    expect(res.expired).toBe(3);
    expect(sendToUserQuietly).not.toHaveBeenCalled();
  });

  it("не залежить від тихих годин чи стелі: запитів до user_preferences немає", async () => {
    const { pool, query } = fakePool({
      due: [{ id: "a", user_id: "u1" }],
      claim: { a: { body: "x", due_at: NOW } },
    });
    await runChatReminderSweep(pool, NOW);
    const sqls = query.mock.calls.map((c) => String(c[0]));
    expect(sqls.some((s) => /user_preferences|push_reminder_log/.test(s))).toBe(
      false,
    );
  });
});
