/**
 * Плани харчування (`nutrition_plans`, міграція 180) і дельти води в dual-write:
 * diff -> адаптер (реальний SQLite) -> sync-outbox -> pull-apply -> читач кешу.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../../core/syncEngine/enqueueOutboxUpsert.js", () => ({
  enqueueOutboxUpsert: vi.fn().mockResolvedValue({ id: 1, inserted: true }),
}));
import { enqueueOutboxUpsert } from "../../../../../core/syncEngine/enqueueOutboxUpsert.js";

import type { SyncV2PullOp } from "@sergeant/api-client";
import { applyPullOp } from "../../../../../core/syncEngine/applyPullOp.js";
import { applyNutritionDualWriteOps } from "../index.js";
import {
  EMPTY_NUTRITION_DUAL_WRITE_STATE,
  diffNutritionDualWriteOps,
  type NutritionDualWriteState,
} from "../diff.js";
import {
  clearNutritionSqliteCache,
  refreshNutritionSqliteState,
} from "../../sqliteReader.js";
import { createTestSqlite, type TestSqliteHandle } from "./testSqlite.js";

const UID = "user-plans";
const T1 = "2026-11-29T10:00:00.000Z";
const T2 = "2026-11-29T11:00:00.000Z";
const enqueueMock = vi.mocked(enqueueOutboxUpsert);

let handle: TestSqliteHandle;
beforeEach(async () => {
  handle = await createTestSqlite();
  enqueueMock.mockClear();
  clearNutritionSqliteCache();
});
afterEach(() => {
  handle.close();
});

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

const dayDoc = JSON.stringify({
  plan: { meals: [{ name: "Омлет" }], totalKcal: 400 },
  savedAt: 1_700_000_000_000,
});

function withPlans(
  plans: NutritionDualWriteState["plans"],
): NutritionDualWriteState {
  return plans === undefined
    ? { ...EMPTY_NUTRITION_DUAL_WRITE_STATE }
    : { ...EMPTY_NUTRITION_DUAL_WRITE_STATE, plans };
}

describe("diff: plan-set", () => {
  it("порожній -> план дає один plan-set з ключем дня", () => {
    const ops = diffNutritionDualWriteOps(
      EMPTY_NUTRITION_DUAL_WRITE_STATE,
      withPlans([{ kind: "day", planKey: "2026-11-29", dataJson: dayDoc }]),
    );
    expect(ops).toEqual([
      {
        kind: "plan-set",
        plan: { kind: "day", planKey: "2026-11-29", dataJson: dayDoc },
      },
    ]);
  });

  it("без змін або без поля plans - нічого", () => {
    const same = withPlans([
      { kind: "day", planKey: "2026-11-29", dataJson: dayDoc },
    ]);
    expect(diffNutritionDualWriteOps(same, same)).toEqual([]);
    expect(
      diffNutritionDualWriteOps(same, {
        ...same,
        plans: [...(same.plans ?? [])],
      }),
    ).toEqual([]);
    expect(
      diffNutritionDualWriteOps(same, EMPTY_NUTRITION_DUAL_WRITE_STATE),
    ).toEqual([]);
  });

  it("зміна лише ключа або лише документа - окремий оп; kind-и незалежні", () => {
    const prev = withPlans([
      { kind: "day", planKey: "2026-11-29", dataJson: dayDoc },
      {
        kind: "week",
        planKey: "2026-11-23",
        dataJson: '{"plan":null,"raw":"a"}',
      },
    ]);
    const next = withPlans([
      { kind: "day", planKey: "2026-11-30", dataJson: dayDoc },
      {
        kind: "week",
        planKey: "2026-11-23",
        dataJson: '{"plan":null,"raw":"a"}',
      },
    ]);
    const ops = diffNutritionDualWriteOps(prev, next);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ kind: "plan-set", plan: { kind: "day" } });
  });
});

describe("diff: water-log-set з дельтою", () => {
  const base = EMPTY_NUTRITION_DUAL_WRITE_STATE;

  it("підказка дає deltaMl, абсолютний підсумок лишається", () => {
    const ops = diffNutritionDualWriteOps(
      { ...base, waterLog: { "2026-11-29": 250 } },
      {
        ...base,
        waterLog: { "2026-11-29": 500 },
        waterDeltas: { "2026-11-29": 250 },
      },
    );
    expect(ops).toEqual([
      {
        kind: "water-log-set",
        dateKey: "2026-11-29",
        volumeMl: 500,
        deltaMl: 250,
      },
    ]);
  });

  it("підказка, що не збігається з диффом кешу, дає явний set без deltaMl", () => {
    // гейт відкинув попередню склянку / кеш відстав: Δ(250) ≠ 500 - 0
    const ops = diffNutritionDualWriteOps(
      { ...base, waterLog: {} },
      {
        ...base,
        waterLog: { "2026-11-29": 500 },
        waterDeltas: { "2026-11-29": 250 },
      },
    );
    expect(ops).toEqual([
      { kind: "water-log-set", dateKey: "2026-11-29", volumeMl: 500 },
    ]);
  });

  it("без підказки - явний set без deltaMl; день без зміни підказку ігнорує", () => {
    const ops = diffNutritionDualWriteOps(
      { ...base, waterLog: { "2026-11-29": 500, "2026-11-28": 100 } },
      {
        ...base,
        waterLog: { "2026-11-29": 500, "2026-11-28": 0 },
        waterDeltas: { "2026-11-29": 250 },
      },
    );
    expect(ops).toEqual([
      { kind: "water-log-set", dateKey: "2026-11-28", volumeMl: 0 },
    ]);
  });
});

describe("адаптер: plan-set", () => {
  it("пише рядок у SQLite, кладе в outbox рядок із data_json і plan_key", async () => {
    await applyNutritionDualWriteOps(
      handle.client,
      [
        {
          kind: "plan-set",
          plan: { kind: "day", planKey: "2026-11-29", dataJson: dayDoc },
        },
      ],
      { userId: UID, clientTs: T1 },
    );
    await flush();
    const rows = await handle.client.all<Record<string, unknown>>(
      "SELECT kind, plan_key, data_json, updated_at FROM nutrition_plans WHERE user_id = ?",
      [UID],
    );
    expect(rows).toEqual([
      {
        kind: "day",
        plan_key: "2026-11-29",
        data_json: dayDoc,
        updated_at: T1,
      },
    ]);
    const call = enqueueMock.mock.calls.find(
      ([, i]) => i.table === "nutrition_plans",
    );
    expect(call?.[1].op).toBe("insert");
    expect(call?.[1].row).toEqual({
      user_id: UID,
      kind: "day",
      plan_key: "2026-11-29",
      data_json: dayDoc,
    });
  });

  it("clientTs плану (перенесення з легасі) іде в SQLite і outbox замість «зараз»", async () => {
    await applyNutritionDualWriteOps(
      handle.client,
      [
        {
          kind: "plan-set",
          plan: {
            kind: "day",
            planKey: "2026-10-01",
            dataJson: dayDoc,
            clientTs: "2026-10-01T09:00:00.000Z",
          },
        },
      ],
      { userId: UID, clientTs: T2 },
    );
    await flush();
    const rows = await handle.client.all<{ updated_at: string }>(
      "SELECT updated_at FROM nutrition_plans WHERE user_id = ?",
      [UID],
    );
    expect(rows[0]?.updated_at).toBe("2026-10-01T09:00:00.000Z");
    const call = enqueueMock.mock.calls.find(
      ([, i]) => i.table === "nutrition_plans",
    );
    expect(call?.[1].clientTs).toBe("2026-10-01T09:00:00.000Z");
  });

  it("локальний LWW: старіша мітка не перезаписує новіший план", async () => {
    const op = (savedAt: number) => ({
      kind: "plan-set" as const,
      plan: {
        kind: "week" as const,
        planKey: "2026-11-23",
        dataJson: JSON.stringify({ plan: null, raw: "r", savedAt }),
      },
    });
    await applyNutritionDualWriteOps(handle.client, [op(2)], {
      userId: UID,
      clientTs: T2,
    });
    await applyNutritionDualWriteOps(handle.client, [op(1)], {
      userId: UID,
      clientTs: T1,
    });
    const rows = await handle.client.all<{ data_json: string }>(
      "SELECT data_json FROM nutrition_plans WHERE user_id = ? AND kind = 'week'",
      [UID],
    );
    expect(JSON.parse(rows[0]!.data_json).savedAt).toBe(2);
  });

  it("читач кешу повертає обидва плани з ключами", async () => {
    await applyNutritionDualWriteOps(
      handle.client,
      [
        {
          kind: "plan-set",
          plan: { kind: "day", planKey: "2026-11-29", dataJson: dayDoc },
        },
        {
          kind: "plan-set",
          plan: {
            kind: "week",
            planKey: "2026-11-23",
            dataJson: '{"raw":"т"}',
          },
        },
      ],
      { userId: UID, clientTs: T1 },
    );
    const cache = await refreshNutritionSqliteState(handle.client, UID);
    expect(cache.plans.day).toEqual({
      planKey: "2026-11-29",
      dataJson: dayDoc,
    });
    expect(cache.plans.week).toEqual({
      planKey: "2026-11-23",
      dataJson: '{"raw":"т"}',
    });
  });
});

describe("адаптер: вода з дельтою", () => {
  it("локально пише абсолютне значення, в outbox - volume_ml + delta_ml", async () => {
    await applyNutritionDualWriteOps(
      handle.client,
      [
        {
          kind: "water-log-set",
          dateKey: "2026-11-29",
          volumeMl: 500,
          deltaMl: 250,
        },
      ],
      { userId: UID, clientTs: T1 },
    );
    await flush();
    const rows = await handle.client.all<Record<string, unknown>>(
      "SELECT volume_ml FROM nutrition_water_log WHERE user_id = ?",
      [UID],
    );
    expect(rows).toEqual([{ volume_ml: 500 }]);
    const call = enqueueMock.mock.calls.find(
      ([, i]) => i.table === "nutrition_water_log",
    );
    expect(call?.[1].row).toEqual({
      user_id: UID,
      date_key: "2026-11-29",
      volume_ml: 500,
      delta_ml: 250,
    });
  });

  it("явний set (без deltaMl) не несе delta_ml - сумісно зі старим сервером", async () => {
    await applyNutritionDualWriteOps(
      handle.client,
      [{ kind: "water-log-set", dateKey: "2026-11-29", volumeMl: 0 }],
      { userId: UID, clientTs: T1 },
    );
    await flush();
    const call = enqueueMock.mock.calls.find(
      ([, i]) => i.table === "nutrition_water_log",
    );
    expect(call?.[1].row).not.toHaveProperty("delta_ml");
  });
});

describe("pull-apply: чужий план і серверний підсумок води", () => {
  const pullOp = (
    table: string,
    row: Record<string, unknown>,
    clientTs: string,
    origin: string | null = "other-device",
  ): SyncV2PullOp =>
    ({
      id: 1,
      table,
      op: "insert",
      row,
      client_ts: clientTs,
      server_ts: clientTs,
      origin_device_id: origin,
    }) as SyncV2PullOp;

  it("план з іншого пристрою застосовується generic-гілкою з ключем дня", async () => {
    const outcome = await applyPullOp(
      handle.client,
      pullOp(
        "nutrition_plans",
        {
          user_id: UID,
          kind: "day",
          plan_key: "2026-11-29",
          data_json: dayDoc,
        },
        T1,
      ),
      UID,
      "this-device",
    );
    expect(outcome).toBe("applied");
    const cache = await refreshNutritionSqliteState(handle.client, UID);
    expect(cache.plans.day?.planKey).toBe("2026-11-29");
    expect(cache.plans.day?.dataJson).toBe(dayDoc);
  });

  it("старіший чужий план не перезаписує локальний новіший (LWW)", async () => {
    await applyNutritionDualWriteOps(
      handle.client,
      [
        {
          kind: "plan-set",
          plan: {
            kind: "day",
            planKey: "2026-11-29",
            dataJson: '{"plan":null}',
          },
        },
      ],
      { userId: UID, clientTs: T2 },
    );
    const outcome = await applyPullOp(
      handle.client,
      pullOp(
        "nutrition_plans",
        {
          user_id: UID,
          kind: "day",
          plan_key: "2026-11-28",
          data_json: dayDoc,
        },
        T1,
      ),
      UID,
      "this-device",
    );
    expect(outcome).toBe("skipped");
  });

  it("перенесений легасі-план (мітка savedAt) програв на сервері: план, що приїхав з сервера пізніше, застосовується поверх", async () => {
    // Перенесення пише локально й в outbox з міткою генерації (стара), сервер
    // відхилив його як lww_conflict; серверний план новішої мітки приходить pull-ом.
    await applyNutritionDualWriteOps(
      handle.client,
      [
        {
          kind: "plan-set",
          plan: {
            kind: "day",
            planKey: "2026-10-01",
            dataJson: '{"plan":{"meals":[{"name":"старе"}]},"savedAt":1}',
            clientTs: "2026-10-01T09:00:00.000Z",
          },
        },
      ],
      { userId: UID, clientTs: T2 },
    );
    const outcome = await applyPullOp(
      handle.client,
      pullOp(
        "nutrition_plans",
        {
          user_id: UID,
          kind: "day",
          plan_key: "2026-11-29",
          data_json: dayDoc,
        },
        T1,
      ),
      UID,
      "this-device",
    );
    expect(outcome).toBe("applied");
    const cache = await refreshNutritionSqliteState(handle.client, UID);
    expect(cache.plans.day?.dataJson).toBe(dayDoc);
  });

  it("серверний підсумок води (origin NULL, новіша мітка) виправляє локальну склянку автора", async () => {
    // Автор додав 250 мл локально (мітка T1), сервер злив з чужими 250 -> 500.
    await applyNutritionDualWriteOps(
      handle.client,
      [
        {
          kind: "water-log-set",
          dateKey: "2026-11-29",
          volumeMl: 250,
          deltaMl: 250,
        },
      ],
      { userId: UID, clientTs: T1 },
    );
    const outcome = await applyPullOp(
      handle.client,
      pullOp(
        "nutrition_water_log",
        { user_id: UID, date_key: "2026-11-29", volume_ml: 500 },
        T2,
        null,
      ),
      UID,
      "this-device",
    );
    expect(outcome).toBe("applied");
    const rows = await handle.client.all<{ volume_ml: number }>(
      "SELECT volume_ml FROM nutrition_water_log WHERE user_id = ?",
      [UID],
    );
    expect(rows[0]?.volume_ml).toBe(500);
  });

  it("(а) оп автора 250, його ж явний set 0 і серверний підсумок 0 з новою міткою: фінал 0", async () => {
    const day = "2026-11-29";
    const run = async (ops: SyncV2PullOp[]) => {
      for (const op of ops) {
        await applyPullOp(handle.client, op, UID, "this-device");
      }
    };
    // Інший пристрій (C) отримує журнал у порядку id.
    await run([
      pullOp(
        "nutrition_water_log",
        { user_id: UID, date_key: day, volume_ml: 250 },
        "2026-11-29T10:00:00.000Z",
      ),
      pullOp(
        "nutrition_water_log",
        { user_id: UID, date_key: day, volume_ml: 0 },
        "2026-11-29T10:00:01.000Z",
      ),
      pullOp(
        "nutrition_water_log",
        { user_id: UID, date_key: day, volume_ml: 0 },
        "2026-11-29T10:05:00.000Z",
        null,
      ),
    ]);
    const rows = await handle.client.all<{ volume_ml: number }>(
      "SELECT volume_ml FROM nutrition_water_log WHERE user_id = ?",
      [UID],
    );
    expect(rows[0]?.volume_ml).toBe(0);
  });
});
