import { describe, expect, it } from "vitest";

import type { CashOnHandState } from "./cashOnHand.js";
import {
  applyPrefsDeltaToColumns,
  CASH_KNOWN_KEYS,
  columnsFromRow,
  columnsToLike,
  computePrefsDelta,
  deltaOfRow,
  emptyPrefsColumns,
  isEmptyPrefsDelta,
  isPrefsDelta,
  legacyFullToDelta,
  parsePrefsDelta,
  resolvePulledPrefs,
  stableStringify,
  type PrefsColumns,
} from "./prefsDelta.js";

const cols = (
  prefs: unknown,
  over: Partial<PrefsColumns> = {},
): PrefsColumns => ({
  ...emptyPrefsColumns(),
  prefsJson: JSON.stringify(prefs),
  ...over,
});

describe("рядки синхронізації налаштувань", () => {
  const prefs = { _sync: { revision: 7 }, futureField: { enabled: true } };
  const plan = { income: 1_000, expense: 500 };

  it.each([
    {
      prefs_json: prefs,
      monthly_plan_json: plan,
      show_balance: false,
      excluded_stat_tx_ids: ["tx1", "tx2"],
      dismissed_recurring: ["subscription"],
    },
    {
      prefs_json: JSON.stringify(prefs),
      monthly_plan_json: JSON.stringify(plan),
      show_balance: 0,
      excluded_stat_tx_ids_json: '["tx1","tx2"]',
      dismissed_recurring_json: '["subscription"]',
    },
  ])("однаково читає серверний і локальний формати %#", (row) => {
    const columns = columnsFromRow(row);
    expect(columns).toEqual({
      prefsJson: '{"futureField":{"enabled":true}}',
      monthlyPlanJson: '{"income":1000,"expense":500}',
      showBalance: false,
      excluded: ["tx1", "tx2"],
      dismissed: ["subscription"],
    });
  });

  it("читає неповний запис зі значеннями за замовчуванням", () => {
    expect(
      columnsFromRow({ prefs_json: null, excluded_stat_tx_ids_json: "?" }),
    ).toEqual({ ...emptyPrefsColumns(), prefsJson: "{}" });
  });

  it("віддає перевагу явній дельті й розпізнає операцію без змін", () => {
    const delta = deltaOfRow({ prefs_delta: '{"v":2}', show_balance: false });
    expect(delta).toEqual({ v: 2 });
    expect(isEmptyPrefsDelta(delta)).toBe(true);
  });

  it("відновлює зміни з повного знімка старого клієнта", () => {
    const delta = deltaOfRow({
      prefs_delta: { v: 1 },
      prefs_json: prefs,
      monthly_plan_json: plan,
      show_balance: 0,
    });
    expect(isEmptyPrefsDelta(delta)).toBe(false);
    expect(applyPrefsDeltaToColumns(emptyPrefsColumns(), delta)).toEqual({
      ...emptyPrefsColumns(),
      prefsJson: '{"merchantRules":[],"futureField":{"enabled":true}}',
      monthlyPlanJson: '{"income":1000,"expense":500}',
      showBalance: false,
    });
  });
});

it("зміна витрат і видалення накопичень не відкочують дохід", () => {
  const prev = cols(
    {},
    { monthlyPlanJson: '{"income":1,"expense":2,"savings":3}' },
  );
  const next = cols({}, { monthlyPlanJson: '{"income":1,"expense":4}' });
  const delta = computePrefsDelta(columnsToLike(prev), columnsToLike(next));
  expect(delta.scalars?.planFields).toEqual(["expense", "savings"]);
  expect(parsePrefsDelta(delta)).toEqual(delta);
  const current = {
    ...prev,
    monthlyPlanJson: '{"income":8,"expense":2,"savings":3}',
  };
  expect(
    JSON.parse(applyPrefsDeltaToColumns(current, delta).monthlyPlanJson),
  ).toEqual({ income: 8, expense: 4 });
});

it("невідома маска не перетворюється на перезапис усього плану", () => {
  expect(
    parsePrefsDelta({
      v: 2,
      scalars: {
        monthlyPlanJson: "{}",
        planFields: ["unknown"],
        showBalance: false,
      },
    }),
  ).toEqual({ v: 2, scalars: { showBalance: false } });
});

const rule = (id: string, cat = "food") => ({
  id,
  kind: "expense",
  merchantKey: `m_${id}`,
  categoryId: cat,
  label: id,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

/**
 * (в) Кожен ключ CashOnHandState. `satisfies Record<keyof ...>` ПАДАЄ при
 * typecheck, якщо в тип додадуть поле, а тут його не опишуть; а рантайм-тест
 * нижче падає, якщо поле не є ні відомим ключем дельти, ні `extra`.
 */
const FULL_CASH = {
  initialAmount: 12345,
  createdAt: 1000,
  adjustments: [{ id: "a1", amount: -50, at: 2000 }],
  countAsExpenseTxIds: ["w1", "w2"],
  ignoredDepositTxIds: ["g1"],
  preferForManual: true,
  flowOptions: { countDeposits: true, countPartialReversals: true },
} satisfies Required<CashOnHandState>;

type CashKeys = keyof CashOnHandState;

it("накладає локальні зміни на серверний стан, зберігаючи сторонні записи", () => {
  const before = cols(
    { merchantRules: [], oldPreference: true, cashOnHand: FULL_CASH },
    { excluded: ["keep", "drop"] },
  );
  const after = cols(
    {
      merchantRules: [rule("new")],
      cashOnHand: {
        ...FULL_CASH,
        countAsExpenseTxIds: ["w3"],
        ignoredDepositTxIds: [],
        preferForManual: false,
        futureCashOption: "on",
      },
    },
    { excluded: ["keep", "add"] },
  );
  const server = cols(
    {
      merchantRules: [rule("server")],
      oldPreference: true,
      cashOnHand: FULL_CASH,
    },
    { excluded: ["keep", "drop", "add", "server-tx"] },
  );
  const delta = computePrefsDelta(columnsToLike(before), columnsToLike(after));
  expect(parsePrefsDelta(delta)).toEqual(delta);
  const applied = applyPrefsDeltaToColumns(server, delta);
  expect(applied.excluded).toEqual(["keep", "add", "server-tx"]);
  const prefs = JSON.parse(applied.prefsJson);
  expect(prefs).not.toHaveProperty("oldPreference");
  expect(prefs.merchantRules.map((item: { id: string }) => item.id)).toEqual([
    "server",
    "new",
  ]);
  expect(prefs.cashOnHand).toMatchObject({
    createdAt: FULL_CASH.createdAt,
    countAsExpenseTxIds: ["w3"],
    futureCashOption: "on",
  });
  expect(prefs.cashOnHand.ignoredDepositTxIds ?? []).toEqual([]);
  expect(prefs.cashOnHand.preferForManual ?? false).toBe(false);
});

it("зберігає невідоме поле імпортованого місячного плану", () => {
  const before = cols({}, { monthlyPlanJson: '{"income":10}' });
  const after = cols({}, { monthlyPlanJson: '{"income":10,"imported":11}' });
  const delta = computePrefsDelta(columnsToLike(before), columnsToLike(after));
  expect(delta).toEqual({
    v: 2,
    scalars: { monthlyPlanJson: after.monthlyPlanJson },
  });
  expect(applyPrefsDeltaToColumns(before, delta).monthlyPlanJson).toBe(
    after.monthlyPlanJson,
  );
});

it("відкидає битий JSON і невалідний план, залишаючи незалежну зміну балансу", () => {
  expect(parsePrefsDelta('{"v":')).toBeNull();
  for (const monthlyPlanJson of [null, "{", "[]"]) {
    expect(
      parsePrefsDelta({
        v: 2,
        scalars: { monthlyPlanJson, showBalance: false },
      }),
    ).toEqual({ v: 2, scalars: { showBalance: false } });
  }
});

const COVERED: Record<CashKeys, true> = {
  initialAmount: true,
  createdAt: true,
  adjustments: true,
  countAsExpenseTxIds: true,
  ignoredDepositTxIds: true,
  preferForManual: true,
  flowOptions: true,
};

it("переносить до 50 майбутніх полів нового рахунку, зберігаючи його суму", () => {
  const extra = Object.fromEntries(
    Array.from({ length: 50 }, (_, index) => [`future${index}`, index]),
  );
  const delta = parsePrefsDelta({
    v: 2,
    cash: {
      create: {
        initialAmount: 1200,
        createdAt: 1000,
        extra: { initialAmount: 9999, ...extra, overflow: true },
      },
    },
  });
  expect(delta?.cash?.create).toEqual({
    initialAmount: 1200,
    createdAt: 1000,
    extra,
  });
  if (!delta) throw new Error("Очікувалась дельта створення рахунку");
  const prefs = JSON.parse(
    applyPrefsDeltaToColumns(emptyPrefsColumns(), delta).prefsJson,
  );
  expect(prefs.cashOnHand).toMatchObject({ initialAmount: 1200, ...extra });
  expect(prefs.cashOnHand).not.toHaveProperty("overflow");
});

describe("формат дельти: контракт", () => {
  it("(а) parse(compute(a, b)) == compute(a, b)", () => {
    const a = cols({ merchantRules: [rule("r1"), rule("r2")] });
    const b = cols(
      {
        merchantRules: [rule("r2", "cafe"), rule("r3")],
        cashOnHand: FULL_CASH,
        futureField: { x: 1 },
      },
      {
        monthlyPlanJson: '{"income":5}',
        showBalance: false,
        excluded: ["t"],
        dismissed: ["s"],
      },
    );
    const d = computePrefsDelta(columnsToLike(a), columnsToLike(b));
    expect(parsePrefsDelta(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });

  it("(в) кожен ключ CashOnHandState переживає цикл знімок -> дельта -> накладання", () => {
    // Усі ключі типу відомі модулю або йдуть в `extra`.
    for (const k of Object.keys(COVERED)) {
      expect(CASH_KNOWN_KEYS.includes(k)).toBe(true);
    }
    expect(Object.keys(FULL_CASH).sort()).toEqual(Object.keys(COVERED).sort());
    const target = cols({ merchantRules: [], cashOnHand: FULL_CASH });
    const d = computePrefsDelta(
      columnsToLike(emptyPrefsColumns()),
      columnsToLike(target),
    );
    const back = applyPrefsDeltaToColumns(emptyPrefsColumns(), d);
    expect(JSON.parse(back.prefsJson).cashOnHand).toEqual(FULL_CASH);
  });

  it("(в) невідомі ключі готівки й prefs_json переживають цикл, LWW-примітив extra", () => {
    const target = cols({
      merchantRules: [],
      cashOnHand: { ...FULL_CASH, futureCash: [1, 2] },
      futureTop: "x",
    });
    const d = computePrefsDelta(
      columnsToLike(emptyPrefsColumns()),
      columnsToLike(target),
    );
    expect(d.extra?.set).toEqual({ futureTop: "x" });
    expect(d.cash?.create?.extra).toEqual({ futureCash: [1, 2] });
    const back = applyPrefsDeltaToColumns(emptyPrefsColumns(), d);
    expect(JSON.parse(back.prefsJson)).toMatchObject({
      futureTop: "x",
      cashOnHand: { futureCash: [1, 2], ignoredDepositTxIds: ["g1"] },
    });
  });

  it("повна дельта не стирає ignoredDepositTxIds при зміні лише суми", () => {
    const a = cols({ merchantRules: [], cashOnHand: FULL_CASH });
    const b = cols({
      merchantRules: [],
      cashOnHand: { ...FULL_CASH, initialAmount: 1 },
    });
    const d = computePrefsDelta(columnsToLike(a), columnsToLike(b));
    const out = applyPrefsDeltaToColumns(a, d);
    expect(JSON.parse(out.prefsJson).cashOnHand).toEqual({
      ...FULL_CASH,
      initialAmount: 1,
    });
  });

  it("applyPrefsDelta детермінований, ідемпотентний і стабільний за ключами", () => {
    const a = cols({ merchantRules: [rule("r1")] });
    const b = cols({
      merchantRules: [rule("r1", "cafe")],
      cashOnHand: FULL_CASH,
    });
    const d = computePrefsDelta(columnsToLike(a), columnsToLike(b));
    const once = applyPrefsDeltaToColumns(a, d);
    const twice = applyPrefsDeltaToColumns(once, d);
    expect(stableStringify(JSON.parse(twice.prefsJson))).toBe(
      stableStringify(JSON.parse(once.prefsJson)),
    );
  });

  it("зберігає порядок правил і першу позицію старого дубля", () => {
    const source = cols(
      {
        merchantRules: [
          rule("old"),
          rule("keep"),
          rule("old", "other"),
          rule("drop"),
        ],
      },
      { excluded: ["tx1", "tx2"] },
    );
    const out = applyPrefsDeltaToColumns(source, {
      v: 2,
      rules: {
        upsert: [
          rule("new"),
          rule("old", "cafe"),
          rule("new", "travel"),
          rule("drop"),
        ],
        remove: ["drop"],
      },
      excluded: {
        add: ["tx2", "tx3", "tx4", "tx3"],
        remove: ["tx1", "tx4"],
      },
    });

    expect(JSON.parse(out.prefsJson).merchantRules).toEqual([
      rule("old", "cafe"),
      rule("keep"),
      rule("old", "other"),
      rule("new", "travel"),
    ]);
    expect(out.excluded).toEqual(["tx2", "tx3"]);
  });

  it("перестворений рахунок (інша createdAt) = новий: старі поправки не лишаються", () => {
    const a = cols({ merchantRules: [], cashOnHand: FULL_CASH });
    const b = cols({
      merchantRules: [],
      cashOnHand: { ...FULL_CASH, createdAt: 9000, adjustments: [] },
    });
    const out = applyPrefsDeltaToColumns(
      a,
      computePrefsDelta(columnsToLike(a), columnsToLike(b)),
    );
    expect(JSON.parse(out.prefsJson).cashOnHand.adjustments).toEqual([]);
  });
});

describe("legacyFullToDelta і resolvePulledPrefs", () => {
  it("повний знімок не несе remove/clear", () => {
    const d = legacyFullToDelta(
      cols({ merchantRules: [rule("r1")] }, { excluded: ["t"] }),
    );
    expect(d.rules?.remove).toEqual([]);
    expect(d.excluded?.remove).toEqual([]);
    expect(d.cash?.clear).toBeUndefined();
  });

  it("знімок + неспушені дельти; оп без дельти (повний знімок) не накладається", () => {
    const snap = cols(
      { merchantRules: [] },
      { monthlyPlanJson: '{"income":2000}' },
    );
    const pendingDelta = {
      v: 2,
      scalars: { monthlyPlanJson: '{"income":1000}' },
    };
    const pending = [
      { key: "k1", row: { prefs_delta: pendingDelta } },
      { key: "k0", row: { monthly_plan_json: '{"income":7}' } },
    ];
    expect(resolvePulledPrefs(snap, pending).monthlyPlanJson).toBe(
      '{"income":1000}',
    );
    expect(resolvePulledPrefs(snap, []).monthlyPlanJson).toBe(
      '{"income":2000}',
    );
  });

  it("скаляри знімка старого клієнта утверджуються явно (showBalance=true, порожній план)", () => {
    const d = legacyFullToDelta(cols({ merchantRules: [] }));
    expect(d.scalars).toEqual({ monthlyPlanJson: "{}", showBalance: true });
  });

  it("рахунок готівки знімка старого клієнта йде як create без clear", () => {
    const d = legacyFullToDelta(
      cols({ merchantRules: [], cashOnHand: FULL_CASH }),
    );
    expect(d.cash?.create?.createdAt).toBe(1000);
    expect(d.cash?.clear).toBeUndefined();
  });
});

describe("v2: ідентичність рахунку готівки = createdAt", () => {
  const A = { ...FULL_CASH, createdAt: 1000 };
  const B = {
    initialAmount: 5,
    createdAt: 2000,
    adjustments: [],
    countAsExpenseTxIds: [],
    preferForManual: false,
  };
  const withCash = (c: object | null) =>
    cols(c ? { merchantRules: [], cashOnHand: c } : { merchantRules: [] });
  const cashOf = (c: PrefsColumns) => JSON.parse(c.prefsJson).cashOnHand;

  it("дельта v2: create / clear+create / правка з baseCreatedAt", () => {
    const none = withCash(null);
    const a = withCash(A);
    const b = withCash(B);
    const dCreate = computePrefsDelta(columnsToLike(none), columnsToLike(a));
    expect(dCreate.v).toBe(2);
    expect(dCreate.cash?.create?.createdAt).toBe(1000);
    const dClear = computePrefsDelta(columnsToLike(a), columnsToLike(none));
    expect(dClear.cash).toEqual({ clear: true, baseCreatedAt: 1000 });
    const dReplace = computePrefsDelta(columnsToLike(a), columnsToLike(b));
    expect(dReplace.cash?.clear).toBe(true);
    expect(dReplace.cash?.baseCreatedAt).toBe(1000);
    expect(dReplace.cash?.create?.createdAt).toBe(2000);
    const edit = computePrefsDelta(
      columnsToLike(a),
      columnsToLike(withCash({ ...A, initialAmount: 1 })),
    );
    expect(edit.cash).toEqual({ baseCreatedAt: 1000, amount: 1 });
  });

  it("Б1b: правка суми видаленого рахунку НЕ воскрешає його", () => {
    const edit = computePrefsDelta(
      columnsToLike(withCash(A)),
      columnsToLike(withCash({ ...A, initialAmount: 1 })),
    );
    expect(cashOf(applyPrefsDeltaToColumns(withCash(null), edit))).toBe(
      undefined,
    );
  });

  it("Б1c: поправка до старого рахунку не чіпляється до перествореного", () => {
    const adj = computePrefsDelta(
      columnsToLike(withCash(A)),
      columnsToLike(
        withCash({
          ...A,
          adjustments: [...A.adjustments, { id: "x", amount: 1, at: 5 }],
        }),
      ),
    );
    const out = applyPrefsDeltaToColumns(withCash(B), adj);
    expect(cashOf(out).createdAt).toBe(2000);
    expect(cashOf(out).adjustments).toEqual([]);
  });

  it("поправка з at < createdAt (годинник пристрою відстає) приймається (В3)", () => {
    const adj = {
      v: 2,
      cash: {
        baseCreatedAt: 1000,
        adjustmentsAdd: [{ id: "late", amount: 3, at: 1 }],
      },
    };
    const out = applyPrefsDeltaToColumns(
      withCash(A),
      parsePrefsDelta(adj) ?? { v: 2 },
    );
    expect(cashOf(out).adjustments.map((x: { id: string }) => x.id)).toContain(
      "late",
    );
  });

  it("clear з baseCreatedAt не видаляє рахунок з іншою ідентичністю", () => {
    const d = parsePrefsDelta({
      v: 2,
      cash: { clear: true, baseCreatedAt: 1000 },
    }) ?? { v: 2 };
    expect(cashOf(applyPrefsDeltaToColumns(withCash(B), d)).createdAt).toBe(
      2000,
    );
    expect(cashOf(applyPrefsDeltaToColumns(withCash(A), d))).toBeUndefined();
  });

  it("дельта `v: 1` не розбирається (формат не випускався)", () => {
    expect(
      parsePrefsDelta({ v: 1, scalars: { showBalance: false } }),
    ).toBeNull();
    expect(isPrefsDelta({ v: 1 })).toBe(false);
  });
});

describe("flowOptions у дельті", () => {
  it("прапорці переживають знімок -> дельта -> злиття, вимкнення прибирає ключ", () => {
    const baseCash = {
      initialAmount: 1,
      createdAt: 10,
      adjustments: [],
      countAsExpenseTxIds: [],
      preferForManual: false,
    };
    const mk = (flow?: object) =>
      cols({
        merchantRules: [],
        cashOnHand: { ...baseCash, ...(flow ? { flowOptions: flow } : {}) },
      });
    const a = mk();
    const b = mk({ countDeposits: true });
    const d = computePrefsDelta(columnsToLike(a), columnsToLike(b));
    expect(d.cash?.flowOptions).toEqual({ countDeposits: true });
    expect(parsePrefsDelta(d)).toEqual(d);
    const merged = applyPrefsDeltaToColumns(a, d);
    expect(JSON.parse(merged.prefsJson).cashOnHand.flowOptions).toEqual({
      countDeposits: true,
    });
    const back = computePrefsDelta(columnsToLike(b), columnsToLike(a));
    expect(back.cash?.flowOptions).toEqual({ countDeposits: false });
    const cleared = applyPrefsDeltaToColumns(merged, back);
    expect("flowOptions" in JSON.parse(cleared.prefsJson).cashOnHand).toBe(
      false,
    );
  });
});

describe("старі налаштування та незалежні зміни", () => {
  it.each([true, false])(
    "зміна видимості балансу не відправляє старе правило (дубль лишився: %s)",
    (keepDuplicate) => {
      const first = rule("old", "food");
      const duplicate = rule("old", "cafe");
      const serverRule = rule("old", "travel");
      const stored = cols({ merchantRules: [first, duplicate] });
      const edited = cols(
        { merchantRules: keepDuplicate ? [first, duplicate] : [first] },
        { showBalance: false },
      );
      const server = cols({ merchantRules: [serverRule] });

      const delta = computePrefsDelta(
        columnsToLike(stored),
        columnsToLike(edited),
      );

      expect(delta).toEqual({ v: 2, scalars: { showBalance: false } });
      expect(applyPrefsDeltaToColumns(server, delta)).toEqual({
        ...server,
        showBalance: false,
      });
    },
  );

  it("відправляє правку першого правила, навіть коли вона збігається з дублікатом", () => {
    const first = rule("old", "food");
    const next = rule("old", "cafe");
    const stored = cols({ merchantRules: [first, next, rule("keep")] });
    const edited = cols({ merchantRules: [next, rule("keep")] });

    const delta = computePrefsDelta(
      columnsToLike(stored),
      columnsToLike(edited),
    );

    expect(delta.rules).toEqual({ upsert: [next], remove: [] });
    expect(
      JSON.parse(applyPrefsDeltaToColumns(stored, delta).prefsJson)
        .merchantRules[0],
    ).toEqual(next);
  });

  it("відкидає некоректні значення по одному й накладає валідні поля черги", () => {
    const base = cols(
      {
        merchantRules: [rule("keep")],
        cashOnHand: { initialAmount: 50, createdAt: 10 },
        futureSetting: { enabled: true },
      },
      {
        monthlyPlanJson: '{"income":400,"savings":40}',
        excluded: ["tx1"],
        dismissed: ["old"],
      },
    );
    const next = resolvePulledPrefs(base, [
      { key: "broken", row: { prefs_delta: "{" } },
      {
        key: "mixed",
        row: {
          prefs_delta: JSON.stringify({
            v: 2,
            scalars: { monthlyPlanJson: "[1]", showBalance: false },
            rules: { upsert: [null, rule("new"), { id: "bad" }] },
            excluded: { add: [1, "", "tx2", "tx2"], remove: ["tx1"] },
            dismissed: { add: null, remove: ["old", false] },
            extra: {
              set: { cashOnHand: null, _sync: {}, futureSetting: null },
              remove: ["merchantRules"],
            },
            cash: {
              baseCreatedAt: 10,
              create: { initialAmount: "500", createdAt: 20 },
              amount: 75,
              adjustmentsAdd: [
                { id: "", amount: 55, at: 12 },
                { id: "ok", amount: -20, at: 15 },
                { id: "bad", amount: 1.5, at: 20 },
              ],
              flowOptions: { countDeposits: true, countPartialReversals: 1 },
              extra: {
                set: { initialAmount: 900, currencyLabel: "UAH" },
                remove: ["createdAt"],
              },
            },
          }),
        },
      },
      {
        key: "clear-savings",
        row: {
          prefs_delta: {
            v: 2,
            scalars: { monthlyPlanJson: "{}", planFields: ["savings"] },
          },
        },
      },
    ]);

    expect(next).toMatchObject({
      monthlyPlanJson: '{"income":400}',
      showBalance: false,
      excluded: ["tx2"],
      dismissed: [],
    });
    expect(JSON.parse(next.prefsJson)).toEqual({
      merchantRules: [rule("keep"), rule("new")],
      cashOnHand: {
        initialAmount: 75,
        createdAt: 10,
        adjustments: [{ id: "ok", amount: -20, at: 15 }],
        countAsExpenseTxIds: [],
        preferForManual: false,
        flowOptions: { countDeposits: true },
        currencyLabel: "UAH",
      },
      futureSetting: null,
    });
  });

  it("відновлює готівку зі знімка зі старими дублями поправок", () => {
    const delta = deltaOfRow({
      prefs_json: {
        cashOnHand: {
          initialAmount: 0,
          createdAt: 100,
          adjustments: [
            { id: "later", amount: 40, at: 110 },
            { id: "earlier", amount: -30, at: 105 },
            { id: "later", amount: 400, at: 115 },
            { id: "invalid", amount: 5, at: "116" },
          ],
          countAsExpenseTxIds: ["tx1", "tx1", null],
          ignoredDepositTxIds: "tx2",
          preferForManual: "true",
          flowOptions: { countDeposits: 1 },
        },
      },
    });

    const merged = applyPrefsDeltaToColumns(emptyPrefsColumns(), delta);

    expect(JSON.parse(merged.prefsJson).cashOnHand).toEqual({
      initialAmount: 0,
      createdAt: 100,
      adjustments: [
        { id: "earlier", amount: -30, at: 105 },
        { id: "later", amount: 40, at: 110 },
      ],
      countAsExpenseTxIds: ["tx1"],
      preferForManual: false,
    });
  });
});
