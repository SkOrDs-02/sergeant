import { describe, expect, it } from "vitest";

import type { CashOnHandState } from "./cashOnHand.js";
import {
  applyPrefsDeltaToColumns,
  CASH_KNOWN_KEYS,
  columnsToLike,
  computePrefsDelta,
  emptyPrefsColumns,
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
    expect(d.cash?.extra?.set).toEqual({ futureCash: [1, 2] });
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

describe("legacyFullToDelta і resolvePulledPrefs", () => {
  it("повний знімок не несе remove/clear", () => {
    const d = legacyFullToDelta(
      cols({ merchantRules: [rule("r1")] }, { excluded: ["t"] }),
    );
    expect(d.rules?.remove).toEqual([]);
    expect(d.excluded?.remove).toEqual([]);
    expect(d.cash?.clear).toBeUndefined();
  });

  it("знімок + неспушені дельти; прийняті ключі не накладаються вдруге", () => {
    const snap = cols(
      { merchantRules: [] },
      { monthlyPlanJson: '{"income":2000}' },
    );
    const pendingDelta = {
      v: 1,
      scalars: { monthlyPlanJson: '{"income":1000}' },
    };
    const pending = [{ key: "k1", row: { prefs_delta: pendingDelta } }];
    expect(resolvePulledPrefs(snap, pending).monthlyPlanJson).toBe(
      '{"income":1000}',
    );
    expect(
      resolvePulledPrefs(snap, pending, new Set(["k1"])).monthlyPlanJson,
    ).toBe('{"income":2000}');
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
