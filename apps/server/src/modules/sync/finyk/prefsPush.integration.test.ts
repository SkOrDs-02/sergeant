/**
 * Паралельні push `finyk_prefs` одного користувача на справжньому Postgres:
 * кілька пристроїв шлють дельти одночасно (перший push ще й створює рядок),
 * LWW за годинником пристрою має вигравати незалежно від порядку прибуття,
 * повтор того самого ключа застосовується рівно раз, тіло на межі розміру.
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Request, Response } from "express";
import pg from "pg";
import { trackIntegrationPoolShutdown } from "../../../test/integrationPoolShutdown.js";
import {
  bootIntegrationHarness,
  getIntegrationUri,
  seedIntegrationUser,
  shutdownIntegrationHarness,
  truncateIntegrationTables,
  INTEGRATION_TIMEOUT_MS,
} from "../../../test/createIntegrationApp.js";

vi.mock("../../../push/send.js", () => ({
  sendToUserQuietly: vi.fn().mockResolvedValue(undefined),
}));

let pool: pg.Pool;
let closePool: (() => Promise<void>) | undefined;
let syncV2Push: typeof import("../syncV2.js").syncV2Push;
let dockerAvailable = false;

const USER = "prefs_push_user";
const NOW = Date.now();

beforeAll(async () => {
  try {
    await bootIntegrationHarness({ app: false });
    pool = new pg.Pool({ connectionString: getIntegrationUri(), max: 20 });
    closePool = trackIntegrationPoolShutdown(pool);
    vi.doMock("../../../db.js", () => ({
      query: (text: string, values?: unknown[]) => pool.query(text, values),
      pool,
      default: pool,
    }));
    syncV2Push = (await import("../syncV2.js")).syncV2Push;
    dockerAvailable = true;
  } catch (err) {
    if (process.env["CI"]) throw err;
    console.warn(`[prefs push] Docker unavailable: ${String(err)}`);
  }
}, INTEGRATION_TIMEOUT_MS);

afterAll(async () => {
  await closePool?.().catch(() => {});
  await shutdownIntegrationHarness();
}, INTEGRATION_TIMEOUT_MS);

beforeEach(async () => {
  if (!dockerAvailable) return;
  await truncateIntegrationTables(pool);
  await seedIntegrationUser(pool, USER);
});

interface PushResult {
  status: number;
  body: {
    results?: { idempotency_key: string; status: string; reason?: string }[];
  };
  error?: unknown;
}

async function push(
  device: string,
  ops: {
    key: string;
    tsMs: number;
    delta: Record<string, unknown>;
    op?: string;
  }[],
): Promise<PushResult> {
  const out = { statusCode: 200, body: undefined as unknown };
  const res = {
    status(c: number) {
      out.statusCode = c;
      return res;
    },
    json(b: unknown) {
      out.body = b;
      return res;
    },
  };
  const req = {
    body: {
      ops: ops.map((o) => ({
        table: "finyk_prefs",
        op: o.op ?? "update",
        row: { user_id: USER, prefs_delta: { v: 2, ...o.delta } },
        client_ts: new Date(o.tsMs).toISOString(),
        idempotency_key: o.key,
      })),
    },
    query: {},
    headers: { "x-origin-device-id": device },
    user: { id: USER },
  } as unknown as Request;
  try {
    await syncV2Push(req, res as unknown as Response);
    return { status: out.statusCode, body: out.body as PushResult["body"] };
  } catch (error) {
    const s = (error as { status?: unknown }).status;
    return { status: typeof s === "number" ? s : 500, body: {}, error };
  }
}

async function prefsRow() {
  const { rows } = await pool.query<{
    excluded_stat_tx_ids: string[];
    monthly_plan_json: Record<string, unknown>;
    prefs_json: Record<string, unknown>;
  }>(
    `SELECT excluded_stat_tx_ids, monthly_plan_json, prefs_json
       FROM finyk_prefs WHERE user_id = $1`,
    [USER],
  );
  return rows[0];
}

function shuffled<T>(xs: readonly T[], seed: number): T[] {
  const out = [...xs];
  let a = seed;
  for (let i = out.length - 1; i > 0; i--) {
    a = (Math.imul(a, 1_103_515_245) + 12_345) >>> 0;
    const j = a % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

describe("паралельні push finyk_prefs (справжній Postgres)", () => {
  it("зберігає мітку програного рахунку між push і не повертає його після видалення переможця", async () => {
    if (!dockerAvailable) return;
    const older = {
      cash: { create: { createdAt: NOW - 60_000, initialAmount: 500 } },
    };
    const newer = {
      cash: { create: { createdAt: NOW - 50_000, initialAmount: 700 } },
    };
    const send = async (
      device: string,
      key: string,
      tsMs: number,
      delta: Record<string, unknown>,
    ) => {
      const result = await push(device, [{ key, tsMs, delta }]);
      expect(result.status).toBe(200);
      expect(result.body.results).toEqual([
        { idempotency_key: key, status: "applied" },
      ]);
    };

    await send("newer-device", "cash-newer", NOW - 50_000, newer);
    await send("older-device", "cash-older", NOW - 60_000, older);
    expect((await prefsRow())?.prefs_json["cashOnHand"]).toMatchObject({
      initialAmount: 700,
    });
    await send("newer-device", "cash-clear", NOW - 40_000, {
      cash: { clear: true, baseCreatedAt: NOW - 50_000 },
    });
    await send("older-device", "cash-older-retry", NOW - 30_000, older);

    const row = await prefsRow();
    expect(row).toBeDefined();
    expect(row?.prefs_json["cashOnHand"]).toBeUndefined();
  });

  it("20 пристроїв одночасно додають різні виключені операції в ще не створений рядок: жодної не загублено", async () => {
    if (!dockerAvailable) return;
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        push(`device-${i}`, [
          {
            key: `ex-${i}`,
            tsMs: NOW - 60_000 + i,
            delta: { excluded: { add: [`tx-${i}`], remove: [] } },
          },
        ]),
      ),
    );

    expect(results.map((r) => r.status)).toEqual(Array(20).fill(200));
    expect(
      results.flatMap((r) => r.body.results ?? []).map((r) => r.status),
    ).toEqual(Array(20).fill("applied"));
    const row = await prefsRow();
    expect([...row!.excluded_stat_tx_ids].sort()).toEqual(
      Array.from({ length: 20 }, (_, i) => `tx-${i}`).sort(),
    );
  });

  it.each([1, 2, 3])(
    "LWW плану за годинником пристрою при паралельному прибутті (seed %i): виграє найпізніша мітка",
    async (seed) => {
      if (!dockerAvailable) return;
      const edits = Array.from({ length: 10 }, (_, i) => ({
        device: `device-${i}`,
        key: `plan-${seed}-${i}`,
        tsMs: NOW - 120_000 + i * 1_000,
        income: i * 100,
      }));

      await Promise.all(
        shuffled(edits, seed).map((e) =>
          push(e.device, [
            {
              key: e.key,
              tsMs: e.tsMs,
              delta: {
                scalars: {
                  monthlyPlanJson: JSON.stringify({ income: e.income }),
                },
              },
            },
          ]),
        ),
      );

      expect((await prefsRow())!.monthly_plan_json).toEqual({ income: 900 });
    },
  );

  it("той самий оп (ключ) 10 разів паралельно: у журналі один запис, поправка готівки одна", async () => {
    if (!dockerAvailable) return;
    const created = NOW - 300_000;
    await push("device-a", [
      {
        key: "cash-create",
        tsMs: created,
        delta: {
          cash: { create: { initialAmount: 1_000, createdAt: created } },
        },
      },
    ]);
    const adj = {
      key: "cash-adj-1",
      tsMs: NOW - 200_000,
      delta: {
        cash: {
          baseCreatedAt: created,
          adjustmentsAdd: [{ id: "adj-1", amount: -250, at: NOW - 200_000 }],
        },
      },
    };

    const results = await Promise.all(
      Array.from({ length: 10 }, () => push("device-b", [adj])),
    );

    expect(results.every((r) => r.status === 200)).toBe(true);
    const log = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM sync_op_log
        WHERE user_id = $1 AND idempotency_key = 'cash-adj-1'`,
      [USER],
    );
    expect(log.rows[0]!.n).toBe(1);
    const cash = (await prefsRow())!.prefs_json["cashOnHand"] as {
      adjustments: { id: string }[];
    };
    expect(cash.adjustments.map((a) => a.id)).toEqual(["adj-1"]);
  });

  it("increment для finyk_prefs відхиляється стабільно навіть при паралельному прибутті", async () => {
    if (!dockerAvailable) return;
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        push(`device-${i}`, [
          {
            key: `inc-${i}`,
            tsMs: NOW - 10_000,
            op: "increment",
            delta: { excluded: { add: [`inc-${i}`], remove: [] } },
          },
        ]),
      ),
    );

    expect(results.every((r) => r.status === 200)).toBe(true);
    for (const r of results) {
      expect(r.body.results?.[0]).toMatchObject({
        status: "rejected",
        reason: "op_not_supported",
      });
    }
    expect(await prefsRow()).toBeUndefined();
  });

  it("тіло на межі 256 КБ: трохи менше застосовується, трохи більше дає 400 без запису", async () => {
    if (!dockerAvailable) return;
    const rules = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: `rule-${i}`,
        kind: "expense",
        merchantKey: `merchant-${i}`,
        categoryId: "food",
        label: "x".repeat(60),
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      }));
    const sizeOf = (n: number) =>
      JSON.stringify({
        user_id: USER,
        prefs_delta: { v: 2, rules: { upsert: rules(n), remove: [] } },
      }).length;
    let n = 1;
    while (sizeOf(n + 1) <= 256 * 1024) n += 1;

    const over = await push("device-a", [
      {
        key: "big-over",
        tsMs: NOW - 5_000,
        delta: { rules: { upsert: rules(n + 1), remove: [] } },
      },
    ]);
    expect(over.status).toBe(400);
    expect(await prefsRow()).toBeUndefined();

    const t0 = performance.now();
    const under = await push("device-a", [
      {
        key: "big-under",
        tsMs: NOW - 4_000,
        delta: { rules: { upsert: rules(n), remove: [] } },
      },
    ]);
    expect(performance.now() - t0).toBeLessThan(15_000);
    expect(under.status).toBe(200);
    expect(under.body.results?.[0]?.status).toBe("applied");
    expect(
      ((await prefsRow())!.prefs_json["merchantRules"] as unknown[]).length,
    ).toBe(n);
  });
});
