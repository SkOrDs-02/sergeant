/**
 * Крок «Серія під загрозою» на справжньому Postgres: те, що юніт-тест із
 * фейковим пулом не бачить (WHERE, `DISTINCT ON`, фільтр за користувачем,
 * `ON CONFLICT`): відсів кандидатів SQL-ом, дедуп, перегони двох «реплік»,
 * виключення за надісланим власним нагадуванням.
 *
 * Без Docker локально пропускається; у CI (`process.env.CI`) падає.
 */
import { randomUUID } from "node:crypto";

import { dateKeyMinusDays } from "@sergeant/routine-domain";
import type pg from "pg";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  bootIntegrationHarness,
  INTEGRATION_TIMEOUT_MS,
  seedIntegrationUser,
  shutdownIntegrationHarness,
  truncateIntegrationTables,
} from "../../test/createIntegrationApp.js";

const { sendToUserQuietly } = vi.hoisted(() => ({
  sendToUserQuietly: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../push/send.js", () => ({ sendToUserQuietly }));
vi.mock("../../obs/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  serializeError: vi.fn((err: unknown) => ({ message: String(err) })),
}));

import { runStreakRiskPushSweep } from "./streakRiskSweep.js";

let pool: pg.Pool;
let skipReason: string | null = null;

/** 2026-11-29 20:00 за Києвом (UTC+2). */
const NOW = new Date("2026-11-29T18:00:00.000Z");
const DAY = "2026-11-29";
const KEY = `routine_notify_streak_risk_${DAY}`;

beforeAll(async () => {
  try {
    const harness = await bootIntegrationHarness({ app: false });
    pool = harness.pool;
  } catch (err) {
    if (process.env["CI"]) throw err;
    skipReason = `Docker недоступний: ${String(err)}`;
  }
}, INTEGRATION_TIMEOUT_MS);

afterAll(async () => {
  await shutdownIntegrationHarness();
});

beforeEach(async (ctx) => {
  if (skipReason) {
    ctx.skip();
    return;
  }
  sendToUserQuietly.mockClear();
  await truncateIntegrationTables(pool);
});

interface SeedOpts {
  prefs?: Record<string, unknown>;
  archived?: boolean;
  deleted?: boolean;
  reminderTimes?: string[];
}

/** Людина з пристроєм, звичкою й серією 5 днів з пропуском учора. */
async function seed(userId: string, opts: SeedOpts = {}): Promise<string> {
  await seedIntegrationUser(pool, userId);
  await pool.query(
    `INSERT INTO push_devices (user_id, platform, token) VALUES ($1, 'ios', $2)`,
    [userId, `token-${userId}`],
  );
  await pool.query(
    `INSERT INTO routine_prefs (user_id, data) VALUES ($1, $2)`,
    [userId, JSON.stringify({ routineRemindersEnabled: true, ...opts.prefs })],
  );
  const habitId = randomUUID();
  await pool.query(
    `INSERT INTO routine_habits
       (id, user_id, name, archived, recurrence, start_date, reminder_times,
        deleted_at)
     VALUES ($1, $2, 'Зарядка', $3, 'daily', '2026-01-01', $4::jsonb,
             ${opts.deleted ? "now()" : "NULL"})`,
    [
      habitId,
      userId,
      opts.archived ?? false,
      JSON.stringify(opts.reminderTimes ?? []),
    ],
  );
  for (let i = 2; i <= 6; i++) {
    await pool.query(
      `INSERT INTO routine_completion_events
         (id, user_id, habit_id, date_key, state)
       VALUES ($1, $2, $3, $4, 'done')`,
      [randomUUID(), userId, habitId, dateKeyMinusDays(DAY, i)],
    );
  }
  return habitId;
}

async function pushedUsers(): Promise<string[]> {
  return sendToUserQuietly.mock.calls.map((c) => c[0] as string);
}

describe("runStreakRiskPushSweep (Postgres)", () => {
  it("шле лише тим, кого SQL лишив кандидатами", async () => {
    await seed("srk_ok");
    await seed("srk_reminders_off", {
      prefs: { routineRemindersEnabled: false },
    });
    await seed("srk_toggle_off", {
      prefs: { routineStreakAtRiskEnabled: false },
    });
    await seed("srk_archived", { archived: true });
    await seed("srk_deleted", { deleted: true });

    await runStreakRiskPushSweep(pool, NOW, null, { enabled: true });

    expect(await pushedUsers()).toEqual(["srk_ok"]);
  });

  it("дедуп: повторний прохід і довибір у вікні не дають другого push", async () => {
    await seed("srk_dedup");
    await runStreakRiskPushSweep(pool, NOW, null, { enabled: true });
    await runStreakRiskPushSweep(pool, NOW, null, { enabled: true });
    await runStreakRiskPushSweep(
      pool,
      new Date("2026-11-29T18:09:00.000Z"),
      NOW,
      { enabled: true },
    );
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    const { rows } = await pool.query(
      `SELECT 1 FROM push_reminder_log WHERE user_id = $1 AND dedup_key = $2`,
      ["srk_dedup", KEY],
    );
    expect(rows).toHaveLength(1);
  });

  it("дві репліки паралельно дають один push", async () => {
    await seed("srk_race");
    await Promise.all([
      runStreakRiskPushSweep(pool, NOW, null, { enabled: true }),
      runStreakRiskPushSweep(pool, NOW, null, { enabled: true }),
    ]);
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
  });

  it("серії іншої людини не потрапляють у зведення цієї", async () => {
    await seed("srk_a");
    // У `srk_b` відмітки є, але сьогодні вже зроблено: під загрозою нічого.
    const habitB = await seed("srk_b");
    await pool.query(
      `INSERT INTO routine_completion_events
         (id, user_id, habit_id, date_key, state)
       VALUES ($1, 'srk_b', $2, $3, 'done')`,
      [randomUUID(), habitB, DAY],
    );
    await runStreakRiskPushSweep(pool, NOW, null, { enabled: true });
    expect(await pushedUsers()).toEqual(["srk_a"]);
  });

  it("власне нагадування надіслано (є ключ у журналі): звичка виключена", async () => {
    const habitId = await seed("srk_own_sent", { reminderTimes: ["19:50"] });
    await pool.query(
      `INSERT INTO push_reminder_log (user_id, dedup_key, module, day_key)
       VALUES ('srk_own_sent', $1, 'routine', $2)`,
      [`routine_notify_${habitId}_19:50_${DAY}`, DAY],
    );
    await runStreakRiskPushSweep(pool, NOW, null, { enabled: true });
    expect(sendToUserQuietly).not.toHaveBeenCalled();
  });

  it("власне нагадування не пішло (ключа немає): звичка лишається", async () => {
    await seed("srk_own_missed", { reminderTimes: ["19:50"] });
    await runStreakRiskPushSweep(pool, NOW, null, { enabled: true });
    expect(await pushedUsers()).toEqual(["srk_own_missed"]);
  });

  describe("слот звичкам (рішення власника 2026-11-29)", () => {
    /** Друга звичка з нагадуванням о `time` (історії серій не має). */
    async function addReminderHabit(
      userId: string,
      time: string,
    ): Promise<string> {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO routine_habits
           (id, user_id, name, archived, recurrence, start_date, reminder_times)
         VALUES ($1, $2, 'Вода', false, 'daily', '2026-01-01', $3::jsonb)`,
        [id, userId, JSON.stringify([time])],
      );
      return id;
    }

    async function takeSlot(userId: string, k: number): Promise<void> {
      await pool.query(
        `INSERT INTO push_reminder_log (user_id, dedup_key, module, day_key)
         VALUES ($1, $2, 'budget', $3)`,
        [userId, `push-budget-${DAY}-${k}`, DAY],
      );
    }

    it("стеля 2, зайнято 1, нагадування о 21:00: зведення не йде, ключ зайнято, 21:00 отримує слот", async () => {
      await seed("srk_res");
      await addReminderHabit("srk_res", "21:00");
      await takeSlot("srk_res", 1);

      await runStreakRiskPushSweep(pool, NOW, null, { enabled: true });
      expect(sendToUserQuietly).not.toHaveBeenCalled();
      const key = await pool.query(
        `SELECT 1 FROM push_reminder_log WHERE user_id = $1 AND dedup_key = $2`,
        ["srk_res", KEY],
      );
      expect(key.rows).toHaveLength(1);

      // О 21:00 основний прохід бере слот, якого зведення не зайняло.
      const { runReminderSweep } = await import("./sweep.js");
      const at21 = new Date("2026-11-29T19:00:00.000Z");
      await runReminderSweep(pool, at21, new Date(at21.getTime() - 60_000));
      expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
      const slots = await pool.query(
        `SELECT dedup_key FROM push_reminder_log
          WHERE user_id = $1 AND module = 'budget' ORDER BY dedup_key`,
        ["srk_res"],
      );
      expect(slots.rows.map((r) => r.dedup_key)).toEqual([
        `push-budget-${DAY}-1`,
        `push-budget-${DAY}-2`,
      ]);
    });

    it("стеля 2, зайнято 0, нагадування о 21:00: слот лишається, зведення йде", async () => {
      await seed("srk_keep");
      await addReminderHabit("srk_keep", "21:00");
      await runStreakRiskPushSweep(pool, NOW, null, { enabled: true });
      expect(await pushedUsers()).toEqual(["srk_keep"]);
    });

    it("D1: слот [19:30, 21:30]@20:30 покриває й 19:30: зведення не йде, 19:30 отримує слот о 20:30", async () => {
      // Стеля 2: план [08:00] і [19:30, 21:30]@20:30. 21:30 відмічено, 19:30 ні.
      await seed("srk_d1");
      await addReminderHabit("srk_d1", "08:00");
      await addReminderHabit("srk_d1", "19:30");
      const late = await addReminderHabit("srk_d1", "21:30");
      await pool.query(
        `INSERT INTO routine_completion_events
           (id, user_id, habit_id, date_key, state)
         VALUES ($1, 'srk_d1', $2, $3, 'done')`,
        [randomUUID(), late, DAY],
      );
      const { runReminderSweep } = await import("./sweep.js");
      const minute = (h: number, m: number) =>
        new Date(Date.UTC(2026, 10, 29, h - 2, m));
      const tick = (at: Date) =>
        runReminderSweep(pool, at, new Date(at.getTime() - 60_000));

      await tick(minute(8, 0));
      expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
      await tick(minute(20, 0));
      await runStreakRiskPushSweep(pool, NOW, null, { enabled: true });
      // Зведення пропущено: слот 2 лишається нагадуванню 19:30.
      expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
      await tick(minute(20, 30));
      expect(sendToUserQuietly).toHaveBeenCalledTimes(2);
      const slots = await pool.query(
        `SELECT dedup_key FROM push_reminder_log
          WHERE user_id = 'srk_d1' AND module = 'budget' ORDER BY dedup_key`,
      );
      expect(slots.rows).toHaveLength(2);
    });

    it("нагадування звички, уже відміченої сьогодні, зведення не блокує", async () => {
      await seed("srk_donetoday");
      const habit2 = await addReminderHabit("srk_donetoday", "21:00");
      await pool.query(
        `INSERT INTO routine_completion_events
           (id, user_id, habit_id, date_key, state)
         VALUES ($1, 'srk_donetoday', $2, $3, 'done')`,
        [randomUUID(), habit2, DAY],
      );
      await takeSlot("srk_donetoday", 1);
      await runStreakRiskPushSweep(pool, NOW, null, { enabled: true });
      expect(await pushedUsers()).toEqual(["srk_donetoday"]);
    });
  });
});
