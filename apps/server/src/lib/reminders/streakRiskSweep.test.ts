import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";

import { dateKeyMinusDays } from "@sergeant/routine-domain";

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
  /** `{user_id, habit_id, date_key, state}`. */
  completions?: Record<string, unknown>[];
  skips?: Record<string, unknown>[];
}

interface Fake {
  pool: Pool;
  log: Set<string>;
  budget: string[];
  /** Скільки разів кожен вид запиту дійшов до БД. */
  calls: Record<string, number>;
  /** Нижні межі, з якими питали відмітки. */
  completionBounds: string[];
}

function fakePool(world: World, preTaken: string[] = []): Fake {
  const log = new Set<string>(preTaken);
  const budget: string[] = preTaken.filter((k) => k.includes("push-budget"));
  const calls: Record<string, number> = {};
  const completionBounds: string[] = [];
  const bump = (k: string) => (calls[k] = (calls[k] ?? 0) + 1);
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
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
    if (sql.includes("FROM push_reminder_log")) {
      bump("precheck");
      const [users, keys] = params as [string[], string[]];
      const hit = users.filter((u, i) => log.has(`${u}|${keys[i]}`));
      return { rows: hit.map((user_id) => ({ user_id })), rowCount: 0 };
    }
    if (sql.includes("FROM routine_habits")) {
      bump("habits");
      return { rows: world.habits ?? [], rowCount: 0 };
    }
    if (sql.includes("FROM routine_completion_events")) {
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
      bump("skips");
      return { rows: world.skips ?? [], rowCount: 0 };
    }
    throw new Error(`unexpected query: ${sql.slice(0, 60)}`);
  });
  return {
    pool: { query } as unknown as Pool,
    log,
    budget,
    calls,
    completionBounds,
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
      url: "/routine/today",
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

  it("власне нагадування звички цієї хвилини виключає її зі зведення", async () => {
    const f = fakePool({
      ...AT_RISK,
      habits: [habitRow({ reminder_times: ["20:00"] })],
    });
    await runStreakRiskPushSweep(f.pool, NOW, null, { enabled: true });
    expect(sendToUserQuietly).not.toHaveBeenCalled();
  });

  it("власне нагадування, що спрацювало 20 хв тому, теж виключає", async () => {
    const f = fakePool({
      ...AT_RISK,
      habits: [habitRow({ reminder_times: ["19:45"] })],
    });
    await runStreakRiskPushSweep(
      f.pool,
      new Date("2026-11-29T18:05:00Z"),
      NOW,
      { enabled: true },
    );
    expect(sendToUserQuietly).not.toHaveBeenCalled();
  });

  it("інша звичка лишається у зведенні, коли одну виключено", async () => {
    const f = fakePool({
      candidates: [candidate()],
      habits: [
        habitRow({ reminder_times: ["20:00"] }),
        habitRow({ id: "h2", name: "Читання" }),
      ],
      completions: [...done("u1", "h1", 2, 6), ...done("u1", "h2", 2, 8)],
    });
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
