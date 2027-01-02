/**
 * Push Фініка (Ф-4 (б)) на справжньому Postgres: дедуп порогів у
 * `push_reminder_log`, слот денної стелі, перегони двох процесів, тумблер,
 * тихі години з досиланням, разовий ліміт, «завтра спишеться» і ізоляція
 * між користувачами.
 *
 * Спека: docs/work/specs/finyk-limit-and-recurring-push.md § Верифікація.
 * Без Docker локально пропускається; у CI (`process.env.CI`) падає.
 */
import { randomUUID } from "node:crypto";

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
} from "../../../test/createIntegrationApp.js";

const { sendToUserQuietly } = vi.hoisted(() => ({
  sendToUserQuietly: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../../push/send.js", () => ({ sendToUserQuietly }));
vi.mock("../../../obs/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  serializeError: vi.fn((err: unknown) => ({ message: String(err) })),
}));

import { finykPushDbFromPool, type FinykPushDb } from "./db.js";
import { runFinykLimitPush } from "./limitPush.js";
import { runFinykPushSweep } from "./sweep.js";

let pool: pg.Pool;
let db: FinykPushDb;
let skipReason: string | null = null;

const USER_A = "finyk_push_user_a";
const USER_B = "finyk_push_user_b";
const ACCOUNT = "acct_uah";

// 2026-11-19 12:00 за Києвом (UTC+2): поза тихими годинами.
const NOON = new Date("2026-11-19T10:00:00.000Z");
// 2026-11-19 23:30 за Києвом: у дефолтних тихих годинах 22:00-08:00.
const NIGHT = new Date("2026-11-19T21:30:00.000Z");
// Кінець тихих годин наступного ранку, 08:00 за Києвом.
const QUIET_END = new Date("2026-11-20T06:00:00.000Z");
// 09:00 за Києвом 19 листопада: час «завтра спишеться».
const NINE = new Date("2026-11-19T07:00:00.000Z");

beforeAll(async () => {
  try {
    const harness = await bootIntegrationHarness({ app: false });
    pool = harness.pool;
    db = finykPushDbFromPool(pool);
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

async function seedUser(userId: string): Promise<void> {
  await seedIntegrationUser(pool, userId);
  await pool.query(
    `INSERT INTO push_devices (user_id, platform, token) VALUES ($1, 'ios', $2)`,
    [userId, `token-${userId}`],
  );
  await pool.query(
    `INSERT INTO mono_account (user_id, mono_account_id, currency_code)
     VALUES ($1, $2, 980)`,
    [userId, ACCOUNT],
  );
}

async function seedLimit(
  userId: string,
  limitUah: number,
  period: "month" | "week" | "one_time" = "month",
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO finyk_budgets (id, user_id, data_json) VALUES ($1, $2, $3::jsonb)`,
    [
      id,
      userId,
      JSON.stringify({
        type: "limit",
        categoryId: "food",
        categoryIds: ["food"],
        limit: limitUah,
        period,
        createdAt: "2026-11-01T00:00:00.000Z",
      }),
    ],
  );
  return id;
}

/** Витрата в Продуктах (MCC 5411), сума в гривнях. */
async function spend(userId: string, uah: number, at = NOON): Promise<string> {
  const txId = randomUUID();
  await pool.query(
    `INSERT INTO mono_transaction
       (user_id, mono_account_id, mono_tx_id, time, amount, operation_amount,
        currency_code, mcc, description, raw, source, category_slug)
     VALUES ($1, $2, $3, $4, $5, $5, 980, 5411, 'Сільпо', '{}'::jsonb,
             'webhook', 'food')`,
    [userId, ACCOUNT, txId, new Date(at.getTime() - 60_000), -uah * 100],
  );
  return txId;
}

async function logKeys(userId: string): Promise<string[]> {
  const { rows } = await pool.query<{ dedup_key: string }>(
    `SELECT dedup_key FROM push_reminder_log WHERE user_id = $1 ORDER BY dedup_key`,
    [userId],
  );
  return rows.map((r) => r.dedup_key);
}

describe("push ліміту Фініка", () => {
  it("80 % шлеться один раз за період і займає слот стелі", async () => {
    await seedUser(USER_A);
    const budgetId = await seedLimit(USER_A, 1000);
    await spend(USER_A, 850);

    expect(await runFinykLimitPush(db, USER_A, NOON, "mono_webhook")).toBe(
      "sent",
    );
    expect(await runFinykLimitPush(db, USER_A, NOON, "mono_webhook")).toBe(
      "nothing",
    );

    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    const [, payload] = sendToUserQuietly.mock.calls[0]!;
    expect(payload.title).toBe("Ліміт «Продукти» майже вичерпано");
    expect(payload.url).toBe(`/finyk/budgets?limit=${budgetId}&period=2026-11`);
    expect(await logKeys(USER_A)).toEqual([
      `finyk_limit_${budgetId}_2026-11_80`,
      "push-budget-2026-11-19-1",
    ]);
  });

  it("«Приховувати суми»: push без сум, відсоток лишається", async () => {
    await seedUser(USER_A);
    await seedLimit(USER_A, 1000);
    await spend(USER_A, 850);
    await pool.query(
      `INSERT INTO finyk_prefs (user_id, show_balance) VALUES ($1, FALSE)`,
      [USER_A],
    );

    await runFinykLimitPush(db, USER_A, NOON, "mono_webhook");
    const [, payload] = sendToUserQuietly.mock.calls[0]!;
    expect(payload.body).toBe("85% використано");
  });

  // Рішення 2026-12-16: вебхук не чекає на НБУ, тож нова операція валютної
  // картки ще без `amount_uah`. У ліміт вона йде одразу за останнім курсом
  // із кешу `nbu_fx_rate`, а точна сума з читання не дає другого push.
  it("валютна картка без amount_uah: одразу за останнім відомим курсом, після уточнення тиша", async () => {
    await seedUser(USER_A);
    await pool.query(
      `INSERT INTO mono_account (user_id, mono_account_id, currency_code)
       VALUES ($1, 'acct-usd', 840)`,
      [USER_A],
    );
    // Курс на сьогодні ще не закешовано: є лише вчорашній і старіший.
    await pool.query(
      `INSERT INTO nbu_fx_rate (currency_code, rate_date, uah_per_unit, source_date)
       VALUES (840, '2026-11-18', 41.25, '2026-11-18'),
              (840, '2026-11-10', 30, '2026-11-10')`,
    );
    const budgetId = await seedLimit(USER_A, 1000);
    const txId = randomUUID();
    // 20.00 $ за курсом 41.25 = 825 ₴, тобто 82.5 % ліміту.
    await pool.query(
      `INSERT INTO mono_transaction
         (user_id, mono_account_id, mono_tx_id, time, amount, operation_amount,
          currency_code, mcc, description, raw, source, category_slug)
       VALUES ($1, 'acct-usd', $2, $3, -2000, -2000, 840, 5411, 'Shop',
               '{}'::jsonb, 'webhook', 'food')`,
      [USER_A, txId, new Date(NOON.getTime() - 60_000)],
    );

    expect(await runFinykLimitPush(db, USER_A, NOON, "mono_webhook")).toBe(
      "sent",
    );
    expect(await logKeys(USER_A)).toContain(
      `finyk_limit_${budgetId}_2026-11_80`,
    );

    // Читання дібрало точний курс дня: 41.40, сума 828 ₴.
    await pool.query(
      `UPDATE mono_transaction SET amount_uah = -82800 WHERE mono_tx_id = $1`,
      [txId],
    );
    expect(await runFinykLimitPush(db, USER_A, NOON, "sync")).toBe("nothing");
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
  });

  it("гривнева покупка валютною карткою без amount_uah рахується за сумою операції", async () => {
    await seedUser(USER_A);
    await pool.query(
      `INSERT INTO mono_account (user_id, mono_account_id, currency_code)
       VALUES ($1, 'acct-usd', 840)`,
      [USER_A],
    );
    await seedLimit(USER_A, 1000);
    // 850 ₴ у магазині, з картки 20.60 $; курсу в кеші немає зовсім.
    await pool.query(
      `INSERT INTO mono_transaction
         (user_id, mono_account_id, mono_tx_id, time, amount, operation_amount,
          currency_code, mcc, description, raw, source, category_slug)
       VALUES ($1, 'acct-usd', $2, $3, -2060, -85000, 980, 5411, 'Сільпо',
               '{}'::jsonb, 'webhook', 'food')`,
      [USER_A, randomUUID(), new Date(NOON.getTime() - 60_000)],
    );

    expect(await runFinykLimitPush(db, USER_A, NOON, "mono_webhook")).toBe(
      "sent",
    );
  });

  // Спека finyk-fx-nbu.md: витрата доларовою карткою йде в ліміт гривневою
  // сумою за курсом НБУ (`amount_uah`); без жодного курсу в кеші не рахується
  // зовсім, а центи не стають копійками.
  it("валютна картка: у ліміт іде amount_uah, рядок без жодного курсу не рахується", async () => {
    await seedUser(USER_A);
    await pool.query(
      `INSERT INTO mono_account (user_id, mono_account_id, currency_code)
       VALUES ($1, 'acct-usd', 840)`,
      [USER_A],
    );
    await seedLimit(USER_A, 1000);
    await spend(USER_A, 500);
    const usd = async (amountUah: number | null) =>
      pool.query(
        `INSERT INTO mono_transaction
           (user_id, mono_account_id, mono_tx_id, time, amount, operation_amount,
            currency_code, mcc, description, raw, source, category_slug, amount_uah)
         VALUES ($1, 'acct-usd', $2, $3, -100000, -100000, 840, 5411, 'Shop',
                 '{}'::jsonb, 'webhook', 'food', $4)`,
        [USER_A, randomUUID(), new Date(NOON.getTime() - 60_000), amountUah],
      );
    // $1000 без курсу: якби центи рахувались копійками, це 1000 ₴ і 150 %.
    await usd(null);
    expect(await runFinykLimitPush(db, USER_A, NOON, "sync")).toBe("nothing");
    // 350 ₴ за курсом НБУ: 500 + 350 = 85 % ліміту.
    await usd(-35_000);
    expect(await runFinykLimitPush(db, USER_A, NOON, "sync")).toBe("sent");
    expect(sendToUserQuietly.mock.calls[0]![1].title).toBe(
      "Ліміт «Продукти» майже вичерпано",
    );
  });

  it("100 % після 80 %, а далі тиша", async () => {
    await seedUser(USER_A);
    await seedLimit(USER_A, 1000);
    await spend(USER_A, 850);
    expect(await runFinykLimitPush(db, USER_A, NOON, "mono_webhook")).toBe(
      "sent",
    );
    await spend(USER_A, 200);
    expect(await runFinykLimitPush(db, USER_A, NOON, "mono_webhook")).toBe(
      "sent",
    );
    await spend(USER_A, 50);
    expect(await runFinykLimitPush(db, USER_A, NOON, "mono_webhook")).toBe(
      "nothing",
    );
    expect(sendToUserQuietly.mock.calls.map((c) => c[1].title)).toEqual([
      "Ліміт «Продукти» майже вичерпано",
      "Ліміт «Продукти» перевищено",
    ]);
  });

  it("стрибок 70 % → 105 %: один push про 100 %, обидва ключі зайняті", async () => {
    await seedUser(USER_A);
    const budgetId = await seedLimit(USER_A, 1000);
    await spend(USER_A, 1050);
    expect(await runFinykLimitPush(db, USER_A, NOON, "sync")).toBe("sent");
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    expect(sendToUserQuietly.mock.calls[0]![1].title).toBe(
      "Ліміт «Продукти» перевищено",
    );
    expect(await logKeys(USER_A)).toEqual(
      expect.arrayContaining([
        `finyk_limit_${budgetId}_2026-11_80`,
        `finyk_limit_${budgetId}_2026-11_100`,
      ]),
    );
  });

  it("два одночасні процеси шлють один push і займають один слот", async () => {
    await seedUser(USER_A);
    await seedLimit(USER_A, 1000);
    await spend(USER_A, 900);
    const outcomes = await Promise.all([
      runFinykLimitPush(db, USER_A, NOON, "mono_webhook"),
      runFinykLimitPush(db, USER_A, NOON, "sync"),
    ]);
    expect(outcomes.filter((o) => o === "sent")).toHaveLength(1);
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    const slots = (await logKeys(USER_A)).filter((k) =>
      k.startsWith("push-budget-"),
    );
    expect(slots).toHaveLength(1);
  });

  it("тумблер вимкнено: нічого не шлеться й не займається", async () => {
    await seedUser(USER_A);
    await seedLimit(USER_A, 1000);
    await spend(USER_A, 900);
    await pool.query(
      `INSERT INTO user_preferences (user_id, push_finyk_alerts) VALUES ($1, FALSE)`,
      [USER_A],
    );
    expect(await runFinykLimitPush(db, USER_A, NOON, "mono_webhook")).toBe(
      "disabled",
    );
    expect(sendToUserQuietly).not.toHaveBeenCalled();
    expect(await logKeys(USER_A)).toEqual([]);
  });

  it("стеля вибрана: push не йде, поріг зайнято й не досилається", async () => {
    await seedUser(USER_A);
    const budgetId = await seedLimit(USER_A, 1000);
    await spend(USER_A, 900);
    await pool.query(
      `INSERT INTO user_preferences (user_id, push_daily_cap) VALUES ($1, 1)`,
      [USER_A],
    );
    await pool.query(
      `INSERT INTO push_reminder_log (user_id, dedup_key, module, day_key)
       VALUES ($1, 'push-budget-2026-11-19-1', 'budget', '2026-11-19')`,
      [USER_A],
    );
    expect(await runFinykLimitPush(db, USER_A, NOON, "mono_webhook")).toBe(
      "cap_exhausted",
    );
    expect(sendToUserQuietly).not.toHaveBeenCalled();
    expect(await logKeys(USER_A)).toContain(
      `finyk_limit_${budgetId}_2026-11_80`,
    );
    // Наступного ранку після тихих годин поріг не дошлеться: ключ зайнятий.
    await runFinykPushSweep(
      pool,
      QUIET_END,
      new Date(QUIET_END.getTime() - 60_000),
    );
    expect(sendToUserQuietly).not.toHaveBeenCalled();
  });

  it("тиха година: зараз нічого, у першу хвилину після кінця досилається", async () => {
    await seedUser(USER_A);
    await seedLimit(USER_A, 1000);
    await spend(USER_A, 900, NIGHT);
    expect(await runFinykLimitPush(db, USER_A, NIGHT, "mono_webhook")).toBe(
      "quiet_deferred",
    );
    expect(sendToUserQuietly).not.toHaveBeenCalled();
    expect(await logKeys(USER_A)).toEqual([]);

    // Хвилина до кінця тихих годин: ще не час.
    const before = new Date(QUIET_END.getTime() - 60_000);
    await runFinykPushSweep(pool, before, new Date(before.getTime() - 60_000));
    expect(sendToUserQuietly).not.toHaveBeenCalled();

    const result = await runFinykPushSweep(pool, QUIET_END, before);
    expect(result.catchUp).toBe(1);
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    // Повтор тієї самої хвилини (друга репліка) нічого не додає.
    await runFinykPushSweep(pool, QUIET_END, before);
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
  });

  it("разовий ліміт push не отримує", async () => {
    await seedUser(USER_A);
    await seedLimit(USER_A, 1000, "one_time");
    await spend(USER_A, 900);
    expect(await runFinykLimitPush(db, USER_A, NOON, "mono_webhook")).toBe(
      "no_limits",
    );
    expect(sendToUserQuietly).not.toHaveBeenCalled();
  });

  it("ізоляція: витрати й ключі одного не впливають на іншого", async () => {
    await seedUser(USER_A);
    await seedUser(USER_B);
    await seedLimit(USER_A, 1000);
    const budgetB = await seedLimit(USER_B, 1000);
    await spend(USER_A, 900);
    await spend(USER_B, 100);

    expect(await runFinykLimitPush(db, USER_A, NOON, "mono_webhook")).toBe(
      "sent",
    );
    expect(await runFinykLimitPush(db, USER_B, NOON, "mono_webhook")).toBe(
      "nothing",
    );
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    expect(sendToUserQuietly.mock.calls[0]![0]).toBe(USER_A);

    await spend(USER_B, 800);
    expect(await runFinykLimitPush(db, USER_B, NOON, "mono_webhook")).toBe(
      "sent",
    );
    expect(await logKeys(USER_B)).toContain(
      `finyk_limit_${budgetB}_2026-11_80`,
    );
  });
});

describe("push «завтра спишеться»", () => {
  async function seedSubscription(
    userId: string,
    data: Record<string, unknown> = {
      name: "Netflix",
      billingDay: 20,
      expectedAmount: 29_900,
      currency: "UAH",
    },
  ): Promise<void> {
    await pool.query(
      `INSERT INTO finyk_subscriptions (id, user_id, data_json)
       VALUES ($1, $2, $3::jsonb)`,
      [randomUUID(), userId, JSON.stringify(data)],
    );
  }

  function withQueryFailure(
    shouldFail: (op: string | undefined, params: unknown[]) => boolean,
  ): FinykPushDb {
    return {
      async query<R extends pg.QueryResultRow>(
        sql: string,
        params: unknown[],
        op?: string,
      ) {
        if (shouldFail(op, params)) throw new Error("Database read failed");
        return db.query<R>(sql, params, op);
      },
    };
  }

  it("о 09:00 напередодні один раз, з назвою й сумою", async () => {
    await seedUser(USER_A);
    await seedSubscription(USER_A);
    const prev = new Date(NINE.getTime() - 60_000);

    const result = await runFinykPushSweep(pool, NINE, prev);
    expect(result.due).toBe(1);
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    const [userId, payload] = sendToUserQuietly.mock.calls[0]!;
    expect(userId).toBe(USER_A);
    expect(payload.title).toBe("Завтра спишеться «Netflix»");
    expect(payload.body).toBe("Сума 299 ₴");

    // Друга репліка тієї ж хвилини і наступна хвилина: тиша.
    await runFinykPushSweep(pool, NINE, prev);
    await runFinykPushSweep(pool, new Date(NINE.getTime() + 60_000), NINE);
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    expect(
      (await logKeys(USER_A)).filter((k) => k.startsWith("finyk_due_")),
    ).toHaveLength(1);
  });

  it("«Приховувати суми»: назва є, суми немає", async () => {
    await seedUser(USER_A);
    await seedSubscription(USER_A);
    await pool.query(
      `INSERT INTO finyk_prefs (user_id, show_balance) VALUES ($1, FALSE)`,
      [USER_A],
    );

    await runFinykPushSweep(pool, NINE, new Date(NINE.getTime() - 60_000));
    const [, payload] = sendToUserQuietly.mock.calls[0]!;
    expect(payload.title).toBe("Завтра спишеться «Netflix»");
    expect(payload.body).toBe("Суму приховано");
  });

  it("ховає суму, якщо налаштування видимості не вдалося прочитати", async () => {
    await seedUser(USER_A);
    await seedSubscription(USER_A);
    const failingDb = withQueryFailure((op) => op === "push_amount_visibility");

    await runFinykPushSweep(
      pool,
      NINE,
      new Date(NINE.getTime() - 60_000),
      failingDb,
    );

    expect(sendToUserQuietly).toHaveBeenCalledExactlyOnceWith(
      USER_A,
      expect.objectContaining({
        title: "Завтра спишеться «Netflix»",
        body: "Суму приховано",
      }),
      { module: "finyk" },
    );
  });

  it("надсилає нагадування про стару підписку після тихих годин у поясі пристрою", async () => {
    await seedUser(USER_A);
    await seedSubscription(USER_A, {
      name: "Netflix",
      dayOfMonth: 20,
      amount: 299,
      currency: "UAH",
    });
    await pool.query(
      `INSERT INTO user_preferences
         (user_id, time_zone, quiet_hours_enabled, quiet_hours_start_min, quiet_hours_end_min)
       VALUES ($1, 'Pacific/Kiritimati', TRUE, 1320, 560)`,
      [USER_A],
    );

    // На пристрої вже 19 листопада, у Києві ще 18-те.
    const localNine = new Date("2026-11-18T19:00:00.000Z");
    const beforeQuietEnd = new Date("2026-11-18T19:19:00.000Z");
    const afterQuietEnd = new Date("2026-11-18T19:21:00.000Z");
    await runFinykPushSweep(pool, localNine, null);
    await runFinykPushSweep(pool, beforeQuietEnd, localNine);
    expect(sendToUserQuietly).not.toHaveBeenCalled();

    await runFinykPushSweep(pool, afterQuietEnd, beforeQuietEnd);
    expect(sendToUserQuietly).toHaveBeenCalledExactlyOnceWith(
      USER_A,
      expect.objectContaining({
        tag: "finyk-due-2026-11-20",
        title: "Завтра спишеться «Netflix»",
        body: "Сума 299 ₴",
      }),
      { module: "finyk" },
    );
  });

  it("збій читання платежів першої людини не зупиняє другу", async () => {
    for (const user of [USER_A, USER_B]) {
      await seedUser(user);
      await seedSubscription(user);
    }
    let failedUser: unknown;
    const failingDb = withQueryFailure((op, [userId]) => {
      if (op !== "finyk_push_flows" || failedUser !== undefined) return false;
      failedUser = userId;
      return true;
    });
    const previous = new Date(NINE.getTime() - 60_000);

    expect(await runFinykPushSweep(pool, NINE, previous, failingDb)).toEqual({
      due: 2,
      catchUp: 0,
    });
    expect([USER_A, USER_B]).toContain(failedUser);
    const successfulUser = failedUser === USER_A ? USER_B : USER_A;
    expect(sendToUserQuietly.mock.calls.map(([userId]) => userId)).toEqual([
      successfulUser,
    ]);

    await runFinykPushSweep(pool, NINE, previous);
    expect(sendToUserQuietly.mock.calls.map(([userId]) => userId)).toEqual([
      successfulUser,
      failedUser,
    ]);
  });

  it("після збою відбору кандидатів повторний прохід надсилає нагадування", async () => {
    await seedUser(USER_A);
    await seedSubscription(USER_A);
    const failingDb = withQueryFailure(
      (op) => op === "finyk_push_candidates_due",
    );
    const previous = new Date(NINE.getTime() - 60_000);

    expect(await runFinykPushSweep(pool, NINE, previous, failingDb)).toEqual({
      due: 0,
      catchUp: 0,
    });
    expect(sendToUserQuietly).not.toHaveBeenCalled();

    await runFinykPushSweep(pool, NINE, previous);
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
  });

  it("підписка, видалена після відбору кандидатів, не займає слот", async () => {
    await seedUser(USER_A);
    await seedSubscription(USER_A);
    const deletingDb: FinykPushDb = {
      async query<R extends pg.QueryResultRow>(
        sql: string,
        params: unknown[],
        op?: string,
      ) {
        if (op === "finyk_push_flows") {
          await pool.query(
            "UPDATE finyk_subscriptions SET deleted_at = NOW() WHERE user_id = $1",
            [USER_A],
          );
        }
        return db.query<R>(sql, params, op);
      },
    };

    const result = await runFinykPushSweep(
      pool,
      NINE,
      new Date(NINE.getTime() - 60_000),
      deletingDb,
    );
    expect(result.due).toBe(1);
    expect(sendToUserQuietly).not.toHaveBeenCalled();
    expect(await logKeys(USER_A)).toHaveLength(0);
  });

  it("враховує старіший за вікно пошуку платіж, прив’язаний до боргу", async () => {
    await seedUser(USER_A);
    const txId = await spend(USER_A, 40, new Date("2026-08-01T10:00:00.000Z"));
    await pool.query(
      "INSERT INTO finyk_debts (id, user_id, data_json) VALUES ($1, $2, $3::jsonb)",
      [
        randomUUID(),
        USER_A,
        JSON.stringify({
          name: "Кредит",
          amount: 0,
          totalAmount: 100,
          dueDate: "2026-11-20",
          linkedTxIds: [txId],
        }),
      ],
    );

    await runFinykPushSweep(pool, NINE, null);
    expect(sendToUserQuietly).toHaveBeenCalledExactlyOnceWith(
      USER_A,
      expect.objectContaining({
        title: "Завтра спишеться «Кредит»",
        body: "Сума 60 ₴",
      }),
      { module: "finyk" },
    );
  });

  it("не о 09:00 і не напередодні нічого не шле", async () => {
    await seedUser(USER_A);
    await seedSubscription(USER_A);
    await runFinykPushSweep(pool, NOON, new Date(NOON.getTime() - 60_000));
    // 18 листопада о 09:00: списання 20-го ще не «завтра».
    const day18 = new Date("2026-11-18T07:00:00.000Z");
    await runFinykPushSweep(pool, day18, new Date(day18.getTime() - 60_000));
    expect(sendToUserQuietly).not.toHaveBeenCalled();
  });

  it("тумблер вимкнено: людина не є кандидатом", async () => {
    await seedUser(USER_A);
    await seedSubscription(USER_A);
    await pool.query(
      `INSERT INTO user_preferences (user_id, push_finyk_alerts) VALUES ($1, FALSE)`,
      [USER_A],
    );
    const result = await runFinykPushSweep(
      pool,
      NINE,
      new Date(NINE.getTime() - 60_000),
    );
    expect(result.due).toBe(0);
    expect(sendToUserQuietly).not.toHaveBeenCalled();
  });
});
