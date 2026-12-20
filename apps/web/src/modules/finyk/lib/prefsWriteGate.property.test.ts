import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyPrefsDeltaToColumns,
  columnsFromRow,
  type PrefsColumns,
  type PrefsLike,
} from "@sergeant/finyk-domain/domain/prefsDelta";

import {
  __resetDeferredFinykPrefsForTests,
  deferFinykPrefsChange,
  deferFinykPrefsPatch,
  hasDeferredFinykPrefs,
  takeDeferredFinykPrefs,
} from "./prefsWriteGate";

afterEach(() => __resetDeferredFinykPrefsForTests());

type Rule = { id: string; merchantKey: string; categoryId: string };

/** Небазова модель налаштувань: що бачить людина, без JSON. */
interface Model {
  plan: string;
  balance: boolean;
  excluded: string[];
  rules: Rule[];
}

const BASE_MODEL: Model = {
  plan: "{}",
  balance: true,
  excluded: ["old"],
  rules: [{ id: "r0", merchantKey: "атб", categoryId: "food" }],
};

const toLike = (m: Model): PrefsLike => ({
  monthlyPlanJson: m.plan,
  showBalance: m.balance,
  excludedStatTxIdsJson: JSON.stringify(m.excluded),
  dismissedRecurringJson: "[]",
  prefsJson: JSON.stringify({ merchantRules: m.rules }),
});

const toColumns = (l: PrefsLike): PrefsColumns =>
  columnsFromRow({
    monthly_plan_json: l.monthlyPlanJson,
    show_balance: l.showBalance,
    excluded_stat_tx_ids_json: l.excludedStatTxIdsJson,
    dismissed_recurring_json: l.dismissedRecurringJson,
    prefs_json: l.prefsJson,
  });

function normalized(c: PrefsColumns) {
  const rules = (
    (JSON.parse(c.prefsJson) as { merchantRules?: Rule[] }).merchantRules ?? []
  )
    .map((r) => `${r.id}:${r.categoryId}`)
    .sort();
  return {
    plan: JSON.parse(c.monthlyPlanJson) as Record<string, number>,
    balance: c.showBalance,
    excluded: [...c.excluded].sort(),
    rules,
  };
}

// The screen sees its own earlier edits but not chat patches: those live
// only in the deferred store until the first pull.
type Action =
  | { by: "ui"; kind: "plan"; value: string }
  | { by: "ui"; kind: "balance"; value: boolean }
  | { by: "ui"; kind: "exclude"; id: string }
  | { by: "ui"; kind: "rule"; id: string; cat: string | null }
  | { by: "chat"; kind: "plan"; value: string }
  | { by: "chat"; kind: "rule"; id: string; cat: string };

const planArb = fc.constantFrom("{}", '{"income":1}', '{"expense":2}');
const catArb = fc.constantFrom("food", "cafe", "fuel");
const uiArb: fc.Arbitrary<Action> = fc.oneof(
  planArb.map((value) => ({ by: "ui", kind: "plan", value }) as const),
  fc.boolean().map((value) => ({ by: "ui", kind: "balance", value }) as const),
  fc
    .constantFrom("old", "t1", "t2")
    .map((id) => ({ by: "ui", kind: "exclude", id }) as const),
  fc
    .tuple(fc.constantFrom("r0", "u1", "u2"), fc.option(catArb, { nil: null }))
    .map(([id, cat]) => ({ by: "ui", kind: "rule", id, cat }) as const),
);
const chatArb: fc.Arbitrary<Action> = fc.oneof(
  planArb.map((value) => ({ by: "chat", kind: "plan", value }) as const),
  fc
    .tuple(fc.constantFrom("c1", "c2"), catArb)
    .map(([id, cat]) => ({ by: "chat", kind: "rule", id, cat }) as const),
);

function withRule(rules: Rule[], id: string, cat: string | null): Rule[] {
  const rest = rules.filter((r) => r.id !== id);
  return cat === null
    ? rest
    : [...rest, { id, merchantKey: `m-${id}`, categoryId: cat }];
}

function step(m: Model, a: Action): Model {
  switch (a.kind) {
    case "plan":
      return { ...m, plan: a.value };
    case "balance":
      return { ...m, balance: a.value };
    case "exclude":
      return {
        ...m,
        excluded: m.excluded.includes(a.id)
          ? m.excluded.filter((x) => x !== a.id)
          : [...m.excluded, a.id],
      };
    case "rule":
      return { ...m, rules: withRule(m.rules, a.id, a.cat) };
  }
}

/** Прогін через гейт; повертає стан рядка після накладання дельти на базу. */
function run(actions: readonly Action[]) {
  let ui = BASE_MODEL;
  let chat = BASE_MODEL;
  let intended = BASE_MODEL;
  // Кожен автор бачить власну попередню версію. Зміна суми не є
  // видаленням інших сум, яких автор ще не бачив.
  function record(previous: Model, action: Action) {
    if (action.kind !== "plan") {
      intended = step(intended, action);
      return;
    }
    const before = JSON.parse(previous.plan) as Record<string, number>;
    const after = JSON.parse(action.value) as Record<string, number>;
    const plan = JSON.parse(intended.plan) as Record<string, number>;
    for (const key of ["income", "expense", "savings"]) {
      if (before[key] === after[key]) continue;
      const amount = after[key];
      if (amount !== undefined) plan[key] = amount;
      else delete plan[key];
    }
    intended = { ...intended, plan: JSON.stringify(plan) };
  }
  for (const a of actions) {
    if (a.by === "ui") {
      const next = step(ui, a);
      // A "change" to what the screen already shows never reaches the gate:
      // the dual-write diff is empty.
      if (JSON.stringify(next) === JSON.stringify(ui)) continue;
      record(ui, a);
      deferFinykPrefsChange(toLike(ui), toLike(next));
      ui = next;
    } else {
      record(chat, a);
      // chatBridge отримує попередній план до оптимістичної правки кешу.
      const base = toLike({ ...BASE_MODEL, plan: chat.plan });
      chat = step(chat, a);
      deferFinykPrefsPatch(
        base,
        a.kind === "plan"
          ? { monthlyPlanJson: a.value }
          : {
              prefsJson: toLike(step(BASE_MODEL, a)).prefsJson,
            },
      );
    }
  }
  const delta = takeDeferredFinykPrefs();
  expect(hasDeferredFinykPrefs()).toBe(false);
  const base = toColumns(toLike(BASE_MODEL));
  const got = delta ? applyPrefsDeltaToColumns(base, delta) : base;
  return {
    got: normalized(got),
    want: normalized(toColumns(toLike(intended))),
  };
}

describe("prefsWriteGate: відкладені зміни до першого pull", () => {
  it("лише правки екрана: після pull рядок дорівнює тому, що на екрані", () => {
    fc.assert(
      fc.property(fc.array(uiArb, { maxLength: 12 }), (actions) => {
        const { got, want } = run(actions);
        expect(got).toEqual(want);
      }),
    );
  });

  it("лише чат-патчі: усі доживають до pull, останній на полі виграє", () => {
    fc.assert(
      fc.property(fc.array(chatArb, { maxLength: 12 }), (actions) => {
        const { got, want } = run(actions);
        expect(got).toEqual(want);
      }),
    );
  });

  it("до першого pull витрати з форми зберігають дохід чату в обох порядках", () => {
    const { got, want } = run([
      { by: "chat", kind: "plan", value: '{"income":1}' },
      { by: "ui", kind: "plan", value: '{"expense":2}' },
    ]);
    expect(got).toEqual(want);
    expect(got.plan).toEqual({ income: 1, expense: 2 });
    expect(
      run([
        { by: "ui", kind: "plan", value: '{"expense":2}' },
        { by: "chat", kind: "plan", value: '{"income":1}' },
      ]).got.plan,
    ).toEqual({ income: 1, expense: 2 });
  });

  it("явне очищення доходу чату залишає витрати форми", () => {
    expect(
      run([
        { by: "chat", kind: "plan", value: '{"income":1}' },
        { by: "ui", kind: "plan", value: '{"expense":2}' },
        { by: "chat", kind: "plan", value: "{}" },
      ]).got.plan,
    ).toEqual({ expense: 2 });
  });

  it("правки екрана й чату в будь-якому порядку не губляться", () => {
    fc.assert(
      fc.property(
        fc.array(fc.oneof(uiArb, chatArb), { maxLength: 14 }),
        (actions) => {
          const { got, want } = run(actions);
          expect(got).toEqual(want);
        },
      ),
      { numRuns: 300 },
    );
  });

  it("спершу чат, потім тумблер на екрані: план із чату не губиться", () => {
    const { got, want } = run([
      { by: "chat", kind: "plan", value: '{"income":5}' },
      { by: "ui", kind: "balance", value: false },
    ]);
    expect(got).toEqual(want);
    expect(got.plan).toEqual({ income: 5 });
  });

  it("зміна й повернення назад: дельти немає", () => {
    const base = toLike(BASE_MODEL);
    const off = { ...base, showBalance: false };
    deferFinykPrefsChange(base, off);
    deferFinykPrefsChange(off, base);
    expect(takeDeferredFinykPrefs()).toBeNull();
    expect(takeDeferredFinykPrefs()).toBeNull();
  });
});
