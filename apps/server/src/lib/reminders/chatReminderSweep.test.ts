import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";

const sendToUserQuietly = vi.hoisted(() => vi.fn());
vi.mock("../../push/send.js", () => ({ sendToUserQuietly }));

const {
  runChatReminderSweep,
  CHAT_REMINDER_TITLE,
  CHAT_REMINDER_LATE_TITLE,
  LATE_AFTER_MS,
  RETENTION_BATCH,
  RETENTION_MAX_BATCHES,
  RETENTION_MINUTE,
  RETENTION_MS,
  purgeOldHistory,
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

  it("поза годинною хвилиною історію не чистить", async () => {
    const { pool, query } = fakePool({ due: [], claim: {} });
    const res = await runChatReminderSweep(pool, NOW);
    expect(res.purged).toBe(0);
    expect(query.mock.calls.some((c) => String(c[0]).includes("DELETE"))).toBe(
      false,
    );
  });
});

describe("purgeOldHistory", () => {
  function deletePool(counts: number[]) {
    let i = 0;
    const query = vi.fn(async () => ({ rows: [], rowCount: counts[i++] ?? 0 }));
    return { pool: { query } as unknown as Pool, query };
  }

  it("видаляє лише sent/cancelled старші за 90 діб, пачкою з лімітом", async () => {
    const { pool, query } = deletePool([3]);
    expect(await purgeOldHistory(pool, NOW)).toBe(3);
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain("status IN ('sent', 'cancelled')");
    expect(sql).toContain("COALESCE(sent_at, created_at) < $1");
    expect(sql).not.toContain("'pending'");
    expect(params).toEqual([
      new Date(NOW.getTime() - RETENTION_MS),
      RETENTION_BATCH,
    ]);
  });

  it("повні пачки повторює, але не більше стелі пачок", async () => {
    const full = Array(RETENTION_MAX_BATCHES + 3).fill(RETENTION_BATCH);
    const { pool, query } = deletePool(full);
    expect(await purgeOldHistory(pool, NOW)).toBe(
      RETENTION_BATCH * RETENTION_MAX_BATCHES,
    );
    expect(query).toHaveBeenCalledTimes(RETENTION_MAX_BATCHES);
  });

  it("збій видалення не кидає", async () => {
    const query = vi.fn(async () => {
      throw new Error("db down");
    });
    await expect(
      purgeOldHistory({ query } as unknown as Pool, NOW),
    ).resolves.toBe(0);
  });

  it("прохід у годинну хвилину чистить історію", async () => {
    const at = new Date(NOW);
    at.setUTCMinutes(RETENTION_MINUTE);
    const { pool, query } = fakePool({ due: [], claim: {} });
    await runChatReminderSweep(pool, at);
    expect(
      query.mock.calls.some((c) => String(c[0]).includes("DELETE FROM")),
    ).toBe(true);
  });
});
