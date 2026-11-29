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
});
