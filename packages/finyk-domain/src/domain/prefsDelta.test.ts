/** Status: Active. */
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

it("переносить невідоме поле імпортованого плану повним знімком", () => {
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

it("ігнорує форматування плану та відкидає пошкоджений JSON", () => {
  const before = cols({}, { monthlyPlanJson: '{"income":10}' });
  const after = cols({}, { monthlyPlanJson: '{ "income": 10 }' });
  expect(
    computePrefsDelta(columnsToLike(before), columnsToLike(after)),
  ).toEqual({
    v: 2,
  });
  expect(
    parsePrefsDelta({
      v: 2,
      scalars: { monthlyPlanJson: "{", showBalance: false },
    }),
  ).toEqual({ v: 2, scalars: { showBalance: false } });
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
const COVERED: Record<CashKeys, true> = {
  initialAmount: true,
  createdAt: true,
  adjustments: true,
  countAsExpenseTxIds: true,
  ignoredDepositTxIds: true,
  preferForManual: true,
  flowOptions: true,
};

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

describe("сумісність із майбутніми полями налаштувань", () => {
  it("видаляє застаріле поле й захищає від видалення службові поля через extra", () => {
    const current = cols({
      _sync: { revision: 2 },
      obsoleteField: true,
      remoteField: 42,
    });
    const delta = parsePrefsDelta({
      v: 2,
      extra: {
        set: {
          _sync: { revision: 0 },
          newField: false,
          absentField: undefined,
        },
        remove: ["_sync", "obsoleteField"],
      },
    });

    expect(delta).toEqual({
      v: 2,
      extra: { set: { newField: false }, remove: ["obsoleteField"] },
    });
    expect(
      resolvePulledPrefs(current, [
        { key: "pending", row: { prefs_delta: delta } },
      ]).prefsJson,
    ).toBe('{"_sync":{"revision":2},"remoteField":42,"newField":false}');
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

describe("синхронізація місячного плану", () => {
  const original = cols(
    {},
    {
      monthlyPlanJson: JSON.stringify({
        income: 10_000,
        expense: 6_000,
        savings: 2_000,
      }),
    },
  );

  it("очищує заощадження й зберігає нуль витрат після паралельної зміни доходу", () => {
    const local = {
      ...original,
      monthlyPlanJson: '{"income":10000,"expense":0}',
    };
    const remote = {
      ...original,
      monthlyPlanJson: '{"income":12000,"expense":6000,"savings":2000}',
    };
    const delta = computePrefsDelta(
      columnsToLike(original),
      columnsToLike(local),
    );

    expect(delta.scalars?.planFields).toEqual(["expense", "savings"]);
    expect(
      resolvePulledPrefs(remote, [
        { key: "local", row: { prefs_delta: delta } },
      ]),
    ).toEqual({
      ...remote,
      monthlyPlanJson: '{"income":12000,"expense":0}',
    });
  });

  it("зберігає невідомі поля імпортованого плану у повному знімку", () => {
    const imported = {
      ...original,
      monthlyPlanJson:
        '{"income":10000,"expense":6000,"savings":2000,"label":"2027"}',
    };
    const delta = computePrefsDelta(
      columnsToLike(original),
      columnsToLike(imported),
    );

    expect(delta).toEqual({
      v: 2,
      scalars: { monthlyPlanJson: imported.monthlyPlanJson },
    });
    expect(applyPrefsDeltaToColumns(original, delta)).toEqual(imported);
  });

  it("ігнорує зміну порядку й форматування полів плану", () => {
    const reordered = {
      ...original,
      monthlyPlanJson: '{ "savings": 2000, "expense": 6000, "income": 10000 }',
    };

    expect(
      computePrefsDelta(columnsToLike(original), columnsToLike(reordered)),
    ).toEqual({
      v: 2,
    });
  });
});

describe("злиття змін готівки й виключень", () => {
  it("накладає локальний вибір поверх паралельних правок іншого пристрою", () => {
    const before = cols(
      { cashOnHand: FULL_CASH },
      { excluded: ["keep", "drop"] },
    );
    const after = cols(
      {
        cashOnHand: {
          ...FULL_CASH,
          countAsExpenseTxIds: ["local-withdrawal"],
          ignoredDepositTxIds: [],
          preferForManual: false,
        },
      },
      { excluded: ["keep", "local-exclusion"] },
    );
    const server = cols(
      {
        cashOnHand: {
          ...FULL_CASH,
          countAsExpenseTxIds: [
            ...FULL_CASH.countAsExpenseTxIds,
            "server-withdrawal",
          ],
          ignoredDepositTxIds: [
            ...FULL_CASH.ignoredDepositTxIds,
            "server-deposit",
          ],
          serverCashField: true,
        },
      },
      { excluded: ["keep", "drop", "local-exclusion", "server-exclusion"] },
    );
    const delta = computePrefsDelta(
      columnsToLike(before),
      columnsToLike(after),
    );
    const op = { key: "local", row: { prefs_delta: JSON.stringify(delta) } };
    const merged = resolvePulledPrefs(server, [op]);

    expect(merged.excluded).toEqual([
      "keep",
      "local-exclusion",
      "server-exclusion",
    ]);
    expect(JSON.parse(merged.prefsJson).cashOnHand).toEqual({
      ...FULL_CASH,
      countAsExpenseTxIds: ["server-withdrawal", "local-withdrawal"],
      ignoredDepositTxIds: ["server-deposit"],
      preferForManual: false,
      serverCashField: true,
    });
    expect(resolvePulledPrefs(merged, [op])).toEqual(merged);
  });

  it("відновлює рахунок зі старого опа з дублем поправки й однаковим часом", () => {
    const first = { id: "a", amount: -10, at: 2000 };
    const second = { id: "b", amount: 15, at: 2000 };
    const delta = deltaOfRow({
      prefs_delta: "{",
      prefs_json: {
        cashOnHand: {
          ...FULL_CASH,
          adjustments: [second, first, { ...first, amount: -99 }],
        },
      },
    });
    const merged = applyPrefsDeltaToColumns(emptyPrefsColumns(), delta);

    expect(JSON.parse(merged.prefsJson).cashOnHand).toEqual({
      ...FULL_CASH,
      adjustments: [first, second],
    });
  });

  it("відновлює обмежений набір майбутніх полів без підміни суми рахунку", () => {
    const extra = Object.fromEntries(
      Array.from({ length: 50 }, (_, index) => [`future${index}`, index]),
    );
    const delta = deltaOfRow({
      prefs_delta: {
        v: 2,
        cash: {
          create: {
            initialAmount: 1200,
            createdAt: 1000,
            extra: { initialAmount: 9999, ...extra, overflow: true },
          },
        },
      },
    });
    expect(delta.cash?.create).toEqual({
      initialAmount: 1200,
      createdAt: 1000,
      extra,
    });
    const merged = applyPrefsDeltaToColumns(emptyPrefsColumns(), delta);
    const cash = JSON.parse(merged.prefsJson).cashOnHand;
    expect(cash).toMatchObject({ initialAmount: 1200, ...extra });
    expect(cash).not.toHaveProperty("overflow");
  });

  it("відкидає некоректну готівку та приймає незалежну зміну видимості", () => {
    for (const cash of [
      { create: { initialAmount: "15", createdAt: 1000 } },
      { create: { initialAmount: 15, createdAt: null } },
      { adjustmentsAdd: [{ id: "a", amount: 1.5, at: 1000 }] },
      { adjustmentsAdd: [{ id: "", amount: 1, at: 1000 }] },
      { adjustmentsAdd: [{ id: "a", amount: 1, at: "yesterday" }] },
      { flowOptions: { countDeposits: "yes" } },
    ]) {
      expect(
        parsePrefsDelta({ v: 2, cash, scalars: { showBalance: false } }),
      ).toEqual({ v: 2, scalars: { showBalance: false } });
    }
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

describe("правила мерчантів зі старими дублями id", () => {
  it.each([true, false])(
    "зберігає правку іншого пристрою під час зміни видимості балансу (дубль лишився: %s)",
    (keepDuplicate) => {
      const first = rule("old", "food");
      const duplicate = rule("old", "cafe");
      const stored = cols({ merchantRules: [first, duplicate] });
      const edited = cols(
        { merchantRules: keepDuplicate ? [first, duplicate] : [first] },
        { showBalance: false },
      );
      const otherDevice = cols({ merchantRules: [rule("old", "travel")] });

      const delta = computePrefsDelta(
        columnsToLike(stored),
        columnsToLike(edited),
      );

      expect(delta).toEqual({ v: 2, scalars: { showBalance: false } });
      expect(applyPrefsDeltaToColumns(otherDevice, delta)).toEqual({
        ...otherDevice,
        showBalance: false,
      });
    },
  );

  it("відправляє правку першого правила, навіть коли вона збігається з дублікатом", () => {
    const first = rule("old", "food");
    const duplicate = rule("old", "cafe");
    const keep = rule("keep");
    const stored = cols({ merchantRules: [first, duplicate, keep] });
    const edited = cols({ merchantRules: [duplicate, keep] });

    const delta = computePrefsDelta(
      columnsToLike(stored),
      columnsToLike(edited),
    );

    expect(delta.rules).toEqual({ upsert: [duplicate], remove: [] });
    expect(
      JSON.parse(applyPrefsDeltaToColumns(stored, delta).prefsJson)
        .merchantRules[0],
    ).toEqual(duplicate);
  });

  it("відправляє одне нове правило для кожного id й зберігає порядок", () => {
    const keep = rule("keep");
    const first = rule("new", "food");
    const duplicate = rule("new", "travel");
    const another = rule("another");
    const stored = cols({ merchantRules: [keep, rule("drop")] });
    const edited = cols({ merchantRules: [keep, first, another, duplicate] });

    const delta = computePrefsDelta(
      columnsToLike(stored),
      columnsToLike(edited),
    );

    expect(delta.rules).toEqual({ upsert: [first, another], remove: ["drop"] });
    expect(
      JSON.parse(applyPrefsDeltaToColumns(stored, delta).prefsJson)
        .merchantRules,
    ).toEqual([keep, first, another]);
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

describe("повтор і нормалізація дельт налаштувань", () => {
  it("зберігає паралельну правку готівки та застосовує повторену поправку один раз", () => {
    const baseCash = {
      ...FULL_CASH,
      futureMode: { low: 2, high: 4 },
      obsoleteCashField: true,
    };
    const adjustment = { id: "local-correction", amount: -325, at: 3000 };
    const updatedCash = {
      ...FULL_CASH,
      adjustments: [...FULL_CASH.adjustments, adjustment],
      futureMode: { high: 4, low: 2 },
      localCashField: "added",
    };
    const base = cols({ cashOnHand: baseCash });
    const local = cols({ cashOnHand: updatedCash });
    const server = cols({
      cashOnHand: {
        ...baseCash,
        initialAmount: 25000,
        remoteCashField: "saved",
      },
    });

    const patch = computePrefsDelta(columnsToLike(base), columnsToLike(local));
    expect(patch).toEqual({
      v: 2,
      cash: {
        baseCreatedAt: baseCash.createdAt,
        adjustmentsAdd: [adjustment],
        extra: {
          set: { localCashField: "added" },
          remove: ["obsoleteCashField"],
        },
      },
    });

    const pending = {
      key: "pending-correction",
      row: { prefs_delta: JSON.stringify(patch) },
    };
    const merged = resolvePulledPrefs(server, [pending, pending]);

    expect(JSON.parse(merged.prefsJson).cashOnHand).toEqual({
      ...updatedCash,
      initialAmount: 25000,
      remoteCashField: "saved",
    });
    expect(resolvePulledPrefs(merged, [pending])).toEqual(merged);
    expect(JSON.parse(server.prefsJson).cashOnHand).toEqual({
      ...baseCash,
      initialAmount: 25000,
      remoteCashField: "saved",
    });
  });

  it("видаляє лише вказане правило й зберігає незалежну правку іншого пристрою", () => {
    const keep = rule("keep", "remote-category");
    const drop = rule("drop");
    const server = cols({ merchantRules: [drop, keep] });
    const pending = {
      key: "remove-rule",
      row: {
        prefs_delta: {
          v: 2,
          rules: { remove: ["drop", "drop", "", 7] },
          dismissed: { add: [], remove: [] },
        },
      },
    };

    const merged = resolvePulledPrefs(server, [pending]);
    expect(JSON.parse(merged.prefsJson).merchantRules).toEqual([keep]);
    expect(merged.dismissed).toEqual([]);
  });

  it("зберігає перші 5000 різних ідентифікаторів із дельти виключень", () => {
    const accepted = Array.from(
      { length: 5000 },
      (_, index) => `transaction-${index}`,
    );
    const delta = parsePrefsDelta({
      v: 2,
      excluded: { add: ["", 17, "transaction-0", ...accepted, "overflow"] },
      scalars: { showBalance: false },
    });

    expect(delta).toEqual({
      v: 2,
      excluded: { add: accepted, remove: [] },
      scalars: { showBalance: false },
    });
  });

  it("обмежує додаткові поля правки готівки, зберігаючи локальну суму і вже наявні поля", () => {
    const fields = Object.fromEntries(
      Array.from({ length: 50 }, (_, index) => [`future${index}`, index]),
    );
    const base = cols({ cashOnHand: { ...FULL_CASH, keptField: true } });
    const pending = {
      key: "cash-extra",
      row: {
        prefs_delta: {
          v: 2,
          cash: {
            baseCreatedAt: FULL_CASH.createdAt,
            extra: {
              set: { initialAmount: 0, ...fields, overflow: true },
              remove: ["createdAt"],
            },
          },
        },
      },
    };

    expect(
      JSON.parse(resolvePulledPrefs(base, [pending]).prefsJson).cashOnHand,
    ).toEqual({
      ...FULL_CASH,
      keptField: true,
      ...fields,
    });
  });

  it.each([
    { label: "порожня", fields: [] },
    { label: "із дублем", fields: ["income", "income"] },
    {
      label: "занадто довга",
      fields: ["income", "expense", "savings", "extra"],
    },
    { label: "рядок замість списку", fields: "income" },
  ])("зберігає серверний план, коли маска $label", ({ fields }) => {
    const server = cols({}, { monthlyPlanJson: '{"income":10,"expense":5}' });
    const pending = {
      key: "invalid-plan-update",
      row: {
        prefs_delta: {
          v: 2,
          scalars: {
            monthlyPlanJson: '{"income":0}',
            planFields: fields,
            showBalance: false,
          },
        },
      },
    };

    expect(resolvePulledPrefs(server, [pending])).toEqual({
      ...server,
      showBalance: false,
    });
  });
});
