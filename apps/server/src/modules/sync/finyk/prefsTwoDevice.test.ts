// Двопристроєвий сценарій P1 через СПРАВЖНІЙ шлях apply (`applyFinykPrefs` ->
// `applyFinykPrefsDelta` -> SQL) з in-memory клієнтом БД і журналом з
// origin-фільтром (як `selectPullPage`: `finyk_prefs` повертається й автору).
// Клієнтська половина - ті самі функції, що в `applyPullFinykPrefs`.
import type { PoolClient } from "pg";
import { describe, expect, it } from "vitest";

import {
  applyPrefsDeltaToColumns,
  columnsFromRow,
  columnsToLike,
  computePrefsDelta,
  FINYK_PREFS_MERGED_FIELD,
  resolvePulledPrefs,
  type PendingPrefsOp,
  type PrefsColumns,
} from "@sergeant/finyk-domain/domain/prefsDelta";

import type { SyncV2Op } from "../../../http/schemas.js";
import { applyFinykPrefs } from "./applySync.js";

interface DbRow {
  prefs_json: Record<string, unknown>;
  monthly_plan_json: unknown;
  show_balance: boolean;
  excluded_stat_tx_ids: unknown;
  dismissed_recurring: unknown;
  updated_at: Date;
}

function fakeDb() {
  let row: DbRow | undefined;
  const client = {
    query: async (sql: string, p: unknown[] = []) => {
      if (/^\s*SELECT/i.test(sql))
        return { rows: row ? [structuredClone(row)] : [] };
      const j = (v: unknown) => JSON.parse(String(v)) as unknown;
      if (/^\s*INSERT/i.test(sql)) {
        row = {
          prefs_json: j(p[1]) as Record<string, unknown>,
          monthly_plan_json: j(p[2]),
          show_balance: p[3] as boolean,
          excluded_stat_tx_ids: j(p[4]),
          dismissed_recurring: j(p[5]),
          updated_at: p[6] as Date,
        };
        return { rows: [] };
      }
      if (/^\s*UPDATE/i.test(sql) && row) {
        row = {
          prefs_json: j(p[0]) as Record<string, unknown>,
          monthly_plan_json: j(p[1]),
          show_balance: p[2] as boolean,
          excluded_stat_tx_ids: j(p[3]),
          dismissed_recurring: j(p[4]),
          updated_at: new Date(
            Math.max(row.updated_at.getTime(), (p[5] as Date).getTime()),
          ),
        };
      }
      return { rows: [] };
    },
  } as unknown as PoolClient;
  return { client, get: () => row };
}

const USER = "u1";
let seq = 0;

interface Device {
  name: string;
  cols: PrefsColumns;
  outbox: {
    key: string;
    ts: number;
    delta: ReturnType<typeof computePrefsDelta>;
  }[];
  cursor: number;
}

function setup() {
  const db = fakeDb();
  const log: { id: number; origin: string; row: Record<string, unknown> }[] =
    [];
  const base: PrefsColumns = {
    prefsJson: '{"merchantRules":[]}',
    monthlyPlanJson: '{"income":0}',
    showBalance: true,
    excluded: [],
    dismissed: [],
  };
  const dev = (name: string): Device => ({
    name,
    cols: base,
    outbox: [],
    cursor: 0,
  });
  const edit = (d: Device, next: PrefsColumns, ts: number) => {
    const delta = computePrefsDelta(columnsToLike(d.cols), columnsToLike(next));
    d.cols = next;
    d.outbox.push({ key: `k${seq++}`, ts, delta });
  };
  const push = async (d: Device) => {
    while (d.outbox.length) {
      const o = d.outbox.shift()!;
      const op = {
        table: "finyk_prefs",
        op: "update",
        client_ts: new Date(o.ts).toISOString(),
        idempotency_key: o.key,
        row: { user_id: USER, prefs_delta: o.delta },
      } as unknown as SyncV2Op;
      const res = await applyFinykPrefs(db.client, op, USER, new Date(o.ts), {
        originDeviceId: d.name,
      });
      expect(res.status).toBe("applied");
      log.push({ id: log.length + 1, origin: d.name, row: op.row });
    }
  };
  const pull = (d: Device) => {
    for (const e of log) {
      if (e.id <= d.cursor) continue;
      d.cursor = e.id;
      // Виняток для finyk_prefs: власний запис повертається автору.
      if (typeof e.row[FINYK_PREFS_MERGED_FIELD] !== "string") continue;
      const pending: PendingPrefsOp[] = d.outbox.map((o) => ({
        key: o.key,
        row: { prefs_delta: o.delta },
      }));
      d.cols = resolvePulledPrefs(columnsFromRow(e.row), pending);
    }
  };
  return { db, dev, edit, push, pull, base };
}

it.each([true, false])(
  "незалежні поля плану переживають офлайн-правку (A першим: %s)",
  async (aFirst) => {
    const { db, dev, edit, push, pull, base } = setup();
    const a = dev("A");
    const b = dev("B");
    const plan = { income: "10240.75", expense: "9250.25", savings: "990.5" };
    const cols = (patch: Partial<typeof plan>) => ({
      ...base,
      monthlyPlanJson: JSON.stringify({ ...plan, ...patch }),
    });
    edit(a, cols({}), 50);
    await push(a);
    pull(b);
    edit(a, cols({ income: "11000.35" }), 100);
    edit(b, cols({ expense: "8012.75", savings: "" }), 200);
    const [first, second] = aFirst ? ([a, b] as const) : ([b, a] as const);
    await push(first);
    pull(second);
    const expected = { income: "11000.35", expense: "8012.75", savings: "" };
    expect(JSON.parse(second.cols.monthlyPlanJson)).toEqual(expected);
    await push(second);
    pull(a);
    pull(b);
    expect(db.get()!.monthly_plan_json).toEqual(expected);
    for (const device of [a, b])
      expect(JSON.parse(device.cols.monthlyPlanJson)).toEqual(expected);
  },
);

describe("P1: два пристрої через справжній apply", () => {
  it("контрприклад перевіряльника: план 1000 (ts=100) і 2000 (ts=200) -> усі троє збігаються", async () => {
    const { db, dev, edit, push, pull, base } = setup();
    const A = dev("A");
    const B = dev("B");
    edit(A, { ...base, monthlyPlanJson: '{"income":1000}' }, 100);
    edit(B, { ...base, monthlyPlanJson: '{"income":2000}' }, 200);
    await push(A);
    await push(B);
    pull(A);
    pull(B);
    const srv = db.get()!.monthly_plan_json;
    expect(srv).toEqual({ income: 2000 });
    expect(JSON.parse(A.cols.monthlyPlanJson)).toEqual(srv);
    expect(JSON.parse(B.cols.monthlyPlanJson)).toEqual(srv);
  });

  it("B тягне A до свого пушу: його неспушена правка не губиться, а після пушу збігаються", async () => {
    const { db, dev, edit, push, pull, base } = setup();
    const A = dev("A");
    const B = dev("B");
    edit(A, { ...base, monthlyPlanJson: '{"income":1000}' }, 100);
    await push(A);
    edit(B, { ...base, monthlyPlanJson: '{"income":2000}' }, 200);
    pull(B); // знімок A + неспушена дельта B
    expect(JSON.parse(B.cols.monthlyPlanJson)).toEqual({ income: 2000 });
    await push(B);
    pull(A);
    pull(B);
    expect(db.get()!.monthly_plan_json).toEqual({ income: 2000 });
    expect(JSON.parse(A.cols.monthlyPlanJson)).toEqual({ income: 2000 });
    expect(JSON.parse(B.cols.monthlyPlanJson)).toEqual({ income: 2000 });
  });

  it("рахунок готівки: видалення A і правка суми B -> збіжність без воскресіння поправки", async () => {
    const { db, dev, edit, push, pull } = setup();
    const cash = {
      initialAmount: 5000,
      createdAt: 1,
      adjustments: [{ id: "a1", amount: 300, at: 2 }],
      countAsExpenseTxIds: [],
      preferForManual: false,
    };
    const withCash: PrefsColumns = {
      prefsJson: JSON.stringify({ merchantRules: [], cashOnHand: cash }),
      monthlyPlanJson: "{}",
      showBalance: true,
      excluded: [],
      dismissed: [],
    };
    const A = dev("A");
    const B = dev("B");
    A.cols = withCash;
    B.cols = withCash;
    edit(A, { ...withCash, prefsJson: '{"merchantRules":[]}' }, 100);
    edit(
      B,
      {
        ...withCash,
        prefsJson: JSON.stringify({
          merchantRules: [],
          cashOnHand: { ...cash, initialAmount: 7000 },
        }),
      },
      200,
    );
    await push(A);
    await push(B);
    pull(A);
    pull(B);
    const srv = JSON.stringify(db.get()!.prefs_json["cashOnHand"] ?? null);
    for (const d of [A, B])
      expect(
        JSON.stringify(JSON.parse(d.cols.prefsJson).cashOnHand ?? null),
      ).toBe(srv);
  });

  it("серверна відповідь не віддає `_sync` у рядку журналу", async () => {
    const { dev, edit, push, base } = setup();
    const A = dev("A");
    edit(A, { ...base, showBalance: false }, 100);
    await push(A);
    // прямий доступ до журналу через повторний apply: рядок опа переписано
    const op = {
      table: "finyk_prefs",
      op: "update",
      client_ts: new Date(200).toISOString(),
      idempotency_key: "kx",
      row: {
        user_id: USER,
        prefs_delta: { v: 2, scalars: { showBalance: true } },
      },
    } as unknown as SyncV2Op;
    const db2 = fakeDb();
    await applyFinykPrefs(db2.client, op, USER, new Date(200), {
      originDeviceId: "A",
    });
    expect(String(op.row["prefs_json"])).not.toContain("_sync");
    expect(op.row[FINYK_PREFS_MERGED_FIELD]).toBe("kx");
    // ефективна дельта накладається на клієнтський стан так само, як на серверний
    expect(
      applyPrefsDeltaToColumns(
        {
          prefsJson: "{}",
          monthlyPlanJson: "{}",
          showBalance: false,
          excluded: [],
          dismissed: [],
        },
        op.row["prefs_delta"] as never,
      ).showBalance,
    ).toBe(true);
  });
});
