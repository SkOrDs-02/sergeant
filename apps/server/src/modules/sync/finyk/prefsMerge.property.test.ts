// Властивості серверного злиття `finyk_prefs` на конкурентних опах: кілька
// пристроїв редагують ту саму базу, їхні дельти доходять до сервера в
// довільному порядку і з повторами. Оракул навмисно простий: видимий стан
// (без службових міток, масиви як множини) не залежить від порядку прибуття
// і від повторної доставки.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  columnsToLike,
  computePrefsDelta,
  emptyPrefsColumns,
  type FinykPrefsDelta,
  type PrefsColumns,
} from "@sergeant/finyk-domain/domain/prefsDelta";

import {
  deviceTag,
  mergeFinykPrefsDelta,
  stripMeta,
  type FinykPrefsState,
} from "./prefsMerge.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- довільний JSON prefs_json
type Any = Record<string, any>;

const ACTIONS = [
  "ruleUpsert",
  "ruleRemove",
  "exToggle",
  "dmToggle",
  "plan",
  "bal",
  "extra",
  "cashAmount",
  "cashAdj",
  "cashCount",
  "cashIgnored",
  "cashPrefer",
  "cashFlow",
  "cashClear",
  "cashRecreate",
] as const;
type Action = (typeof ACTIONS)[number];

const BASE_CASH_CREATED = 500;

function baseColumns(): PrefsColumns {
  const cols = emptyPrefsColumns();
  cols.prefsJson = JSON.stringify({
    merchantRules: [
      {
        id: "r1",
        kind: "expense",
        merchantKey: "m_r1",
        categoryId: "food",
        label: "L",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
    cashOnHand: {
      initialAmount: 10_000,
      createdAt: BASE_CASH_CREATED,
      adjustments: [{ id: "a0", amount: 100, at: BASE_CASH_CREATED }],
      countAsExpenseTxIds: ["w1"],
      preferForManual: false,
    },
  });
  cols.excluded = ["t1"];
  cols.dismissed = ["s1"];
  return cols;
}

/** Правка пристрою над спільною базою; `ts` це і мітка опа, і `Date.now()`. */
function edit(
  base: PrefsColumns,
  action: Action,
  device: number,
  ts: number,
  pick: number,
): PrefsColumns {
  const p: Any = JSON.parse(base.prefsJson);
  const next: PrefsColumns = {
    ...base,
    excluded: [...base.excluded],
    dismissed: [...base.dismissed],
  };
  const toggle = (list: string[], id: string) =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  const of = <T>(xs: readonly T[]): T => xs[pick % xs.length]!;
  const cash: Any | undefined = p["cashOnHand"];
  switch (action) {
    case "ruleUpsert": {
      const id = of(["r1", "r2", "r3"]);
      p["merchantRules"] = [
        ...(p["merchantRules"] as Any[]).filter((r) => r["id"] !== id),
        {
          id,
          kind: "expense",
          merchantKey: `m_${id}`,
          categoryId: of(["food", "cafe", "taxi", "fun", "home"]),
          label: `L${device}`,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: new Date(ts).toISOString(),
        },
      ];
      break;
    }
    case "ruleRemove":
      p["merchantRules"] = (p["merchantRules"] as Any[]).filter(
        (r) => r["id"] !== of(["r1", "r2"]),
      );
      break;
    case "exToggle":
      next.excluded = toggle(next.excluded, of(["t1", "t2", "t3"]));
      break;
    case "dmToggle":
      next.dismissed = toggle(next.dismissed, of(["s1", "s2"]));
      break;
    case "plan":
      next.monthlyPlanJson = JSON.stringify({ income: pick % 7 });
      break;
    case "bal":
      next.showBalance = !next.showBalance;
      break;
    case "extra":
      p["futureField"] = `${device}:${pick % 3}`;
      break;
    case "cashAmount":
      if (cash) cash["initialAmount"] = pick % 50_000;
      break;
    case "cashAdj":
      if (cash)
        cash["adjustments"] = [
          ...cash["adjustments"],
          { id: `D${device}-adj`, amount: (pick % 2000) - 1000, at: ts },
        ];
      break;
    case "cashCount":
      if (cash)
        cash["countAsExpenseTxIds"] = toggle(
          cash["countAsExpenseTxIds"],
          of(["w1", "w2"]),
        );
      break;
    case "cashIgnored":
      if (cash) cash["ignoredDepositTxIds"] = [of(["g1", "g2"])];
      break;
    case "cashPrefer":
      if (cash) cash["preferForManual"] = !cash["preferForManual"];
      break;
    case "cashFlow":
      if (cash)
        cash["flowOptions"] = {
          [of(["countDeposits", "countPartialReversals"])]: true,
        };
      break;
    case "cashClear":
      delete p["cashOnHand"];
      break;
    case "cashRecreate":
      p["cashOnHand"] = {
        initialAmount: pick % 9_000,
        // Ідентичність рахунку різна на кожному пристрої: збіг `createdAt` до
        // мілісекунди на двох пристроях окремо перевірено тестом нижче.
        createdAt: ts * 10 + device,
        adjustments: [],
        countAsExpenseTxIds: [],
        preferForManual: false,
      };
      break;
  }
  next.prefsJson = JSON.stringify(p);
  return next;
}

interface Op {
  delta: FinykPrefsDelta;
  ts: number;
  tag: string;
}

const EMPTY: FinykPrefsState = {
  prefs: {},
  monthlyPlanJson: "{}",
  showBalance: true,
  excluded: [],
  dismissed: [],
};

function serverBase(): { state: FinykPrefsState; cols: PrefsColumns } {
  const cols = baseColumns();
  const delta = computePrefsDelta(
    columnsToLike(emptyPrefsColumns()),
    columnsToLike(cols),
  );
  return { state: mergeFinykPrefsDelta(EMPTY, delta, 1, "seed").state, cols };
}

function applyAll(start: FinykPrefsState, ops: readonly Op[]): FinykPrefsState {
  return ops.reduce(
    (s, op) => mergeFinykPrefsDelta(s, op.delta, op.ts, op.tag).state,
    start,
  );
}

/** Масиви як множини: порядок прибуття не є розбіжністю стану. */
function canonical(v: unknown): unknown {
  if (Array.isArray(v))
    return v
      .map(canonical)
      .map((x) => JSON.stringify(x))
      .sort()
      .map((s) => JSON.parse(s) as unknown);
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.entries(v as Any)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([k, x]) => [k, canonical(x)]),
    );
  return v;
}

function visible(s: FinykPrefsState): string {
  return JSON.stringify(
    canonical({
      prefs: stripMeta(s.prefs),
      plan: s.monthlyPlanJson,
      bal: s.showBalance,
      ex: s.excluded,
      dm: s.dismissed,
    }),
  );
}

function permute<T>(xs: readonly T[], seed: number): T[] {
  let a = seed >>> 0 || 1;
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    a = Math.imul(a ^ (a >>> 13), 0x5bd1e995) >>> 0;
    const j = a % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

const concurrentOps = fc
  .array(
    fc.record({
      action: fc.constantFrom(...ACTIONS),
      // Вузький діапазон міток: рівні мітки різних пристроїв трапляються часто.
      ts: fc.integer({ min: 1_000, max: 1_004 }),
      pick: fc.nat({ max: 1_000 }),
    }),
    { minLength: 2, maxLength: 5 },
  )
  .map((edits) => {
    const { cols } = serverBase();
    return edits.map(({ action, ts, pick }, device): Op => ({
      delta: computePrefsDelta(
        columnsToLike(cols),
        columnsToLike(edit(cols, action, device, ts, pick)),
      ),
      ts,
      tag: deviceTag(`device-${device}`),
    }));
  });

const RUNS = Number(process.env["PREFS_PROP_RUNS"] ?? 400);

describe("злиття finyk_prefs: конкурентні опи кількох пристроїв", () => {
  it("окремі поля плану сходяться після доставки в різному порядку й повторів", () => {
    fc.assert(
      fc.property(
        fc.record({
          income: fc.nat(1_000_000),
          expense: fc.nat(1_000_000),
          savings: fc.nat(1_000_000),
        }),
        fc.nat(),
        fc.nat(),
        ({ income, expense, savings }, firstOrder, replayOrder) => {
          const initialIncome: Op = {
            delta: {
              v: 2,
              scalars: {
                monthlyPlanJson: JSON.stringify({ income }),
                planFields: ["income"],
              },
            },
            ts: 10,
            tag: deviceTag("phone"),
          };
          const expenseEdit: Op = {
            delta: {
              v: 2,
              scalars: {
                monthlyPlanJson: JSON.stringify({ income, expense }),
                planFields: ["expense"],
              },
            },
            ts: 20,
            tag: deviceTag("tablet"),
          };
          const removeIncomeAndSetSavings: Op = {
            delta: {
              v: 2,
              scalars: {
                monthlyPlanJson: JSON.stringify({ savings }),
                planFields: ["income", "savings"],
              },
            },
            ts: 30,
            tag: deviceTag("laptop"),
          };
          const edits = [initialIncome, expenseEdit, removeIncomeAndSetSavings];
          const expected = { expense, savings };
          const merged = applyAll(
            serverBase().state,
            permute(edits, firstOrder),
          );
          expect(JSON.parse(merged.monthlyPlanJson)).toEqual(expected);
          const replayed = applyAll(merged, permute(edits, replayOrder));
          expect(JSON.parse(replayed.monthlyPlanJson)).toEqual(expected);
        },
      ),
      { numRuns: RUNS },
    );
  });

  it("ефективна дельта плану передає лише прийняті поля", () => {
    const { state } = serverBase();
    const newer = mergeFinykPrefsDelta(
      state,
      {
        v: 2,
        scalars: { monthlyPlanJson: '{"income":900}', planFields: ["income"] },
      },
      30,
    ).state;
    const mixed: FinykPrefsDelta = {
      v: 2,
      scalars: {
        monthlyPlanJson: '{"income":100,"expense":200,"savings":500}',
        planFields: ["income", "expense"],
      },
    };
    const accepted = mergeFinykPrefsDelta(newer, mixed, 20);
    expect(accepted.effective.scalars).toEqual({
      monthlyPlanJson: mixed.scalars?.monthlyPlanJson,
      planFields: ["expense"],
    });
    expect(JSON.parse(accepted.state.monthlyPlanJson)).toEqual({
      income: 900,
      expense: 200,
    });
    const stale = mergeFinykPrefsDelta(accepted.state, mixed, 19);
    expect(stale.effective.scalars).toBeUndefined();
    expect(stale.state.monthlyPlanJson).toBe(accepted.state.monthlyPlanJson);
  });

  it("видимий стан не залежить від порядку прибуття опів", () => {
    fc.assert(
      fc.property(concurrentOps, fc.nat(), fc.nat(), (ops, s1, s2) => {
        const { state } = serverBase();
        const a = applyAll(state, permute(ops, s1));
        const b = applyAll(state, permute(ops, s2));
        expect(visible(b)).toBe(visible(a));
      }),
      { numRuns: RUNS },
    );
  });

  it("повторна доставка (усі опи ще раз, в іншому порядку) нічого не змінює", () => {
    fc.assert(
      fc.property(concurrentOps, fc.nat(), (ops, s) => {
        const { state } = serverBase();
        const once = applyAll(state, ops);
        const twice = applyAll(once, permute(ops, s));
        expect(visible(twice)).toBe(visible(once));
      }),
      { numRuns: RUNS },
    );
  });

  it("опи, що не чіпають готівку, нічого не гублять: кожне поле має значення когось із авторів", () => {
    fc.assert(
      fc.property(concurrentOps, fc.nat(), (ops, s) => {
        const { state } = serverBase();
        const merged = applyAll(state, permute(ops, s));
        // Скаляр LWW: виграє оп з найбільшою парою (ts, tag); база лише коли план ніхто не писав.
        const winner = ops
          .filter((o) => o.delta.scalars?.monthlyPlanJson !== undefined)
          .sort((a, b) => a.ts - b.ts || (a.tag < b.tag ? -1 : 1))
          .at(-1);
        expect(merged.monthlyPlanJson).toBe(
          winner?.delta.scalars?.monthlyPlanJson ?? state.monthlyPlanJson,
        );
        // Множина: add без конкурентного remove того самого id не губиться.
        const removed = new Set(
          ops.flatMap((o) => o.delta.excluded?.remove ?? []),
        );
        for (const id of ops.flatMap((o) => o.delta.excluded?.add ?? [])) {
          if (!removed.has(id)) expect(merged.excluded).toContain(id);
        }
      }),
      { numRuns: 300 },
    );
  });

  it("рівночасне перестворення готівки двома пристроями не залежить від порядку", () => {
    const recreate = (amount: number, tag: string): Op => ({
      delta: {
        v: 2,
        cash: {
          clear: true,
          baseCreatedAt: BASE_CASH_CREATED,
          create: { initialAmount: amount, createdAt: 1_001 },
        },
      },
      ts: 1_001,
      tag: deviceTag(tag),
    });
    const a = recreate(0, "device-a");
    const b = recreate(1, "device-b");
    const { state } = serverBase();
    const winner = a.tag > b.tag ? a : b;
    const loser = winner === a ? b : a;
    const merged = applyAll(state, [loser, winner, loser]);
    expect(merged.prefs["cashOnHand"]).toMatchObject({
      initialAmount: winner === a ? 0 : 1,
    });
    const edit: Op = {
      delta: { v: 2, cash: { baseCreatedAt: 1001, amount: 123 } },
      ts: 1002,
      tag: deviceTag("phone"),
    };
    expect(
      applyAll(state, [loser, edit, winner]).prefs["cashOnHand"],
    ).toMatchObject({ initialAmount: 123 });
    expect(
      applyAll(state, [loser, { ...edit, ts: 999 }, winner, winner]).prefs[
        "cashOnHand"
      ],
    ).toMatchObject({ initialAmount: 123 });
    expect(visible(applyAll(state, [a, b]))).toBe(
      visible(applyAll(state, [b, a])),
    );
  });
});
