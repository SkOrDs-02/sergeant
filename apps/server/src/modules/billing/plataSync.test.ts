import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../env/env.js", () => ({
  env: { PLATA_TOKEN: "test-merchant-token", PLATA_ENABLED: true },
}));

import { plataSyncLastSuccessTimestampSeconds } from "../../obs/metrics.js";
import {
  PlataSyncPoller,
  __testingResetPlataLastRunAt,
  getPlataSyncWorkerStatus,
  reconcileBySubscriptionId,
  reconcileSubscription,
  runFastTick,
  runSlowTick,
} from "./plataSync.js";

/** Routes canned query responses by matching a substring of the SQL. */
function mockPool(routes: { match: string; response: { rows: unknown[] } }[]) {
  const calls: { sql: string; params: unknown[] | undefined }[] = [];
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    calls.push({ sql, params });
    const route = routes.find((r) => sql.includes(r.match));
    return route ? route.response : { rows: [] };
  });
  // `applyActive` працює в транзакції на виділеному клієнті (data-21): клієнт
  // ділить із пулом той самий `query`, тож усі виклики лишаються в `calls`.
  const client = { query, release: vi.fn() };
  const connect = vi.fn(async () => client);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { pool: { query, connect } as any, calls, client };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("reconcileSubscription — subscription/status is the arbiter", () => {
  it("запит subscription/status має таймаут, щоб тік не висів 300 с", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response("{}", { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);
    const { pool } = mockPool([]);

    await reconcileSubscription(pool, {
      user_id: "usr_1",
      subscription_id: "s2_1",
    });

    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("status=active activates the subscription with current_period_end = nextChargeDate", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            subscriptionId: "s2_1",
            status: "active",
            nextChargeDate: "2026-10-01T00:00:00.000Z",
            summary: { totalPaid: 2, totalFailed: 0 },
          }),
        ),
      ),
    );
    const { pool, calls } = mockPool([]);

    await reconcileSubscription(pool, {
      user_id: "usr_1",
      subscription_id: "s2_1",
    });

    const upsert = calls.find((c) =>
      c.sql.includes("INSERT INTO subscriptions"),
    );
    expect(upsert).toBeDefined();
    expect(upsert?.params).toEqual([
      "usr_1",
      "s2_1",
      new Date("2026-10-01T00:00:00.000Z"),
    ]);
    const confirm = calls.find((c) =>
      c.sql.includes("UPDATE plata_subscription"),
    );
    expect(confirm).toBeDefined();
  });

  it("a failureDescription in walletData marks past_due with a 3-day grace in grace_period_ends_at", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            subscriptionId: "s2_2",
            status: "active",
            summary: { totalPaid: 1, totalFailed: 1 },
            walletData: { failureDescription: "Недостатньо коштів" },
          }),
        ),
      ),
    );
    const { pool, calls } = mockPool([]);

    const before = Date.now();
    await reconcileSubscription(pool, {
      user_id: "usr_2",
      subscription_id: "s2_2",
    });

    const pastDue = calls.find(
      (c) =>
        c.sql.includes("UPDATE subscriptions") &&
        c.sql.includes("status = 'past_due'"),
    );
    expect(pastDue).toBeDefined();
    // Кінець грейсу лежить у grace_period_ends_at; current_period_end не
    // чіпаємо, інакше getUserPlan додасть ще 3 дні (6 замість 3).
    expect(pastDue?.sql).toMatch(
      /grace_period_ends_at = COALESCE\(\s*grace_period_ends_at,\s*GREATEST\(\$3::timestamptz, current_period_end \+ make_interval\(days => \$4\)\)/,
    );
    expect(pastDue?.sql).not.toMatch(/current_period_end\s*=/);
    const params = pastDue?.params as [string, string, Date];
    expect(params[0]).toBe("usr_2");
    expect(params[1]).toBe("s2_2");
    const graceMs = params[2].getTime() - before;
    expect(graceMs).toBeGreaterThan(2.9 * 24 * 60 * 60 * 1000);
    expect(graceMs).toBeLessThan(3.1 * 24 * 60 * 60 * 1000);
  });

  it("повторна невдача не поновлює грейс: перша дата grace_period_ends_at зберігається через COALESCE", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            subscriptionId: "s2_3",
            status: "active",
            walletData: { failureDescription: "Недостатньо коштів" },
          }),
        ),
      ),
    );
    const { pool, calls } = mockPool([]);

    await reconcileSubscription(pool, {
      user_id: "usr_3",
      subscription_id: "s2_3",
    });

    const updates = calls.filter((c) => c.sql.includes("UPDATE subscriptions"));
    expect(updates).toHaveLength(1);
    expect(updates[0]?.sql).toMatch(/COALESCE\(\s*grace_period_ends_at,/);
    expect(updates[0]?.sql).not.toMatch(/current_period_end\s*=/);
  });

  it("status=active без nextChargeDate не затирає наявний current_period_end і скидає грейс", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ subscriptionId: "s2_7", status: "active" }),
          ),
        ),
    );
    const { pool, calls } = mockPool([]);

    await reconcileSubscription(pool, {
      user_id: "usr_7",
      subscription_id: "s2_7",
    });

    const upsert = calls.find((c) =>
      c.sql.includes("INSERT INTO subscriptions"),
    );
    expect(upsert?.params?.[2]).toBeNull();
    expect(upsert?.sql).toContain(
      "current_period_end = COALESCE(EXCLUDED.current_period_end, subscriptions.current_period_end)",
    );
    expect(upsert?.sql).toContain("grace_period_ends_at = NULL");
  });

  it("an unrecognized status value does not throw and leaves subscriptions untouched", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            subscriptionId: "s2_4",
            status: "weird_new_value",
          }),
        ),
      ),
    );
    const { pool, calls } = mockPool([]);

    await expect(
      reconcileSubscription(pool, {
        user_id: "usr_4",
        subscription_id: "s2_4",
      }),
    ).resolves.toBeUndefined();

    expect(
      calls.some(
        (c) =>
          c.sql.includes("INSERT INTO subscriptions") ||
          c.sql.includes("UPDATE subscriptions"),
      ),
    ).toBe(false);
  });

  it("never logs the merchant token or the wallet cardToken (Hard Rule #21)", async () => {
    const { logger } = await import("../../obs/logger.js");
    const warnSpy = vi.spyOn(logger, "warn");
    const errorSpy = vi.spyOn(logger, "error");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            subscriptionId: "s2_5",
            status: "active",
            walletData: { cardToken: "super-secret-card-token" },
          }),
        ),
      ),
    );
    const { pool } = mockPool([]);

    await reconcileSubscription(pool, {
      user_id: "usr_5",
      subscription_id: "s2_5",
    });

    const allLoggedText = [...warnSpy.mock.calls, ...errorSpy.mock.calls]
      .map((args) => JSON.stringify(args))
      .join("\n");
    expect(allLoggedText).not.toContain("super-secret-card-token");
    expect(allLoggedText).not.toContain("test-merchant-token");
  });
});

describe("reconcileBySubscriptionId — webhook trigger", () => {
  it("looks up the user by subscriptionId and reconciles", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ subscriptionId: "s2_6", status: "active" }),
          ),
        ),
    );
    const { pool, calls } = mockPool([
      {
        match: "SELECT user_id, superseded_at FROM plata_subscription",
        response: { rows: [{ user_id: "usr_6", superseded_at: null }] },
      },
    ]);

    await reconcileBySubscriptionId(pool, "s2_6");

    expect(calls.some((c) => c.sql.includes("INSERT INTO subscriptions"))).toBe(
      true,
    );
  });

  it("is a no-op when the subscriptionId is unknown", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { pool } = mockPool([
      {
        match: "SELECT user_id, superseded_at FROM plata_subscription",
        response: { rows: [] },
      },
    ]);

    await reconcileBySubscriptionId(pool, "s2_unknown");

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("runFastTick / runSlowTick — query shape", () => {
  it("fast tick selects unconfirmed rows younger than an hour", async () => {
    const { pool, calls } = mockPool([
      { match: "FROM plata_subscription", response: { rows: [] } },
    ]);
    const result = await runFastTick(pool);
    expect(result).toEqual({ processed: 0 });
    const select = calls.find((c) => c.sql.includes("confirmed_at IS NULL"));
    expect(select).toBeDefined();
    expect(select?.sql).toContain("created_at >");
  });

  it("slow tick selects active/past_due Plata subscriptions", async () => {
    const { pool, calls } = mockPool([
      { match: "JOIN subscriptions", response: { rows: [] } },
    ]);
    const result = await runSlowTick(pool);
    expect(result).toEqual({ processed: 0 });
    const select = calls.find((c) => c.sql.includes("JOIN subscriptions"));
    expect(select?.sql).toContain("'active', 'past_due'");
  });

  it("slow tick бере лише тих, кого не звіряли понад 24 год (модель «кому вже час», rel-19)", async () => {
    const { pool, calls } = mockPool([
      { match: "JOIN subscriptions", response: { rows: [] } },
    ]);
    await runSlowTick(pool);
    const select = calls.find((c) => c.sql.includes("JOIN subscriptions"));
    expect(select?.sql).toMatch(
      /ps\.updated_at\s*<\s*NOW\(\)\s*-\s*INTERVAL '24 hours'/,
    );
  });
});

/**
 * rel-19: годинний slow tick вирішує «кому вже час» за
 * `plata_subscription.updated_at`, тож кожна УСПІШНА звірка мусить його
 * оновити - незалежно від гілки. Інакше невідомий статус / past_due
 * перезвірялись би щогодини, а без оновлення нічого не виходить із вибірки.
 */
describe("reconcileSubscription - штамп звірки для slow tick (rel-19)", () => {
  // Саме окремий штамп: UPDATE у applyActive (confirmed_at + updated_at) сюди
  // не потрапляє, тож тест не проходить "випадково" на гілці active.
  const stamp = (calls: { sql: string; params: unknown[] | undefined }[]) =>
    calls.filter(
      (c) =>
        c.sql.includes("UPDATE plata_subscription") &&
        c.sql.includes("SET updated_at = NOW()"),
    );

  async function reconcileWith(body: unknown) {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify(body))),
    );
    const { pool, calls } = mockPool([]);
    await reconcileSubscription(pool, {
      user_id: "usr_stamp",
      subscription_id: "s2_stamp",
    });
    return calls;
  }

  it("гілка active штампує updated_at", async () => {
    const calls = await reconcileWith({ status: "active" });
    expect(stamp(calls)).toHaveLength(1);
  });

  it("гілка past_due (failureDescription) штампує updated_at", async () => {
    const calls = await reconcileWith({
      status: "active",
      walletData: { failureDescription: "Недостатньо коштів" },
    });
    expect(stamp(calls).map((c) => c.params)).toEqual([["s2_stamp"]]);
  });

  it("невідомий статус штампує updated_at, але subscriptions не чіпає", async () => {
    const calls = await reconcileWith({ status: "weird_new_value" });
    expect(stamp(calls)).toHaveLength(1);
    expect(
      calls.some(
        (c) =>
          c.sql.includes("INSERT INTO subscriptions") ||
          c.sql.includes("UPDATE subscriptions"),
      ),
    ).toBe(false);
  });

  it("неуспішний fetch НЕ штампує: рядок буде перезвірено наступним тіком", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("boom", { status: 500 })),
    );
    const { pool, calls } = mockPool([]);
    await reconcileSubscription(pool, {
      user_id: "usr_stamp",
      subscription_id: "s2_stamp",
    });
    expect(stamp(calls)).toHaveLength(0);
  });
});

describe("PlataSyncPoller", () => {
  it("start() is a no-op when disabled", () => {
    const { pool, calls } = mockPool([]);
    new PlataSyncPoller({
      pool,
      enabled: false,
      fastTickMs: 1,
      slowTickMs: 1,
    }).start();
    expect(calls).toEqual([]);
  });

  it("start/stop is idempotent and stop() waits out an in-flight tick", async () => {
    let resolveFetch: (() => void) | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise((resolve) => {
            resolveFetch = () =>
              resolve(
                new Response(
                  JSON.stringify({ subscriptionId: "s2_x", status: "active" }),
                ),
              );
          }),
      ),
    );
    const { pool } = mockPool([
      {
        match: "confirmed_at IS NULL",
        response: { rows: [{ user_id: "usr_x", subscription_id: "s2_x" }] },
      },
    ]);
    const poller = new PlataSyncPoller({
      pool,
      enabled: true,
      fastTickMs: 5,
      slowTickMs: 60_000,
    });

    poller.start();
    poller.start(); // idempotent — no second pair of timers
    const runPromise = poller.runFast();
    await vi.waitFor(() => expect(resolveFetch).toBeDefined());
    const stopPromise = poller.stop();
    resolveFetch?.();
    await runPromise;
    await stopPromise;
  });
});

/**
 * rel-19: 24-годинний `setInterval` скидався кожним рестартом (деплоїв кілька
 * на день), тож `runSlowTick` не виконувався ніколи. Тепер slow tick годинний
 * + є одноразовий стартовий тік із затримкою.
 */
describe("PlataSyncPoller - slow tick переживає рестарти (rel-19)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const slowSelects = (calls: { sql: string }[]) =>
    calls.filter(
      (c) =>
        c.sql.includes("JOIN subscriptions") &&
        c.sql.includes("ps.updated_at <"),
    );

  it("slow tick виконується після ~1 год роботи процесу (дефолтні інтервали)", async () => {
    vi.useFakeTimers();
    const { pool, calls } = mockPool([]);
    // startDelayMs: 0 - ізолюємо саме годинний інтервал від стартового тіку.
    const poller = new PlataSyncPoller({
      pool,
      enabled: true,
      startDelayMs: 0,
    });

    poller.start();
    await vi.advanceTimersByTimeAsync(59 * 60_000);
    expect(slowSelects(calls)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(slowSelects(calls)).toHaveLength(1);

    await poller.stop();
  });

  it("стартовий тік (< fastTickMs) виконує slow tick одразу після затримки", async () => {
    vi.useFakeTimers();
    const { pool, calls } = mockPool([]);
    const poller = new PlataSyncPoller({
      pool,
      enabled: true,
      startDelayMs: 45_000,
    });

    poller.start();
    await vi.advanceTimersByTimeAsync(44_999);
    expect(slowSelects(calls)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(slowSelects(calls)).toHaveLength(1);
    // Fast tick (5 хв) ще не настав - не рахуємо його, лише slow.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(slowSelects(calls)).toHaveLength(1);

    await poller.stop();
  });

  it("stop() до стартового тіку не викликає тік", async () => {
    vi.useFakeTimers();
    const { pool, calls } = mockPool([]);
    const poller = new PlataSyncPoller({
      pool,
      enabled: true,
      startDelayMs: 45_000,
    });

    poller.start();
    await poller.stop();
    await vi.advanceTimersByTimeAsync(2 * 3_600_000);
    expect(calls).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

/**
 * Дунінг на юзері з КІЛЬКОМА plata-рядками (фікс аудиту 2026-09-16).
 * Скасовані рядки нікуди не діваються — частковий унікальний індекс
 * `subscriptions_user_active_idx` стереже лише активний набір. Доти
 * `applyPastDue` брав `rows[0]` без `ORDER BY`/`LIMIT` і оновлював УСІ рядки
 * юзера: або воскрешав скасований у `past_due` (для `getUserPlan` = активний
 * доступ), або штовхав два рядки разом у той індекс → 23505, який
 * `reconcileSubscription` ковтає своїм catch, і дунінг тихо не застосовувався.
 */
describe("applyPastDue — юзер із кількома plata-рядками", () => {
  const ACTIVE_SET = ["active", "trialing", "past_due"];

  interface FakeRow {
    user_id: string;
    provider: string;
    status: string;
    current_period_end: string | null;
    grace_period_ends_at?: string | null;
    updated_at: number;
    /** id підписки, яку тримає рядок; `applyPastDue` скоупиться по ньому (data-21). */
    provider_subscription_id?: string;
  }

  /**
   * Мок, що інтерпретує WHERE/ORDER BY/LIMIT по маленькій таблиці в пам'яті і
   * відтворює частковий унікальний індекс. Без цього тест перевіряв би лише
   * текст SQL, а не наслідок — а наслідок тут і є багом.
   */
  function tablePool(rows: FakeRow[]) {
    const calls: { sql: string; params: unknown[] | undefined }[] = [];
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params });
      const userId = params?.[0];
      const scopedToActive = sql.includes(
        "status IN ('active', 'trialing', 'past_due')",
      );
      const scopedToSubscription = sql.includes(
        "provider_subscription_id = $2",
      );
      const matches = (r: FakeRow) =>
        r.user_id === userId &&
        r.provider === "plata" &&
        (!scopedToSubscription || r.provider_subscription_id === params?.[1]) &&
        (!scopedToActive || ACTIVE_SET.includes(r.status));

      if (sql.includes("UPDATE subscriptions")) {
        const hits = rows.filter(matches);
        // Частковий унікальний індекс перевіряється до застосування —
        // statement або проходить цілком, або не змінює нічого.
        const afterActive = rows.filter((r) =>
          hits.includes(r) ? true : ACTIVE_SET.includes(r.status),
        );
        if (afterActive.length > 1) {
          const err = new Error(
            'duplicate key value violates unique constraint "subscriptions_user_active_idx"',
          ) as Error & { code?: string };
          err.code = "23505";
          throw err;
        }
        for (const r of hits) {
          r.status = "past_due";
          if (sql.includes("GREATEST($3::timestamptz, current_period_end")) {
            const fromNow = (params?.[2] as Date).getTime();
            const fromPeriod = r.current_period_end
              ? new Date(r.current_period_end).getTime() +
                (params?.[3] as number) * 24 * 60 * 60 * 1000
              : -Infinity;
            r.grace_period_ends_at ??= new Date(
              Math.max(fromNow, fromPeriod),
            ).toISOString();
          }
        }
        return { rows: [] };
      }

      return { rows: [] };
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { pool: { query } as any, calls, rows };
  }

  function stubFailureFetch() {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            subscriptionId: "s2_multi",
            status: "active",
            walletData: { failureDescription: "Недостатньо коштів" },
          }),
        ),
      ),
    );
  }

  it("переводить у past_due лише активний рядок і не чіпає скасований", async () => {
    stubFailureFetch();
    const canceled: FakeRow = {
      user_id: "usr_multi",
      provider: "plata",
      status: "canceled",
      current_period_end: null,
      updated_at: 1,
    };
    const active: FakeRow = {
      user_id: "usr_multi",
      provider: "plata",
      status: "active",
      current_period_end: null,
      updated_at: 2,
      provider_subscription_id: "s2_multi",
    };
    const { pool } = tablePool([canceled, active]);

    await reconcileSubscription(pool, {
      user_id: "usr_multi",
      subscription_id: "s2_multi",
    });

    expect(active.status).toBe("past_due");
    // Скасований рядок не «воскресає» — для getUserPlan це був би Pro-доступ.
    expect(canceled.status).toBe("canceled");
    expect(canceled.current_period_end).toBeNull();
  });

  it("пише грейс лише в рядок, що тримає ентайтлмент, і не чіпає current_period_end", async () => {
    stubFailureFetch();
    const canceledEnd = new Date(
      Date.now() + 10 * 24 * 60 * 60 * 1000,
    ).toISOString();
    const canceled: FakeRow = {
      user_id: "usr_pick",
      provider: "plata",
      status: "canceled",
      current_period_end: canceledEnd,
      updated_at: 5,
    };
    const active: FakeRow = {
      user_id: "usr_pick",
      provider: "plata",
      status: "active",
      current_period_end: null,
      updated_at: 1,
      provider_subscription_id: "s2_multi",
    };
    const { pool } = tablePool([canceled, active]);

    const before = Date.now();
    await reconcileSubscription(pool, {
      user_id: "usr_pick",
      subscription_id: "s2_multi",
    });

    expect(active.status).toBe("past_due");
    expect(active.current_period_end).toBeNull();
    const graceMs = new Date(active.grace_period_ends_at!).getTime() - before;
    expect(graceMs).toBeGreaterThan(2.9 * 24 * 60 * 60 * 1000);
    expect(graceMs).toBeLessThan(3.1 * 24 * 60 * 60 * 1000);
    expect(canceled.status).toBe("canceled");
    expect(canceled.current_period_end).toBe(canceledEnd);
    expect(canceled.grace_period_ends_at).toBeUndefined();
  });

  it("невдача посеред оплаченого періоду не вкорочує його: грейс від кінця періоду", async () => {
    stubFailureFetch();
    const DAY = 24 * 60 * 60 * 1000;
    const periodEnd = new Date(Date.now() + 10 * DAY).toISOString();
    const active: FakeRow = {
      user_id: "usr_mid",
      provider: "plata",
      status: "active",
      current_period_end: periodEnd,
      updated_at: 1,
      provider_subscription_id: "s2_multi",
    };
    const { pool } = tablePool([active]);

    await reconcileSubscription(pool, {
      user_id: "usr_mid",
      subscription_id: "s2_multi",
    });

    expect(active.status).toBe("past_due");
    expect(active.current_period_end).toBe(periodEnd);
    expect(new Date(active.grace_period_ends_at!).getTime()).toBe(
      new Date(periodEnd).getTime() + 3 * DAY,
    );
  });

  it("другий тік невдачі лишає першу дату грейсу (не поновлює)", async () => {
    stubFailureFetch();
    const active: FakeRow = {
      user_id: "usr_renew",
      provider: "plata",
      status: "active",
      current_period_end: null,
      updated_at: 1,
      provider_subscription_id: "s2_multi",
    };
    const { pool } = tablePool([active]);

    await reconcileSubscription(pool, {
      user_id: "usr_renew",
      subscription_id: "s2_multi",
    });
    const first = active.grace_period_ends_at;
    expect(first).toBeTruthy();

    await new Promise((r) => setTimeout(r, 5));
    await reconcileSubscription(pool, {
      user_id: "usr_renew",
      subscription_id: "s2_multi",
    });
    expect(active.grace_period_ends_at).toBe(first);
  });

  it("UPDATE звужений до активного набору і до підписки", async () => {
    stubFailureFetch();
    const { pool, calls } = tablePool([
      {
        user_id: "usr_sql",
        provider: "plata",
        status: "active",
        current_period_end: null,
        updated_at: 1,
        provider_subscription_id: "s2_multi",
      },
    ]);
    await reconcileSubscription(pool, {
      user_id: "usr_sql",
      subscription_id: "s2_multi",
    });

    const updates = calls.filter((x) => x.sql.includes("UPDATE subscriptions"));
    expect(updates.length).toBeGreaterThan(0);
    for (const c of updates) {
      expect(c.sql).toContain("status IN ('active', 'trialing', 'past_due')");
      expect(c.sql).toContain("provider_subscription_id = $2");
    }
  });
});

/**
 * rel-19: lastRunAt Plata у `/health/workers` і gauge для алерту
 * `PlataSyncSlowTickStale`. Без них «повільна звірка не виконувалась
 * тиждень» не було видно ніде.
 */
describe("PlataSyncPoller - lastRunAt і gauge свіжості (rel-19)", () => {
  // Попередні describe-и ганяють тіки й лишають module-level мітки.
  beforeEach(() => {
    __testingResetPlataLastRunAt();
    plataSyncLastSuccessTimestampSeconds.reset();
  });
  afterEach(() => {
    vi.useRealTimers();
    __testingResetPlataLastRunAt();
    plataSyncLastSuccessTimestampSeconds.reset();
  });

  const gaugeValue = async (tick: "fast" | "slow") => {
    const { values } = await plataSyncLastSuccessTimestampSeconds.get();
    return values.find((v) => v.labels.tick === tick)?.value;
  };

  it("до першого тіку lastRunAt = null, після успішного slow тіку - ISO-час", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-23T10:00:00.000Z"));
    __testingResetPlataLastRunAt();
    const { pool } = mockPool([]);
    const poller = new PlataSyncPoller({ pool, enabled: true });

    expect(getPlataSyncWorkerStatus()).toEqual({
      enabled: true,
      intervalMs: 60 * 60 * 1000,
      lastRunAt: null,
      fastIntervalMs: 5 * 60 * 1000,
      lastFastRunAt: null,
    });

    await poller.runSlow();
    expect(getPlataSyncWorkerStatus().lastRunAt).toBe(
      "2026-10-23T10:00:00.000Z",
    );
    expect(getPlataSyncWorkerStatus().lastFastRunAt).toBeNull();
    expect(await gaugeValue("slow")).toBe(
      Date.parse("2026-10-23T10:00:00.000Z") / 1000,
    );

    await poller.runFast();
    expect(getPlataSyncWorkerStatus().lastFastRunAt).toBe(
      "2026-10-23T10:00:00.000Z",
    );
  });

  it("тік, що впав (БД недоступна), lastRunAt і gauge не рухає", async () => {
    __testingResetPlataLastRunAt();
    const query = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pool = { query, connect: vi.fn() } as any;
    const poller = new PlataSyncPoller({ pool, enabled: true });

    await poller.runSlow();
    await poller.runFast();
    expect(getPlataSyncWorkerStatus().lastRunAt).toBeNull();
    expect(getPlataSyncWorkerStatus().lastFastRunAt).toBeNull();
    expect(await gaugeValue("slow")).toBeUndefined();
  });

  it("start() засіює gauge часом старту, щоб поллер без жодного успіху теж алертив", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-23T12:00:00.000Z"));
    const query = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pool = { query, connect: vi.fn() } as any;
    const poller = new PlataSyncPoller({
      pool,
      enabled: true,
      startDelayMs: 0,
    });

    poller.start();
    const startedAt = Date.parse("2026-10-23T12:00:00.000Z") / 1000;
    expect(await gaugeValue("slow")).toBe(startedAt);
    expect(await gaugeValue("fast")).toBe(startedAt);

    // Три години падаючих тіків: gauge стоїть на часі старту, тобто
    // `time() - gauge` росте і правило спрацює.
    await vi.advanceTimersByTimeAsync(3 * 3_600_000);
    expect(await gaugeValue("slow")).toBe(startedAt);
    expect(getPlataSyncWorkerStatus().lastRunAt).toBeNull();

    await poller.stop();
  });

  it("вимкнений поллер gauge не засіює (немає серії - немає хибного алерту)", async () => {
    const { pool } = mockPool([]);
    new PlataSyncPoller({ pool, enabled: false }).start();
    expect(await gaugeValue("slow")).toBeUndefined();
  });
});
