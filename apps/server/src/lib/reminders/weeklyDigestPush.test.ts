import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";

const sendToUserQuietly = vi.hoisted(() => vi.fn());
vi.mock("../../push/send.js", () => ({ sendToUserQuietly }));
const readStoredDigest = vi.hoisted(() => vi.fn());
vi.mock("../../modules/digest/storedDigest.js", () => ({ readStoredDigest }));

const {
  runWeeklyDigestPush,
  previousWeekKey,
  isMondayKey,
  WEEKLY_DIGEST_READY_BODY,
  WEEKLY_DIGEST_INVITE_BODY,
} = await import("./weeklyDigestPush.js");

/** Понеділок 2026-11-30, 09:30 за Києвом (UTC+2) = 07:30 UTC. */
const MONDAY = new Date("2026-11-30T07:30:00Z");

function fakePool(opts: { logged?: boolean; slot?: boolean; claim?: boolean }) {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("FROM user_preferences")) {
      return {
        rows: [
          {
            user_id: "u1",
            time_zone: "Europe/Kyiv",
            quiet_hours_enabled: true,
            quiet_hours_start_min: 1320,
            quiet_hours_end_min: 480,
            push_daily_cap: 2,
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes("unnest")) {
      return { rows: opts.logged ? [{ user_id: "u1" }] : [], rowCount: 0 };
    }
    if (sql.includes("'budget'")) {
      return { rows: [], rowCount: opts.slot === false ? 0 : 1 };
    }
    if (sql.includes("'sergeant'")) {
      return { rows: [], rowCount: opts.claim === false ? 0 : 1 };
    }
    return { rows: [], rowCount: 1 };
  });
  return { pool: { query } as unknown as Pool, query };
}

describe("хелпери", () => {
  it("звітний тиждень - попередній понеділок", () => {
    expect(isMondayKey("2026-11-30")).toBe(true);
    expect(isMondayKey("2026-12-01")).toBe(false);
    expect(previousWeekKey("2026-11-30")).toBe("2026-11-23");
  });
});

describe("runWeeklyDigestPush", () => {
  beforeEach(() => {
    sendToUserQuietly.mockReset();
    readStoredDigest.mockReset();
  });

  it("вимкнений прапорець нічого не читає", async () => {
    const { pool, query } = fakePool({});
    await runWeeklyDigestPush(pool, MONDAY, null, { enabled: false });
    expect(query).not.toHaveBeenCalled();
  });

  it("є звіт: пуш «готовий» без цифр, deep-link на звіти", async () => {
    readStoredDigest.mockResolvedValue({ report: {}, generatedAt: "x" });
    const { pool } = fakePool({});
    const res = await runWeeklyDigestPush(pool, MONDAY, null, {
      enabled: true,
    });
    expect(res.sent).toBe(1);
    expect(readStoredDigest).toHaveBeenCalledWith("u1", "2026-11-23");
    expect(sendToUserQuietly.mock.calls[0]?.[1]).toMatchObject({
      body: WEEKLY_DIGEST_READY_BODY,
      url: "/?digestWeek=2026-11-23",
    });
  });

  it("звіту немає: запрошення відкрити застосунок", async () => {
    readStoredDigest.mockResolvedValue(null);
    const { pool } = fakePool({});
    await runWeeklyDigestPush(pool, MONDAY, null, { enabled: true });
    expect(sendToUserQuietly.mock.calls[0]?.[1]).toMatchObject({
      body: WEEKLY_DIGEST_INVITE_BODY,
      url: "/?digestWeek=2026-11-23",
    });
  });

  it("не шле не в понеділок, до планового часу, повторно і без слота", async () => {
    readStoredDigest.mockResolvedValue(null);
    const tuesday = new Date("2026-12-01T07:30:00Z");
    const early = new Date("2026-11-30T06:30:00Z"); // 08:30 Київ, тихі до 08:00 уже ок, але раніше 09:00
    for (const [now, world] of [
      [tuesday, {}],
      [early, {}],
      [MONDAY, { logged: true }],
      [MONDAY, { slot: false }],
      [MONDAY, { claim: false }],
    ] as const) {
      const { pool } = fakePool(world);
      const res = await runWeeklyDigestPush(pool, now, null, { enabled: true });
      expect(res.sent).toBe(0);
    }
    expect(sendToUserQuietly).not.toHaveBeenCalled();
  });
});
