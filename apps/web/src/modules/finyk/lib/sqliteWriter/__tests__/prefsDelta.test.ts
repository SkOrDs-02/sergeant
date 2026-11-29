// P1 (аудит): finyk_prefs зливається по полях. Клієнтська половина: діф дає
// дельту `prev → next`, адаптер кладе її в outbox ПОРЯД із повним знімком
// (сумісність зі старим сервером), pull накладає вирішену сервером дельту на
// локальні колонки, а не замінює рядок. Серверна половина (мітки, LWW,
// порядок прибуття) має власні тести в `apps/server/.../finyk/prefsMerge.test.ts`.
import type { SyncV2PullOp } from "@sergeant/api-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../../core/syncEngine/enqueueOutboxUpsert.js", () => ({
  enqueueOutboxUpsert: vi.fn().mockResolvedValue({ id: 1, inserted: true }),
}));
import { enqueueOutboxUpsert } from "../../../../../core/syncEngine/enqueueOutboxUpsert.js";

import { applyPullOp } from "../../../../../core/syncEngine/applyPullOp.js";
import { applyFinykDualWriteOps } from "../adapter.js";
import {
  diffFinykDualWriteOps,
  EMPTY_FINYK_STATE,
  type FinykDualWriteState,
  type FinykPrefsSnapshot,
} from "../diff.js";
import {
  applyPrefsDeltaToColumns,
  computePrefsDelta,
  type FinykPrefsDelta,
  type PrefsColumns,
} from "../prefsDelta.js";
import { createTestSqlite, type TestSqliteHandle } from "./testSqlite.js";

const USER = "u-1";
const T0 = "2026-11-29T10:00:00.000Z";

const rule = (id: string, key: string) => ({
  id,
  kind: "expense" as const,
  merchantKey: key,
  categoryId: "food",
  label: key,
  createdAt: T0,
  updatedAt: T0,
});

const cash = (adjustments: { id: string; amount: number; at: number }[]) => ({
  initialAmount: 10000,
  createdAt: 1,
  adjustments,
  countAsExpenseTxIds: [] as string[],
  preferForManual: false,
});

function prefs(over: {
  rules?: ReturnType<typeof rule>[];
  cash?: ReturnType<typeof cash> | null;
  showBalance?: boolean;
  excluded?: string[];
  dismissed?: string[];
  plan?: string;
}): FinykPrefsSnapshot {
  return {
    monthlyPlanJson: over.plan ?? "{}",
    showBalance: over.showBalance ?? true,
    excludedStatTxIdsJson: JSON.stringify(over.excluded ?? []),
    dismissedRecurringJson: JSON.stringify(over.dismissed ?? []),
    prefsJson: JSON.stringify({
      merchantRules: over.rules ?? [],
      ...(over.cash ? { cashOnHand: over.cash } : {}),
    }),
  };
}

describe("computePrefsDelta", () => {
  it("несе лише змінене: тумблер порожнього клієнта не містить правил/готівки/плану", () => {
    const empty = prefs({});
    const toggled = prefs({ showBalance: false });
    expect(computePrefsDelta(empty, toggled)).toEqual({
      v: 1,
      scalars: { showBalance: false },
    });
  });

  it("поправка готівки = лише нова поправка, не весь рахунок", () => {
    const a = prefs({ cash: cash([{ id: "a0", amount: 1, at: 1 }]) });
    const b = prefs({
      cash: cash([
        { id: "a0", amount: 1, at: 1 },
        { id: "a1", amount: -300, at: 2 },
      ]),
    });
    expect(computePrefsDelta(a, b)).toEqual({
      v: 1,
      cash: { adjustmentsAdd: [{ id: "a1", amount: -300, at: 2 }] },
    });
  });

  it("правила: upsert нового/зміненого й remove за id; множини add/remove", () => {
    const a = prefs({
      rules: [rule("r1", "a"), rule("r2", "b")],
      excluded: ["t1"],
      dismissed: ["n"],
    });
    const b = prefs({
      rules: [{ ...rule("r2", "b"), categoryId: "cafe" }, rule("r3", "c")],
      excluded: ["t2"],
      dismissed: ["n"],
    });
    const d = computePrefsDelta(a, b);
    expect(d.rules?.remove).toEqual(["r1"]);
    expect(d.rules?.upsert.map((r) => r.id)).toEqual(["r2", "r3"]);
    expect(d.excluded).toEqual({ add: ["t2"], remove: ["t1"] });
    expect(d.dismissed).toBeUndefined();
  });

  it("видалення рахунку готівки = clear; створення = set + поправки", () => {
    const withCash = prefs({ cash: cash([]) });
    expect(computePrefsDelta(withCash, prefs({})).cash).toEqual({
      clear: true,
    });
    expect(computePrefsDelta(prefs({}), withCash).cash).toEqual({
      set: { initialAmount: 10000, createdAt: 1 },
    });
  });

  it("нічого не змінилось → порожня дельта", () => {
    expect(computePrefsDelta(prefs({}), prefs({}))).toEqual({ v: 1 });
  });
});

describe("applyPrefsDeltaToColumns: збіжність двох пристроїв", () => {
  const base = (): PrefsColumns => ({
    prefsJson: JSON.stringify({
      merchantRules: [rule("r1", "a")],
      cashOnHand: cash([{ id: "a0", amount: 1, at: 1 }]),
    }),
    monthlyPlanJson: "{}",
    showBalance: true,
    excluded: [],
    dismissed: [],
  });
  const phone: FinykPrefsDelta = {
    v: 1,
    cash: { adjustmentsAdd: [{ id: "adj_phone", amount: -300, at: 5 }] },
  };
  const laptop: FinykPrefsDelta = {
    v: 1,
    excluded: { add: ["tx_1"], remove: [] },
  };

  it("обидва порядки дають однаковий стан із обома змінами", () => {
    const ab = applyPrefsDeltaToColumns(
      applyPrefsDeltaToColumns(base(), phone),
      laptop,
    );
    const ba = applyPrefsDeltaToColumns(
      applyPrefsDeltaToColumns(base(), laptop),
      phone,
    );
    expect(ab).toEqual(ba);
    expect(ab.excluded).toEqual(["tx_1"]);
    const c = JSON.parse(ab.prefsJson).cashOnHand;
    expect(c.adjustments.map((a: { id: string }) => a.id)).toEqual([
      "a0",
      "adj_phone",
    ]);
  });

  it("видалення правила й додавання іншого: обидві дії", () => {
    const out = applyPrefsDeltaToColumns(
      applyPrefsDeltaToColumns(base(), {
        v: 1,
        rules: { upsert: [], remove: ["r1"] },
      }),
      { v: 1, rules: { upsert: [rule("r9", "z")], remove: [] } },
    );
    expect(
      JSON.parse(out.prefsJson).merchantRules.map((r: { id: string }) => r.id),
    ).toEqual(["r9"]);
  });

  it("ідемпотентність: повторне застосування не дублює поправку", () => {
    const once = applyPrefsDeltaToColumns(base(), phone);
    expect(applyPrefsDeltaToColumns(once, phone)).toEqual(once);
  });
});

describe("диф → outbox (сумісність зі старим сервером)", () => {
  let handle: TestSqliteHandle;
  beforeEach(async () => {
    handle = await createTestSqlite();
    vi.mocked(enqueueOutboxUpsert).mockClear();
  });
  afterEach(() => handle.close());

  const run = async (ops: ReturnType<typeof diffFinykDualWriteOps>) => {
    await applyFinykDualWriteOps(handle.client, ops, {
      userId: USER,
      clientTs: T0,
    });
    await Promise.resolve();
    await Promise.resolve();
    return vi.mocked(enqueueOutboxUpsert).mock.calls[0]![1].row;
  };

  it("оп із дельтою несе і повні колонки, і prefs_delta", async () => {
    const prev: FinykDualWriteState = {
      ...EMPTY_FINYK_STATE,
      prefs: prefs({ rules: [rule("r1", "a")] }),
    };
    const next: FinykDualWriteState = {
      ...EMPTY_FINYK_STATE,
      prefs: prefs({ rules: [rule("r1", "a")], showBalance: false }),
    };
    const row = await run(diffFinykDualWriteOps(prev, next));
    expect(row).toMatchObject({
      user_id: USER,
      show_balance: 0,
      prefs_delta: { v: 1, scalars: { showBalance: false } },
    });
    // Повний знімок лишається: старий сервер ігнорує невідомий ключ.
    expect(JSON.parse(String(row["prefs_json"])).merchantRules).toHaveLength(1);
  });

  it("без бази prev (перший запис) ключа prefs_delta немає: поведінка як раніше", async () => {
    const next: FinykDualWriteState = {
      ...EMPTY_FINYK_STATE,
      prefs: prefs({ showBalance: false }),
    };
    const row = await run(diffFinykDualWriteOps(EMPTY_FINYK_STATE, next));
    expect(row).not.toHaveProperty("prefs_delta");
  });
});

describe("pull: finyk_prefs із prefs_delta", () => {
  let handle: TestSqliteHandle;
  beforeEach(async () => {
    handle = await createTestSqlite();
    vi.mocked(enqueueOutboxUpsert).mockClear();
  });
  afterEach(() => handle.close());

  const pull = (row: Record<string, unknown>, ts: string): SyncV2PullOp =>
    ({
      id: 1,
      table: "finyk_prefs",
      op: "update",
      row: { user_id: USER, ...row },
      client_ts: ts,
      origin_device_id: "device-b",
    }) as unknown as SyncV2PullOp;

  const local = async () =>
    (
      await handle.client.all<{
        prefs_json: string;
        show_balance: number;
        excluded_stat_tx_ids_json: string;
        updated_at: string;
      }>(
        `SELECT prefs_json, show_balance, excluded_stat_tx_ids_json, updated_at
           FROM finyk_prefs WHERE user_id = ?`,
        [USER],
      )
    )[0]!;

  it("чужа дельта НЕ стирає локальну готівку, а повний рядок старого шляху стирає (регресія до фіксу)", async () => {
    await applyFinykDualWriteOps(
      handle.client,
      [
        {
          kind: "prefs-upsert",
          prefs: prefs({ cash: cash([{ id: "phone", amount: -300, at: 5 }]) }),
        },
      ],
      { userId: USER, clientTs: "2026-11-29T10:00:00.000Z" },
    );

    // Ноутбук о 10:05 виключив операцію. Його ЗЛИТИЙ знімок без нашої
    // готівки (сервер ще не бачив нашого опа) + вирішена дельта.
    const laptopRow = {
      prefs_json: JSON.stringify({ merchantRules: [] }),
      monthly_plan_json: "{}",
      show_balance: 1,
      excluded_stat_tx_ids_json: '["tx_1"]',
      dismissed_recurring_json: "[]",
      prefs_delta: { v: 1, excluded: { add: ["tx_1"], remove: [] } },
    };
    const outcome = await applyPullOp(
      handle.client,
      pull(laptopRow, "2026-11-29T10:05:00.000Z"),
      USER,
      "device-a",
    );
    expect(outcome).toBe("applied");
    const row = await local();
    expect(JSON.parse(row.excluded_stat_tx_ids_json)).toEqual(["tx_1"]);
    expect(JSON.parse(row.prefs_json).cashOnHand.adjustments).toEqual([
      { id: "phone", amount: -300, at: 5 },
    ]);
    expect(row.updated_at).toBe("2026-11-29T10:05:00.000Z");

    // Той самий рядок БЕЗ дельти (старий клієнт) - рядкова заміна, як раніше.
    const { prefs_delta: _drop, ...legacy } = laptopRow;
    void _drop;
    await applyPullOp(
      handle.client,
      pull(legacy, "2026-11-29T10:06:00.000Z"),
      USER,
      "device-a",
    );
    expect(JSON.parse((await local()).prefs_json).cashOnHand).toBeUndefined();
  });

  it("без локального рядка базою береться злитий знімок із опа", async () => {
    const outcome = await applyPullOp(
      handle.client,
      pull(
        {
          prefs_json: JSON.stringify({ merchantRules: [rule("r1", "a")] }),
          monthly_plan_json: '{"income":1}',
          show_balance: 0,
          excluded_stat_tx_ids_json: '["x"]',
          dismissed_recurring_json: "[]",
          prefs_delta: { v: 1, excluded: { add: ["x"], remove: [] } },
        },
        T0,
      ),
      USER,
      "device-a",
    );
    expect(outcome).toBe("applied");
    const row = await local();
    expect(row.show_balance).toBe(0);
    expect(JSON.parse(row.excluded_stat_tx_ids_json)).toEqual(["x"]);
    expect(JSON.parse(row.prefs_json).merchantRules).toHaveLength(1);
  });

  it("власний оп пристрою пропускається, повторний pull ідемпотентний", async () => {
    const op = pull(
      {
        prefs_json: "{}",
        prefs_delta: { v: 1, excluded: { add: ["x"], remove: [] } },
      },
      T0,
    );
    expect(await applyPullOp(handle.client, op, USER, "device-b")).toBe(
      "skipped",
    );
    await applyPullOp(handle.client, op, USER, "device-a");
    await applyPullOp(handle.client, op, USER, "device-a");
    expect(JSON.parse((await local()).excluded_stat_tx_ids_json)).toEqual([
      "x",
    ]);
  });
});
