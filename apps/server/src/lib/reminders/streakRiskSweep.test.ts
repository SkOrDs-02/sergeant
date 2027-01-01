import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";

import { dateKeyMinusDays, reminderNotifyKey } from "@sergeant/routine-domain";

const sendToUserQuietly = vi.hoisted(() => vi.fn());
vi.mock("../../push/send.js", () => ({ sendToUserQuietly }));

const warn = vi.hoisted(() => vi.fn());
vi.mock("../../obs/logger.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../obs/logger.js")>();
  return {
    ...actual,
    logger: { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn },
  };
});

const { runStreakRiskPushSweep } = await import("./streakRiskSweep.js");
const { routineStreakRiskPushTotal } = await import("../../obs/metrics.js");

/** 2026-11-29 (неділя) 20:00 за Києвом (зима, UTC+2) = 18:00 UTC. */
const NOW = new Date("2026-11-29T18:00:00Z");
const DAY = "2026-11-29";
const KEY = `routine_notify_streak_risk_${DAY}`;

interface World {
  /** Рядки `routine_prefs` + `user_preferences` (кандидати). */
  candidates?: Record<string, unknown>[];
  habits?: Record<string, unknown>[];
  /** Звички з нагадуваннями для «берегти слот звичкам» (за замовч. нема). */
  reminderHabits?: Record<string, unknown>[];
  /** `{user_id, habit_id, date_key, state}`. */
  completions?: Record<string, unknown>[];
  skips?: Record<string, unknown>[];
  /** `{user_id, data}` місячних планів Фізрука. */
  fizruk?: Record<string, unknown>[];
  /** `{user_id, prefs_json}` налаштувань Харчування. */
  nutrition?: Record<string, unknown>[];
  /** Кандидати нуджа Сержанта (рядки запиту `selectNudgeCandidates`). */
  nudges?: Record<string, unknown>[];
}

interface Fake {
  pool: Pool;
  log: Set<string>;
  budget: string[];
  /** Скільки разів кожен вид запиту дійшов до БД. */
  calls: Record<string, number>;
  /** Нижні межі, з якими питали відмітки. */
  completionBounds: string[];
  /** Тексти запитів у порядку виклику. */
  sqls: string[];
}

function fakePool(world: World, preTaken: string[] = []): Fake {
  const log = new Set<string>(preTaken);
  const budget: string[] = preTaken.filter((k) => k.includes("push-budget"));
  const calls: Record<string, number> = {};
  const completionBounds: string[] = [];
  const sqls: string[] = [];
  const bump = (k: string) => (calls[k] = (calls[k] ?? 0) + 1);
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    sqls.push(sql);
    if (sql.includes("FROM fizruk_monthly_plan")) {
      bump("fizruk");
      return { rows: world.fizruk ?? [], rowCount: 0 };
    }
    if (sql.includes("FROM nutrition_prefs")) {
      bump("nutrition");
      return { rows: world.nutrition ?? [], rowCount: 0 };
    }
    if (sql.includes("INSERT INTO push_reminder_log")) {
      const [userId, dedupKey] = params as string[];
      const key = `${userId}|${dedupKey}`;
      if (log.has(key)) return { rows: [], rowCount: 0 };
      log.add(key);
      if (sql.includes("'budget'")) budget.push(key);
      bump(sql.includes("'budget'") ? "slot" : "claim");
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("FROM routine_prefs")) {
      bump("candidates");
      return { rows: world.candidates ?? [], rowCount: 0 };
    }
    if (sql.includes("DELETE FROM push_reminder_log")) {
      const [userId, dedupKey] = params as string[];
      bump("release");
      const had = log.delete(`${userId}|${dedupKey}`);
      return { rows: [], rowCount: had ? 1 : 0 };
    }
    if (sql.includes("FROM push_reminder_log")) {
      bump("precheck");
      const [users, keys] = params as [string[], string[]];
      const rows = users
        .map((user_id, i) => ({ user_id, dedup_key: keys[i]! }))
        .filter((r) => log.has(`${r.user_id}|${r.dedup_key}`));
      return { rows, rowCount: 0 };
    }
    if (sql.includes("reminder_times <>")) {
      bump("reminderHabits");
      return { rows: world.reminderHabits ?? [], rowCount: 0 };
    }
    if (sql.includes("FROM routine_habits")) {
      bump("habits");
      return { rows: world.habits ?? [], rowCount: 0 };
    }
    if (sql.includes("FROM routine_completion_events")) {
      // Відмітки доби для «берегти слот звичкам»: окремі від історії серій.
      if (sql.includes("date_key = $2")) {
        bump("todayDone");
        const [, day] = params as [string[], string];
        return {
          rows: (world.completions ?? []).filter(
            (r) =>
              r["date_key"] === day &&
              (params as [string[]])[0]!.includes(r["user_id"] as string),
          ),
          rowCount: 0,
        };
      }
      if (sql.includes("date_key <= $4")) {
        bump("week");
        const [users, ids, from, to] = params as [
          string[],
          string[],
          string,
          string,
        ];
        return {
          rows: (world.completions ?? []).filter(
            (r) =>
              users.includes(r["user_id"] as string) &&
              ids.includes(r["habit_id"] as string) &&
              (r["date_key"] as string) >= from &&
              (r["date_key"] as string) <= to,
          ),
          rowCount: 0,
        };
      }
      bump("completions");
      const from = (params as unknown[])[2] as string;
      completionBounds.push(from);
      return {
        rows: (world.completions ?? []).filter(
          (r) => (r["date_key"] as string) >= from,
        ),
        rowCount: 0,
      };
    }
    if (sql.includes("FROM routine_habit_skips")) {
      if (sql.includes("skip_key = ANY")) {
        bump("todaySkips");
        const [, keys] = params as [string[], string[]];
        return {
          rows: (world.skips ?? []).filter((r) =>
            keys.includes(r["skip_key"] as string),
          ),
          rowCount: 0,
        };
      }
      bump("skips");
      return { rows: world.skips ?? [], rowCount: 0 };
    }
    throw new Error(`unexpected query: ${sql.slice(0, 60)}`);
  });
  // Нудж читається через `runWithBypassContext`: транзакція на окремому клієнті.
  const client = {
    query: vi.fn(async (sql: string) => {
      if (sql.includes("sergeant_nudge_cache")) {
        bump("nudges");
        return { rows: world.nudges ?? [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    }),
    release: vi.fn(),
  };
  return {
    pool: {
      query,
      connect: vi.fn(async () => client),
    } as unknown as Pool,
    log,
    budget,
    calls,
    completionBounds,
    sqls,
  };
}

function candidate(
  over: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    user_id: "u1",
    reminders_enabled: "true",
    risk_enabled: null,
    privacy: null,
    has_target: true,
    push_daily_cap: 2,
    time_zone: null,
    quiet_hours_enabled: null,
    quiet_hours_start_min: null,
    quiet_hours_end_min: null,
    ...over,
  };
}

function habitRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    user_id: "u1",
    id: "h1",
    name: "Зарядка",
    emoji: null,
    archived: false,
    paused: false,
    pause_intervals: null,
    recurrence: "daily",
    start_date: "2026-01-01",
    end_date: null,
    time_of_day: null,
    reminder_times: [],
    weekdays: null,
    privacy: null,
    ...over,
  };
}

/** Відмітки `habitId` за `from..to` днів тому (включно). */
function done(
  userId: string,
  habitId: string,
  from: number,
  to: number,
  today = DAY,
): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (let i = from; i <= to; i++) {
    out.push({
      user_id: userId,
      habit_id: habitId,
      date_key: dateKeyMinusDays(today, i),
      state: "done",
    });
  }
  return out;
}

/** Серія 5 днів, учора пропуск: заморозки немає, сьогодні обірве. */
const AT_RISK: World = {
  candidates: [candidate()],
  habits: [habitRow()],
  completions: done("u1", "h1", 2, 6),
};

async function metric(outcome: string): Promise<number> {
  const { values } = await routineStreakRiskPushTotal.get();
  return values.find((v) => v.labels["outcome"] === outcome)?.value ?? 0;
}

beforeEach(() => {
  sendToUserQuietly.mockClear();
  warn.mockClear();
});

describe("runStreakRiskPushSweep", () => {
  it("шле один push із текстом, ключем і лінком як у вкладки", async () => {
    const f = fakePool(AT_RISK);
    const before = await metric("sent");
    const res = await runStreakRiskPushSweep(f.pool, NOW, null, {
      enabled: true,
    });

    expect(res).toMatchObject({ inWindow: 1, evaluated: 1, sent: 1 });
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    const [userId, payload, ctx] = sendToUserQuietly.mock.calls[0]!;
    expect(userId).toBe("u1");
    expect(payload).toEqual({
      title: "Серія під загрозою",
      body: "Зарядка: 5 днів поспіль. Познач сьогодні, щоб не обірвати.",
      tag: KEY,
      url: "/routine?routineDay=" + DAY + "&habit=h1",
      data: { module: "routine" },
    });
    expect(ctx).toEqual({ module: "routine" });
    // Ключ дня і слот стелі застовплено ДО відправки.
    expect(f.log.has(`u1|${KEY}`)).toBe(true);
    expect(f.budget).toHaveLength(1);
    expect(await metric("sent")).toBe(before + 1);
  });

  it("повторний прохід тієї ж хвилини і довибір у вікні не дають дубля", async () => {
    const f = fakePool(AT_RISK);
    await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
    await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
    await runStreakRiskPushSweep(
      f.pool,
      new Date("2026-11-29T18:09:00Z"),
      NOW,
      { enabled: true },
    );
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    // Історію читали один раз: далі працює дешевий пошук ключів.
    expect(f.calls["habits"]).toBe(1);
    expect(f.calls["completions"]).toBe(1);
    expect(f.calls["precheck"]).toBe(3);
  });

  it("рестарт: прохід без lastSweepAt о 20:07 наздоганяє вікно", async () => {
    const f = fakePool(AT_RISK);
    await runStreakRiskPushSweep(
      f.pool,
      new Date("2026-11-29T18:07:00Z"),
      null,
      { enabled: true },
    );
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
  });

  it.each(["2026-11-29T17:59:00Z", "2026-11-29T18:16:00Z"])(
    "поза вікном 20:00-20:15 (%s) нічого не читає й не шле",
    async (iso) => {
      const f = fakePool(AT_RISK);
      const res = await runStreakRiskPushSweep(f.pool, new Date(iso), null, {
        enabled: true,
      });
      expect(res.inWindow).toBe(0);
      expect(sendToUserQuietly).not.toHaveBeenCalled();
      expect(f.calls["habits"]).toBeUndefined();
    },
  );

  it("доба й година пристрою: Мехіко 20:00 за 02:00 UTC, день ще 29-е", async () => {
    const mexico = new Date("2026-11-30T02:00:00Z");
    const world: World = {
      candidates: [
        candidate({ time_zone: "America/Mexico_City" }),
        // Той самий момент у Києві вже 04:00 наступної доби: не вікно.
        candidate({ user_id: "u2" }),
      ],
      habits: [habitRow(), habitRow({ user_id: "u2" })],
      completions: [
        ...done("u1", "h1", 2, 6, DAY),
        ...done("u2", "h1", 2, 6, "2026-11-30"),
      ],
    };
    const f = fakePool(world);
    await runStreakRiskPushSweep(f.pool, mexico, null, { enabled: true });
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    expect(sendToUserQuietly.mock.calls[0]![0]).toBe("u1");
    expect(sendToUserQuietly.mock.calls[0]![1].tag).toBe(KEY);
  });

  it("нікого під загрозою: ключ дня займаємо, історію вдруге не читаємо", async () => {
    const f = fakePool({
      ...AT_RISK,
      // Сьогодні вже відмічено.
      completions: [...done("u1", "h1", 0, 6)],
    });
    const before = await metric("nobody");
    await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
    await runStreakRiskPushSweep(
      f.pool,
      new Date("2026-11-29T18:05:00Z"),
      NOW,
      { enabled: true },
    );
    expect(sendToUserQuietly).not.toHaveBeenCalled();
    expect(f.log.has(`u1|${KEY}`)).toBe(true);
    expect(f.budget).toHaveLength(0);
    expect(f.calls["habits"]).toBe(1);
    expect(await metric("nobody")).toBe(before + 1);
  });

  const own = (hm: string, id = "h1") => `u1|routine_notify_${id}_${hm}_${DAY}`;

  it("надіслане власне нагадування цієї хвилини виключає звичку зі зведення", async () => {
    const f = fakePool(
      { ...AT_RISK, habits: [habitRow({ reminder_times: ["20:00"] })] },
      [own("20:00")],
    );
    await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
    expect(sendToUserQuietly).not.toHaveBeenCalled();
    // Чекати нема чого (виключення діє до 20:30): ключ дня займано.
    expect(f.log.has(`u1|${KEY}`)).toBe(true);
  });

  it("власне нагадування, надіслане 20 хв тому, теж виключає", async () => {
    const f = fakePool(
      { ...AT_RISK, habits: [habitRow({ reminder_times: ["19:45"] })] },
      [own("19:45")],
    );
    await runStreakRiskPushSweep(
      f.pool,
      new Date("2026-11-29T18:05:00Z"),
      NOW,
      { enabled: true },
    );
    expect(sendToUserQuietly).not.toHaveBeenCalled();
  });

  it("нагадування о 19:50 не пройшло (стеля): звичка лишається у зведенні", async () => {
    // Ключа нагадування в журналі немає: проход його не застовпив.
    const f = fakePool({
      ...AT_RISK,
      habits: [habitRow({ reminder_times: ["19:50"] })],
    });
    await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
  });

  it("усі виключені, але виключення скінчиться у вікні: ключ дня не займано, потім шле", async () => {
    const f = fakePool(
      { ...AT_RISK, habits: [habitRow({ reminder_times: ["19:40"] })] },
      [own("19:40")],
    );
    const before = await metric("own_reminder_wait");
    await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
    expect(sendToUserQuietly).not.toHaveBeenCalled();
    expect(f.log.has(`u1|${KEY}`)).toBe(false);
    expect(await metric("own_reminder_wait")).toBe(before + 1);
    // 20:11: 19:40 уже 31 хв тому, виключення знято.
    await runStreakRiskPushSweep(
      f.pool,
      new Date("2026-11-29T18:11:00Z"),
      NOW,
      { enabled: true },
    );
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
  });

  it("інша звичка лишається у зведенні, коли одну виключено", async () => {
    const f = fakePool(
      {
        candidates: [candidate()],
        habits: [
          habitRow({ reminder_times: ["20:00"] }),
          habitRow({ id: "h2", name: "Читання" }),
        ],
        completions: [...done("u1", "h1", 2, 6), ...done("u1", "h2", 2, 8)],
      },
      [own("20:00")],
    );
    await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
    expect(sendToUserQuietly.mock.calls[0]![1].body).toBe(
      "Читання: 7 днів поспіль. Познач сьогодні, щоб не обірвати.",
    );
  });

  it("кілька звичок: одне зведення з найдовшою серією", async () => {
    const f = fakePool({
      candidates: [candidate()],
      habits: [habitRow(), habitRow({ id: "h2", name: "Читання" })],
      completions: [...done("u1", "h1", 2, 6), ...done("u1", "h2", 2, 8)],
    });
    await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    expect(sendToUserQuietly.mock.calls[0]![1].body).toBe(
      "2 звички із серіями, найдовша 7 днів. Познач сьогодні, щоб не обірвати.",
    );
  });

  it("приватний режим: назви звички в тексті немає", async () => {
    const f = fakePool({
      ...AT_RISK,
      candidates: [candidate({ privacy: "minimal" })],
    });
    await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
    const { body, title } = sendToUserQuietly.mock.calls[0]![1];
    expect(title).toBe("Серія під загрозою");
    expect(body).toBe(
      "Серія звички: 5 днів поспіль. Познач сьогодні, щоб не обірвати.",
    );
    expect(body).not.toContain("Зарядка");
  });

  describe("стеля push_daily_cap", () => {
    it("лишилось одне місце: зведення бере його", async () => {
      const f = fakePool(AT_RISK, [`u1|push-budget-${DAY}-1`]);
      await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
      expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
      expect(f.budget).toContain(`u1|push-budget-${DAY}-2`);
    });

    it("нагадування звички цієї хвилини забрало останнє місце: зведення нема", async () => {
      // `runReminderSweep` іде раніше й уже застовпив єдиний слот стелі.
      const f = fakePool(
        { ...AT_RISK, candidates: [candidate({ push_daily_cap: 1 })] },
        [`u1|push-budget-${DAY}-1`],
      );
      const before = await metric("cap_exhausted");
      await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
      await runStreakRiskPushSweep(
        f.pool,
        new Date("2026-11-29T18:03:00Z"),
        NOW,
        { enabled: true },
      );
      expect(sendToUserQuietly).not.toHaveBeenCalled();
      // Ключ дня зайнято: ні повторної оцінки, ні запізнілого push.
      expect(f.log.has(`u1|${KEY}`)).toBe(true);
      expect(f.calls["habits"]).toBe(1);
      expect(await metric("cap_exhausted")).toBe(before + 1);
    });

    it("стеля 0 (push вимкнено): зведення нема", async () => {
      const f = fakePool({
        ...AT_RISK,
        candidates: [candidate({ push_daily_cap: 0 })],
      });
      await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
      expect(sendToUserQuietly).not.toHaveBeenCalled();
    });
  });

  describe("тихі години", () => {
    it("20:00 у тихих годинах людини: не шлемо, ключ не займаємо", async () => {
      const f = fakePool({
        ...AT_RISK,
        // 19:00-21:00.
        candidates: [
          candidate({
            quiet_hours_enabled: true,
            quiet_hours_start_min: 19 * 60,
            quiet_hours_end_min: 21 * 60,
          }),
        ],
      });
      const before = await metric("quiet_hours");
      await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
      expect(sendToUserQuietly).not.toHaveBeenCalled();
      expect(f.log.size).toBe(0);
      expect(f.calls["habits"]).toBeUndefined();
      expect(await metric("quiet_hours")).toBe(before + 1);
    });

    it("тихі години вимкнені: шлемо", async () => {
      const f = fakePool({
        ...AT_RISK,
        candidates: [
          candidate({
            quiet_hours_enabled: false,
            quiet_hours_start_min: 19 * 60,
            quiet_hours_end_min: 21 * 60,
          }),
        ],
      });
      await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
      expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    });

    it("типові тихі години 22:00-08:00 вечір не глушать", async () => {
      const f = fakePool(AT_RISK);
      await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
      expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    });
  });

  it("без підписки й пристрою не шле й історії не читає", async () => {
    const f = fakePool({
      ...AT_RISK,
      candidates: [candidate({ has_target: false })],
    });
    const before = await metric("no_target");
    await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
    expect(sendToUserQuietly).not.toHaveBeenCalled();
    expect(f.calls["habits"]).toBeUndefined();
    expect(f.log.size).toBe(0);
    expect(await metric("no_target")).toBe(before + 1);
  });

  it("тумблер зведення вимкнено: людина не кандидат", async () => {
    const f = fakePool({
      ...AT_RISK,
      candidates: [candidate({ risk_enabled: "false" })],
    });
    const res = await runStreakRiskPushSweep(f.pool, NOW, null, {
      enabled: true,
    });
    expect(res.inWindow).toBe(0);
    expect(sendToUserQuietly).not.toHaveBeenCalled();
  });

  it("kill-switch ROUTINE_STREAK_RISK_PUSH_ENABLED=false: нічого не читає", async () => {
    const f = fakePool(AT_RISK);
    await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: false });
    expect(f.pool.query).not.toHaveBeenCalled();
  });

  it("пакетні запити: два користувачі, один запит на вид даних", async () => {
    const f = fakePool({
      candidates: [candidate(), candidate({ user_id: "u2" })],
      habits: [habitRow(), habitRow({ user_id: "u2" })],
      completions: [...done("u1", "h1", 2, 6), ...done("u2", "h1", 2, 6)],
    });
    await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
    expect(sendToUserQuietly).toHaveBeenCalledTimes(2);
    expect(f.calls).toMatchObject({
      candidates: 1,
      precheck: 1,
      habits: 1,
      completions: 1,
      skips: 1,
    });
  });

  it("збій однієї людини не валить решту", async () => {
    const f = fakePool({
      candidates: [candidate(), candidate({ user_id: "u2" })],
      habits: [habitRow(), habitRow({ user_id: "u2" })],
      completions: [...done("u1", "h1", 2, 6), ...done("u2", "h1", 2, 6)],
    });
    const original = f.pool.query as unknown as ReturnType<typeof vi.fn>;
    const impl = original.getMockImplementation()! as (
      sql: string,
      params?: unknown[],
    ) => Promise<unknown>;
    original.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (
        sql.includes("INSERT INTO push_reminder_log") &&
        !sql.includes("'budget'") &&
        (params as string[])[0] === "u1"
      ) {
        throw new Error("db down");
      }
      return impl(sql, params);
    });
    await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    expect(sendToUserQuietly.mock.calls[0]![0]).toBe("u2");
    expect(warn).toHaveBeenCalled();
    // У лог не потрапляє жодна назва звички.
    expect(JSON.stringify(warn.mock.calls)).not.toContain("Зарядка");
  });

  describe("збій між claim ключа й відправкою", () => {
    it("claimBudgetSlot кинув на першій спробі: доба не втрачена, наступна хвилина шле один push", async () => {
      const f = fakePool(AT_RISK);
      const q = f.pool.query as unknown as ReturnType<typeof vi.fn>;
      const impl = q.getMockImplementation()! as (
        sql: string,
        params?: unknown[],
      ) => Promise<unknown>;
      let failed = false;
      q.mockImplementation(async (sql: string, params?: unknown[]) => {
        if (
          !failed &&
          sql.includes("INSERT INTO push_reminder_log") &&
          sql.includes("'budget'")
        ) {
          failed = true;
          throw new Error("db blip");
        }
        return impl(sql, params);
      });
      const before = await metric("error");
      await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
      expect(sendToUserQuietly).not.toHaveBeenCalled();
      // Ключ дня знято, інакше наступна хвилина відсіяла б людину дедупом.
      expect(f.log.has(`u1|${KEY}`)).toBe(false);
      expect(f.calls["release"]).toBe(1);
      expect(await metric("error")).toBe(before + 1);

      const next = new Date("2026-11-29T18:01:00Z");
      await runStreakRiskPushSweep(f.pool, next, NOW, { enabled: true });
      await runStreakRiskPushSweep(
        f.pool,
        new Date("2026-11-29T18:02:00Z"),
        next,
        { enabled: true },
      );
      expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
      expect(f.budget).toHaveLength(1);
    });

    it("збій відправки не рахується як sent", async () => {
      const f = fakePool(AT_RISK);
      sendToUserQuietly.mockRejectedValueOnce(new Error("push down"));
      const sentBefore = await metric("sent");
      const res = await runStreakRiskPushSweep(f.pool, NOW, null, {
        enabled: true,
      });
      expect(res.sent).toBe(0);
      expect(await metric("sent")).toBe(sentBefore);
    });
  });

  describe("тихі години й довибір", () => {
    const quietUntil = (endMin: number) =>
      fakePool({
        ...AT_RISK,
        candidates: [
          candidate({
            quiet_hours_enabled: true,
            quiet_hours_start_min: 19 * 60,
            quiet_hours_end_min: endMin,
          }),
        ],
      });
    const at = (m: number) =>
      new Date(`2026-11-29T18:${String(m).padStart(2, "0")}:00Z`);

    it("тихі години до 20:05: о 20:00-20:04 нічого, о 20:05 один push", async () => {
      const f = quietUntil(20 * 60 + 5);
      let last: Date | null = null;
      for (let m = 0; m <= 4; m++) {
        await runStreakRiskPushSweep(f.pool, at(m), last, { enabled: true });
        last = at(m);
      }
      expect(sendToUserQuietly).not.toHaveBeenCalled();
      expect(f.log.size).toBe(0);
      expect(f.calls["habits"]).toBeUndefined();
      await runStreakRiskPushSweep(f.pool, at(5), last, { enabled: true });
      await runStreakRiskPushSweep(f.pool, at(6), at(5), { enabled: true });
      expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    });

    it("тихі години до 20:30: цього дня push нема, ключ вільний, історію не читаємо жодної хвилини", async () => {
      const f = quietUntil(20 * 60 + 30);
      let last: Date | null = null;
      for (let m = 0; m <= 15; m++) {
        await runStreakRiskPushSweep(f.pool, at(m), last, { enabled: true });
        last = at(m);
      }
      expect(sendToUserQuietly).not.toHaveBeenCalled();
      expect(f.log.size).toBe(0);
      for (const k of ["habits", "completions", "skips", "precheck"]) {
        expect(f.calls[k]).toBeUndefined();
      }
    });
  });

  describe("пачки й бюджет часу", () => {
    const many = (n: number): World => {
      const ids = Array.from({ length: n }, (_, i) => `u${i + 1}`);
      return {
        candidates: ids.map((user_id) => candidate({ user_id })),
        habits: ids.map((user_id) => habitRow({ user_id })),
        completions: ids.flatMap((u) => done(u, "h1", 2, 6)),
      };
    };

    it("кандидати йдуть пачками: кожен запит історії бачить не більше batchSize людей", async () => {
      const f = fakePool(many(5));
      const res = await runStreakRiskPushSweep(f.pool, NOW, null, {
        enabled: true,
        batchSize: 2,
      });
      expect(res.sent).toBe(5);
      expect(sendToUserQuietly).toHaveBeenCalledTimes(5);
      expect(f.calls["habits"]).toBe(3);
      expect(f.calls["skips"]).toBe(3);
      const q = f.pool.query as unknown as ReturnType<typeof vi.fn>;
      for (const [sql, params] of q.mock.calls as [string, unknown[]][]) {
        if (sql.includes("FROM routine_habits t")) {
          expect((params[0] as string[]).length).toBeLessThanOrEqual(2);
        }
      }
    });

    it("бюджет часу вичерпано: решта без ключа дня й добирається наступною хвилиною", async () => {
      const f = fakePool(many(5));
      let calls = 0;
      // Перший виклик це початок тіка, далі «минуло 100 с».
      const nowMs = () => (calls++ === 0 ? 0 : 100_000);
      const before = await metric("time_budget");
      const res = await runStreakRiskPushSweep(f.pool, NOW, null, {
        enabled: true,
        batchSize: 2,
        budgetMs: 1000,
        nowMs,
      });
      expect(res.sent).toBe(2);
      expect(await metric("time_budget")).toBe(before + 3);
      expect(f.log.has(`u3|${KEY}`)).toBe(false);
      expect(JSON.stringify(warn.mock.calls)).not.toContain("Зарядка");

      const next = new Date("2026-11-29T18:01:00Z");
      const res2 = await runStreakRiskPushSweep(f.pool, next, NOW, {
        enabled: true,
        batchSize: 2,
      });
      expect(res2.sent).toBe(3);
      expect(sendToUserQuietly).toHaveBeenCalledTimes(5);
    });
  });

  describe("слот звичкам (рішення власника 2026-11-29)", () => {
    const TAKEN_ONE = [`u1|push-budget-${DAY}-1`];

    /** Звичка з нагадуваннями, яка в історії серій не бере участі. */
    function reminder(
      id: string,
      times: string[],
      over: Record<string, unknown> = {},
    ): Record<string, unknown> {
      return habitRow({ id, reminder_times: times, ...over });
    }

    async function run(world: World, taken: string[]) {
      const f = fakePool({ ...AT_RISK, ...world }, taken);
      const before = await metric("reserved_for_habits");
      await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
      const reserved = (await metric("reserved_for_habits")) - before;
      return { f, reserved };
    }

    it("стеля 2, зайнято 1, о 21:00 є нагадування: зведення не йде, ключ зайнято", async () => {
      const { f, reserved } = await run(
        { reminderHabits: [reminder("h2", ["21:00"])] },
        TAKEN_ONE,
      );
      expect(sendToUserQuietly).not.toHaveBeenCalled();
      expect(reserved).toBe(1);
      expect(f.log.has(`u1|${KEY}`)).toBe(true);
      // Слот не взято: його заб'є саме нагадування звички о 21:00.
      expect(f.calls["slot"]).toBeUndefined();
      expect(f.budget).toEqual(TAKEN_ONE);
    });

    it("стеля 2, зайнято 0, одне нагадування о 21:00: слот лишається, зведення йде", async () => {
      const { reserved } = await run(
        { reminderHabits: [reminder("h2", ["21:00"])] },
        [],
      );
      expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
      expect(reserved).toBe(0);
    });

    it("нагадування о 21:00 для звички, уже відміченої сьогодні: зведення йде", async () => {
      const { reserved } = await run(
        {
          reminderHabits: [reminder("h2", ["21:00"])],
          completions: [
            ...done("u1", "h1", 2, 6),
            { user_id: "u1", habit_id: "h2", date_key: DAY, state: "done" },
          ],
        },
        TAKEN_ONE,
      );
      expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
      expect(reserved).toBe(0);
    });

    it("два нагадування на одну хвилину рахуються одним push", async () => {
      const { reserved } = await run(
        {
          reminderHabits: [
            reminder("h2", ["21:00"]),
            reminder("h3", ["21:00"]),
          ],
        },
        [],
      );
      expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
      expect(reserved).toBe(0);
    });

    it("два нагадування на різні хвилини дають два push: слота зведенню не лишається", async () => {
      const { reserved } = await run(
        {
          reminderHabits: [
            reminder("h2", ["21:00"]),
            reminder("h3", ["21:30"]),
          ],
        },
        [],
      );
      expect(sendToUserQuietly).not.toHaveBeenCalled();
      expect(reserved).toBe(1);
    });

    it("нагадування о 22:30 у тихих годинах з 22:00 РАХУЄТЬСЯ (прохід його не глушить)", async () => {
      const { reserved } = await run(
        { reminderHabits: [reminder("h2", ["22:30"])] },
        TAKEN_ONE,
      );
      expect(sendToUserQuietly).not.toHaveBeenCalled();
      expect(reserved).toBe(1);
    });

    it("нагадування о 19:00 (уже минуло) не рахується", async () => {
      const { reserved } = await run(
        { reminderHabits: [reminder("h2", ["19:00"])] },
        TAKEN_ONE,
      );
      expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
      expect(reserved).toBe(0);
    });

    describe("гнучка звичка", () => {
      const flexible = reminder("h2", ["21:00"], { recurrence: "flexible" });
      // Тиждень пн 23.11 - нд 29.11; сьогодні (нд) у добраний тиждень не входить.
      const week = (n: number) =>
        [24, 25, 26].slice(0, n).map((d) => ({
          user_id: "u1",
          habit_id: "h2",
          date_key: `2026-11-${d}`,
          state: "done",
        }));

      it("тижнева ціль добрана: нагадування не рахується, зведення йде", async () => {
        const { reserved } = await run(
          {
            reminderHabits: [flexible],
            completions: [...done("u1", "h1", 2, 6), ...week(3)],
          },
          TAKEN_ONE,
        );
        expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
        expect(reserved).toBe(0);
      });

      it("ціль не добрана (контроль): нагадування рахується, слот береже звичка", async () => {
        const { reserved } = await run(
          {
            reminderHabits: [flexible],
            completions: [...done("u1", "h1", 2, 6), ...week(2)],
          },
          TAKEN_ONE,
        );
        expect(sendToUserQuietly).not.toHaveBeenCalled();
        expect(reserved).toBe(1);
      });
    });

    it("«не зміг» сьогодні: нагадування не рахується", async () => {
      const { reserved } = await run(
        {
          reminderHabits: [reminder("h2", ["21:00"])],
          skips: [
            {
              user_id: "u1",
              skip_key: `h2__${DAY}`,
              reason: "sick",
              at: "2026-11-29T10:00:00.000Z",
            },
          ],
        },
        TAKEN_ONE,
      );
      expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
      expect(reserved).toBe(0);
    });

    it("стеля вичерпана: як раніше, cap_exhausted, а не reserved_for_habits", async () => {
      const { f, reserved } = await run(
        { reminderHabits: [reminder("h2", ["21:00"])] },
        [`u1|push-budget-${DAY}-1`, `u1|push-budget-${DAY}-2`],
      );
      expect(sendToUserQuietly).not.toHaveBeenCalled();
      expect(reserved).toBe(0);
      expect(f.log.has(`u1|${KEY}`)).toBe(true);
    });

    it("людина без нагадувань звичок: жодних запитів відміток і слотів понад один", async () => {
      const { f } = await run({}, []);
      expect(f.calls["reminderHabits"]).toBe(1);
      expect(f.calls["todayDone"]).toBeUndefined();
      expect(f.calls["precheck"]).toBe(1);
      expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    });

    it("N+1 немає: кількість запитів на пачку не залежить від числа людей", async () => {
      const users = ["u1", "u2", "u3", "u4", "u5"];
      const world: World = {
        candidates: users.map((user_id) => candidate({ user_id })),
        habits: users.map((user_id) => habitRow({ user_id })),
        completions: users.flatMap((u) => done(u, "h1", 2, 6)),
        reminderHabits: users.map((user_id) =>
          reminder(`r_${user_id}`, ["21:00"], { user_id }),
        ),
      };
      const many = fakePool(
        world,
        users.map((u) => `${u}|push-budget-${DAY}-1`),
      );
      await runStreakRiskPushSweep(many.pool, NOW, null, { enabled: true });
      const one = fakePool(
        {
          ...world,
          candidates: [candidate()],
          habits: [habitRow()],
          reminderHabits: [reminder("r_u1", ["21:00"])],
        },
        TAKEN_ONE,
      );
      await runStreakRiskPushSweep(one.pool, NOW, null, { enabled: true });
      for (const kind of [
        "reminderHabits",
        "todayDone",
        "todaySkips",
        "precheck",
        "week",
      ]) {
        expect(many.calls[kind]).toBe(one.calls[kind]);
      }
      expect(many.calls["reminderHabits"]).toBe(1);
      expect(many.calls["todayDone"]).toBe(1);
      expect(sendToUserQuietly).not.toHaveBeenCalled();
    });
  });

  describe("слот: усі модулі й згорнуті слоти (дефекти D1-D3, D5)", () => {
    const TAKEN_ONE = [`u1|push-budget-${DAY}-1`];
    const reminder = (id: string, times: string[]) =>
      habitRow({ id, reminder_times: times });
    const fizrukPlan = (hour: number, workout = true) => ({
      user_id: "u1",
      data: {
        reminderEnabled: true,
        reminderHour: hour,
        reminderMinute: 0,
        days: workout ? { [DAY]: { templateId: "t1" } } : {},
      },
    });

    async function run(world: World, taken: string[]) {
      const f = fakePool({ ...AT_RISK, ...world }, taken);
      const before = await metric("reserved_for_habits");
      await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
      const reserved = (await metric("reserved_for_habits")) - before;
      return { f, reserved };
    }

    it("D1: слот [19:30, 21:30]@20:30 покриває й 19:30: зведення не йде", async () => {
      // Стеля 2, зранку слот 1 узяв 08:00. 21:30 відмічено, 19:30 ні: у слоті
      // 20:30 піде нагадування 19:30, і слот 2 потрібен йому.
      const { f, reserved } = await run(
        {
          reminderHabits: [
            reminder("h2", ["08:00"]),
            reminder("h3", ["19:30"]),
            reminder("h4", ["21:30"]),
          ],
          completions: [
            ...done("u1", "h1", 2, 6),
            { user_id: "u1", habit_id: "h4", date_key: DAY, state: "done" },
          ],
        },
        TAKEN_ONE,
      );
      expect(sendToUserQuietly).not.toHaveBeenCalled();
      expect(reserved).toBe(1);
      expect(f.log.has(`u1|${KEY}`)).toBe(true);
      expect(f.budget).toEqual(TAKEN_ONE);
    });

    it("D1 контроль: нагадування 19:30 уже надіслано (ключ у журналі): зведення йде", async () => {
      const { reserved } = await run(
        {
          reminderHabits: [
            reminder("h2", ["08:00"]),
            reminder("h3", ["19:30"]),
            reminder("h4", ["21:30"]),
          ],
          completions: [
            ...done("u1", "h1", 2, 6),
            { user_id: "u1", habit_id: "h4", date_key: DAY, state: "done" },
          ],
        },
        [...TAKEN_ONE, `u1|${reminderNotifyKey("h3", "19:30", DAY)}`],
      );
      expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
      expect(reserved).toBe(0);
    });

    it("D2 (r92): стеля 1, звичка 19:37 + Харчування 21:00: слот береже зведенню не лишається", async () => {
      const world: World = {
        candidates: [candidate({ push_daily_cap: 1 })],
        reminderHabits: [reminder("h2", ["19:37"])],
        nutrition: [
          {
            user_id: "u1",
            prefs_json: { reminderEnabled: true, reminderHour: 21 },
          },
        ],
      };
      const { reserved } = await run(world, []);
      expect(sendToUserQuietly).not.toHaveBeenCalled();
      expect(reserved).toBe(1);
    });

    it("D2 контроль: те саме без Харчування: оцінка старої форми дала б 0, тут слот [19:37] у минулому", async () => {
      const { reserved } = await run(
        {
          candidates: [candidate({ push_daily_cap: 1 })],
          reminderHabits: [reminder("h2", ["19:37"])],
        },
        [],
      );
      expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
      expect(reserved).toBe(0);
    });

    it("людина без нагадувань звичок, але з тренуванням о 21:00: слот береже Фізрук", async () => {
      const { reserved } = await run({ fizruk: [fizrukPlan(21)] }, TAKEN_ONE);
      expect(sendToUserQuietly).not.toHaveBeenCalled();
      expect(reserved).toBe(1);
    });

    it("Фізрук без тренування сьогодні слота не береже", async () => {
      const { reserved } = await run(
        { fizruk: [fizrukPlan(21, false)] },
        TAKEN_ONE,
      );
      expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
      expect(reserved).toBe(0);
    });

    it("нудж Сержанта о 09:00 уже в минулому слота не береже", async () => {
      const { reserved } = await run(
        {
          nudges: [
            {
              user_id: "u1",
              last_seen_at: new Date("2026-11-25T10:00:00Z"),
              cached_body: null,
              cached_generated_at: null,
            },
          ],
        },
        TAKEN_ONE,
      );
      expect(reserved).toBe(0);
    });

    it("джерела інших модулів читаються раз на тік, а не на людину", async () => {
      const users = ["u1", "u2", "u3"];
      const f = fakePool(
        {
          candidates: users.map((user_id) => candidate({ user_id })),
          habits: users.map((user_id) => habitRow({ user_id })),
          completions: users.flatMap((u) => done(u, "h1", 2, 6)),
        },
        users.map((u) => `${u}|push-budget-${DAY}-1`),
      );
      await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
      expect(f.calls["fizruk"]).toBe(1);
      expect(f.calls["nutrition"]).toBe(1);
      expect(f.calls["nudges"]).toBe(1);
    });

    it("збій читання Фізрука не блокує решту джерел", async () => {
      const f = fakePool(
        {
          ...AT_RISK,
          reminderHabits: [reminder("h2", ["21:00"])],
        },
        TAKEN_ONE,
      );
      const original = f.pool.query as unknown as (
        sql: string,
        params?: unknown[],
      ) => Promise<unknown>;
      (f.pool as unknown as { query: unknown }).query = vi.fn(
        async (sql: string, params?: unknown[]) => {
          if (sql.includes("FROM fizruk_monthly_plan")) {
            throw new Error("injected");
          }
          return original(sql, params);
        },
      );
      await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
      // Звичка 21:00 лишається приводом: слот береже їй.
      expect(sendToUserQuietly).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: "routine_streak_risk_reserve_source_failed",
          source: "fizruk",
        }),
      );
    });

    it("D3: own_reminder_wait рахується раз у першу хвилину вікна, а не щохвилини", async () => {
      const f = fakePool(
        { ...AT_RISK, habits: [habitRow({ reminder_times: ["19:40"] })] },
        [`u1|${reminderNotifyKey("h1", "19:40", DAY)}`],
      );
      const before = await metric("own_reminder_wait");
      let prev: Date | null = null;
      for (let m = 0; m <= 8; m++) {
        const t = new Date(NOW.getTime() + m * 60_000);
        await runStreakRiskPushSweep(f.pool, t, prev, { enabled: true });
        prev = t;
      }
      // 19:40 лишається виключенням до 20:10: до того в усі хвилини вікна нікого немає.
      expect(sendToUserQuietly).not.toHaveBeenCalled();
      expect(await metric("own_reminder_wait")).toBe(before + 1);
    });

    it("D5: відбір звичок з нагадуванням не залежить від завжди істинного IS NOT NULL", async () => {
      const f = fakePool({ ...AT_RISK, reminderHabits: [] }, TAKEN_ONE);
      await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
      const sql = f.sqls.find((q) => q.includes("reminder_times <>"));
      expect(sql).toBeDefined();
      expect(sql).not.toContain("time_of_day IS NOT NULL");
      expect(sql).toContain("COALESCE(t.time_of_day, '') <> ''");
    });
  });

  describe("глибина історії", () => {
    it("серія довша за вікно: дочитуємо повну історію, число днів точне", async () => {
      // 300 днів поспіль до вчора, звичка стара: активність на обох краях.
      const f = fakePool({
        candidates: [candidate()],
        habits: [habitRow({ start_date: "2025-01-01" })],
        // Пропуск учора, інакше заморозка прощає: 2..299 виконано.
        completions: done("u1", "h1", 2, 299),
      });
      await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
      expect(f.completionBounds).toEqual([
        dateKeyMinusDays(DAY, 120),
        "0000-01-01",
      ]);
      // Число з повної історії, а не обрізане вікном ("120+").
      const body = sendToUserQuietly.mock.calls[0]![1].body as string;
      const n = Number(/: (\d+) днів/.exec(body)![1]);
      expect(n).toBeGreaterThan(120);
    });

    it("молода серія без активності на краю вікна: другого запиту нема", async () => {
      const f = fakePool(AT_RISK);
      await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
      expect(f.completionBounds).toHaveLength(1);
    });
  });
});
