/** Status: Active. */
import { emptyPrefsColumns } from "@sergeant/finyk-domain/domain/prefsDelta";
import { describe, expect, it } from "vitest";

import {
  deviceTag,
  legacyFullToDelta,
  hasMeta,
  stripPrefsRowMeta,
  mergeFinykPrefsDelta,
  parseFinykPrefsDelta,
  readMeta,
  stripMeta,
  type FinykPrefsDelta,
  type FinykPrefsState,
} from "./prefsMerge.js";

const T = (hhmm: string): number => Date.parse(`2026-11-29T${hhmm}:00.000Z`);

describe("службові мітки налаштувань", () => {
  it("зчитує межу старого рядка без карти часових міток", () => {
    expect(readMeta({ _sync: { floor: 42 } })).toEqual({
      floor: 42,
      ts: {},
      dv: {},
    });
  });

  it("зберігає придатні мітки навіть у частково пошкодженому записі", () => {
    expect(
      readMeta({
        _sync: {
          floor: Infinity,
          scalarFloor: -1,
          ts: { "e:ok": 42, "e:bad": NaN, "d:bad": "25" },
          dv: { "e:ok": "device-a", "d:bad": 17 },
        },
      }),
    ).toEqual({ floor: 0, ts: { "e:ok": 42 }, dv: { "e:ok": "device-a" } });
  });

  it("прибирає службові мітки з об'єкта, зберігаючи решту полів рядка", () => {
    const prefs = { customOption: "saved", _sync: { floor: 10 } };
    expect(stripPrefsRowMeta({ prefs_json: prefs, id: "prefs" })).toEqual({
      prefs_json: { customOption: "saved" },
      id: "prefs",
    });
    expect(prefs._sync).toEqual({ floor: 10 });
  });

  it.each(["[", "[]", null])(
    "залишає легасі-поле без об'єкта налаштувань як є (%j)",
    (prefs_json) => {
      expect(stripPrefsRowMeta({ prefs_json })).toEqual({ prefs_json });
    },
  );

  it("приймає правку з тим самим часом, якщо у старої мітки немає пристрою", () => {
    const state: FinykPrefsState = {
      ...blank(),
      prefs: { _sync: { ts: { "s:bal": 100 }, dv: {} } },
    };
    const result = mergeFinykPrefsDelta(
      state,
      { v: 2, scalars: { showBalance: false } },
      100,
      "device-a",
    );
    expect(result.state.showBalance).toBe(false);
    expect(result.effective.scalars).toEqual({ showBalance: false });
  });
});

it("старий знімок враховує новіші правки полів і відсікає давніші", () => {
  const income: FinykPrefsDelta = {
    v: 2,
    scalars: {
      monthlyPlanJson: '{"income":45,"expense":1}',
      planFields: ["income"],
    },
  };
  const snapshot: FinykPrefsDelta = {
    v: 2,
    scalars: { monthlyPlanJson: '{"income":12,"expense":8}' },
  };
  const first = mergeFinykPrefsDelta(baseState(), income, 300).state;
  const second = mergeFinykPrefsDelta(first, snapshot, 200).state;
  expect(JSON.parse(second.monthlyPlanJson)).toEqual({
    income: 45,
    expense: 8,
  });
  const stale = mergeFinykPrefsDelta(
    second,
    { v: 2, scalars: { monthlyPlanJson: "{}", planFields: ["expense"] } },
    100,
  );
  expect(stale.state.monthlyPlanJson).toBe(second.monthlyPlanJson);
  expect(
    mergeFinykPrefsDelta(second, snapshot, 400).state.monthlyPlanJson,
  ).toBe(snapshot.scalars?.monthlyPlanJson);
});

const rule = (id: string, key: string, cat = "food") => ({
  id,
  kind: "expense",
  merchantKey: key,
  categoryId: cat,
  label: key,
  createdAt: "2026-11-29T09:00:00.000Z",
  updatedAt: "2026-11-29T09:00:00.000Z",
});

function baseState(): FinykPrefsState {
  return {
    prefs: {
      merchantRules: [rule("mr_1", "сільпо"), rule("mr_2", "атб")],
      cashOnHand: {
        initialAmount: 10000,
        createdAt: 1,
        adjustments: [{ id: "adj_0", amount: 500, at: 5 }],
        countAsExpenseTxIds: [],
        preferForManual: false,
      },
    },
    monthlyPlanJson: '{"income":50000}',
    showBalance: true,
    excluded: [],
    dismissed: [],
  };
}

function blank(): FinykPrefsState {
  return {
    prefs: {},
    monthlyPlanJson: "{}",
    showBalance: true,
    excluded: [],
    dismissed: [],
  };
}

function apply(
  state: FinykPrefsState,
  raw: unknown,
  ts: number,
): FinykPrefsState {
  const delta = parseFinykPrefsDelta(raw);
  if (!delta) throw new Error("delta must parse");
  return mergeFinykPrefsDelta(state, delta, ts).state;
}

const cashAdj = (id: string, amount: number, at: number): FinykPrefsDelta => ({
  v: 2,
  cash: { adjustmentsAdd: [{ id, amount, at }] },
});
const exclude = (id: string): FinykPrefsDelta => ({
  v: 2,
  excluded: { add: [id], remove: [] },
});

function visible(s: FinykPrefsState) {
  return {
    ...s,
    prefs: stripMeta(s.prefs),
  };
}

describe("parseFinykPrefsDelta", () => {
  it("не дельта (немає v / інша версія / сміття) → null, тобто старий шлях", () => {
    expect(parseFinykPrefsDelta(undefined)).toBeNull();
    expect(parseFinykPrefsDelta({ v: 3 })).toBeNull();
    expect(parseFinykPrefsDelta("not json")).toBeNull();
    expect(parseFinykPrefsDelta([1])).toBeNull();
  });

  it("приймає JSON-рядок і відкидає зіпсовані елементи поштучно", () => {
    const d = parseFinykPrefsDelta(
      JSON.stringify({
        v: 2,
        rules: { upsert: [rule("a", "x"), { id: "" }, 5], remove: ["b", 7] },
        scalars: { monthlyPlanJson: "[1]", showBalance: "yes" },
        cash: { adjustmentsAdd: [{ id: "a", amount: 1.5, at: 1 }] },
      }),
    );
    expect(d?.rules?.upsert).toHaveLength(1);
    expect(d?.rules?.remove).toEqual(["b"]);
    expect(d?.scalars).toBeUndefined();
    expect(d?.cash).toBeUndefined();
  });
});

describe("сценарій 1: два пристрої, обидва порядки прибуття", () => {
  // Телефон офлайн о 10:00 додає поправку готівки, ноутбук о 10:05 виключає
  // операцію. До виправлення старіший оп отримував lww_conflict і поправка
  // зникала мовчки.
  const phone = cashAdj("adj_phone", -300, T("10:00"));
  const laptop = exclude("tx_1");

  it("ноутбук → телефон: обидві зміни вціліли", () => {
    let s = baseState();
    s = apply(s, laptop, T("10:05"));
    s = apply(s, phone, T("10:00"));
    expect(s.excluded).toEqual(["tx_1"]);
    const cash = s.prefs["cashOnHand"] as { adjustments: { id: string }[] };
    expect(cash.adjustments.map((a) => a.id)).toEqual(["adj_0", "adj_phone"]);
  });

  it("телефон → ноутбук: той самий результат", () => {
    let a = baseState();
    a = apply(a, phone, T("10:00"));
    a = apply(a, laptop, T("10:05"));
    let b = baseState();
    b = apply(b, laptop, T("10:05"));
    b = apply(b, phone, T("10:00"));
    expect(visible(a)).toEqual(visible(b));
  });

  it("правило магазину, відхилена регулярка й план теж не губляться", () => {
    const phoneOps: FinykPrefsDelta[] = [
      { v: 2, rules: { upsert: [rule("mr_3", "новус")], remove: [] } },
      { v: 2, dismissed: { add: ["netflix"], remove: [] } },
    ];
    const laptopOp: FinykPrefsDelta = {
      v: 2,
      scalars: { monthlyPlanJson: '{"income":70000}' },
    };
    let s = baseState();
    s = apply(s, laptopOp, T("10:05"));
    for (const d of phoneOps) s = apply(s, d, T("10:00"));
    expect(s.monthlyPlanJson).toBe('{"income":70000}');
    expect(s.dismissed).toEqual(["netflix"]);
    expect(
      (s.prefs["merchantRules"] as { id: string }[]).map((r) => r.id),
    ).toEqual(["mr_1", "mr_2", "mr_3"]);
  });
});

describe("сценарій 2: порожній клієнт до першого pull", () => {
  it("дельта лише showBalance не чіпає правила, готівку, план, множини", () => {
    const before = baseState();
    const after = apply(
      before,
      { v: 2, scalars: { showBalance: false } },
      T("11:00"),
    );
    expect(after.showBalance).toBe(false);
    expect(after.prefs["merchantRules"]).toEqual(before.prefs["merchantRules"]);
    expect(after.prefs["cashOnHand"]).toEqual(before.prefs["cashOnHand"]);
    expect(after.monthlyPlanJson).toBe(before.monthlyPlanJson);
  });

  it("порожня дельта (клієнт без змін полів) нічого не стирає", () => {
    const before = baseState();
    const after = apply(before, { v: 2 }, T("11:00"));
    expect(visible(after)).toEqual(visible(before));
  });
});

describe("видалення правила на одному пристрої й додавання іншого на другому", () => {
  const del = { v: 2, rules: { upsert: [], remove: ["mr_1"] } };
  const add = { v: 2, rules: { upsert: [rule("mr_9", "аврора")], remove: [] } };

  it.each([
    ["видалення першим", [del, add]],
    ["додавання першим", [add, del]],
  ] as const)("%s: обидві дії застосовані", (_n, order) => {
    let s = baseState();
    s = apply(s, order[0], order[0] === del ? T("10:00") : T("10:01"));
    s = apply(s, order[1], order[1] === del ? T("10:00") : T("10:01"));
    expect(
      (s.prefs["merchantRules"] as { id: string }[]).map((r) => r.id).sort(),
    ).toEqual(["mr_2", "mr_9"]);
  });

  it("запізніле старіше редагування видаленого правила його не воскрешає", () => {
    let s = baseState();
    s = apply(s, del, T("10:05"));
    s = apply(
      s,
      { v: 2, rules: { upsert: [rule("mr_1", "сільпо", "cafe")], remove: [] } },
      T("10:00"),
    );
    expect(
      (s.prefs["merchantRules"] as { id: string }[]).map((r) => r.id),
    ).toEqual(["mr_2"]);
  });

  it("новіше за видалення повторне додавання правила з тим же id працює", () => {
    let s = baseState();
    s = apply(s, del, T("10:00"));
    s = apply(
      s,
      { v: 2, rules: { upsert: [rule("mr_1", "сільпо", "cafe")], remove: [] } },
      T("10:10"),
    );
    const r = (
      s.prefs["merchantRules"] as { id: string; categoryId: string }[]
    ).filter((x) => x.id === "mr_1");
    expect(r).toHaveLength(1);
    expect(r[0]?.categoryId).toBe("cafe");
  });
});

describe("журнал поправок готівки", () => {
  it("дві поправки з двох пристроїв: обидві в журналі, баланс коректний", () => {
    const a = cashAdj("adj_a", -200, T("10:00"));
    const b = cashAdj("adj_b", 700, T("10:01"));
    for (const order of [
      [a, b],
      [b, a],
    ]) {
      let s = baseState();
      s = apply(s, order[0], T("10:02"));
      s = apply(s, order[1], T("10:00"));
      const cash = s.prefs["cashOnHand"] as {
        initialAmount: number;
        adjustments: { id: string; amount: number }[];
      };
      expect(cash.adjustments.map((x) => x.id).sort()).toEqual([
        "adj_0",
        "adj_a",
        "adj_b",
      ]);
      const balance =
        cash.initialAmount + cash.adjustments.reduce((n, x) => n + x.amount, 0);
      expect(balance).toBe(10000 + 500 - 200 + 700);
    }
  });

  it("поправка до видаленого іншим пристроєм рахунку його не воскрешає", () => {
    let s = baseState();
    s = apply(s, { v: 2, cash: { clear: true } }, T("10:05"));
    expect(s.prefs["cashOnHand"]).toBeUndefined();
    s = apply(s, cashAdj("late", 1, T("10:00")), T("10:00"));
    expect(s.prefs["cashOnHand"]).toBeUndefined();
  });

  it("створення рахунку разом із поправкою на порожньому сервері", () => {
    const empty: FinykPrefsState = {
      prefs: {},
      monthlyPlanJson: "{}",
      showBalance: true,
      excluded: [],
      dismissed: [],
    };
    const s = apply(
      empty,
      {
        v: 2,
        cash: {
          create: {
            initialAmount: 100,
            createdAt: 9,
            adjustments: [{ id: "x", amount: 5, at: 10 }],
          },
        },
      },
      T("10:00"),
    );
    expect(s.prefs["cashOnHand"]).toMatchObject({
      initialAmount: 100,
      adjustments: [{ id: "x", amount: 5, at: 10 }],
    });
  });

  it("перемикач «рахувати як витрату»: add/remove за LWW по елементу", () => {
    let s = baseState();
    s = apply(
      s,
      { v: 2, cash: { countAsExpense: { add: ["t1"], remove: [] } } },
      T("10:00"),
    );
    s = apply(
      s,
      { v: 2, cash: { countAsExpense: { add: [], remove: ["t1"] } } },
      T("10:05"),
    );
    // запізніле старіше додавання не перебиває новіше зняття
    s = apply(
      s,
      { v: 2, cash: { countAsExpense: { add: ["t1"], remove: [] } } },
      T("10:02"),
    );
    expect(
      (s.prefs["cashOnHand"] as { countAsExpenseTxIds: string[] })
        .countAsExpenseTxIds,
    ).toEqual([]);
  });
});

describe("LWW скалярів і множин по полю", () => {
  it("старіша зміна того самого скаляра програє, іншого поля - застосовується", () => {
    let s = baseState();
    s = apply(s, { v: 2, scalars: { showBalance: false } }, T("10:05"));
    s = apply(
      s,
      {
        v: 2,
        scalars: { showBalance: true, monthlyPlanJson: '{"income":1}' },
      },
      T("10:00"),
    );
    expect(s.showBalance).toBe(false);
    expect(s.monthlyPlanJson).toBe('{"income":1}');
  });

  it("зняття виключення (remove) новіше за додавання перемагає у будь-якому порядку", () => {
    const add = exclude("tx");
    const rem: FinykPrefsDelta = {
      v: 2,
      excluded: { add: [], remove: ["tx"] },
    };
    for (const order of [
      [
        [add, T("10:00")],
        [rem, T("10:05")],
      ],
      [
        [rem, T("10:05")],
        [add, T("10:00")],
      ],
    ] as const) {
      let s = baseState();
      for (const [d, ts] of order) s = apply(s, d, ts);
      expect(s.excluded).toEqual([]);
    }
  });
});

describe("ідемпотентність і ефективна дельта", () => {
  it("повторне застосування того ж опа не змінює стан", () => {
    const d: FinykPrefsDelta = {
      v: 2,
      excluded: { add: ["a"], remove: [] },
      cash: { adjustmentsAdd: [{ id: "z", amount: 5, at: 3 }] },
      rules: { upsert: [rule("mr_7", "лотос")], remove: [] },
    };
    const once = apply(baseState(), d, T("10:00"));
    const twice = apply(once, d, T("10:00"));
    expect(twice).toEqual(once);
  });

  it("відсічене за LWW у ефективну дельту (журнал) не потрапляє", () => {
    let s = baseState();
    s = apply(s, { v: 2, scalars: { showBalance: false } }, T("10:05"));
    const res = mergeFinykPrefsDelta(
      s,
      {
        v: 2,
        scalars: { showBalance: true, monthlyPlanJson: '{"a":1}' },
      },
      T("10:00"),
    );
    expect(res.effective.scalars).toEqual({ monthlyPlanJson: '{"a":1}' });
  });

  it("мітки в майбутньому (годинник спішить) перемагають лише до клампу сервера", () => {
    // Сервер клампить client_ts до server_now (data-51), тож у merge
    // приходить уже кламплене значення. Тут перевіряємо наслідок для самого
    // злиття: оп із завищеною міткою справді блокує нормальні старіші.
    let s = baseState();
    s = apply(s, { v: 2, scalars: { showBalance: false } }, T("23:59"));
    s = apply(s, { v: 2, scalars: { showBalance: true } }, T("10:00"));
    expect(s.showBalance).toBe(false);
    // а ось ЕЛЕМЕНТ іншого ключа не блокується чужою міткою
    s = apply(s, exclude("other"), T("10:00"));
    expect(s.excluded).toEqual(["other"]);
  });
});

describe("повний знімок старого клієнта над рядком із мітками", () => {
  const snap = (rules: unknown[], cash?: unknown) => ({
    prefsJson: JSON.stringify({
      merchantRules: rules,
      ...(cash ? { cashOnHand: cash } : {}),
    }),
    monthlyPlanJson: "{}",
    showBalance: true,
    excluded: [] as string[],
    dismissed: [] as string[],
  });

  it("додає наявне й НЕ видаляє те, чого в знімку немає", () => {
    let s = baseState();
    s = apply(s, exclude("tx"), T("10:00"));
    expect(hasMeta(s.prefs)).toBe(true);
    // Стара вкладка не знає mr_2, поправки adj_0 і виключення tx.
    const d = legacyFullToDelta(snap([rule("mr_1", "сільпо", "cafe")]));
    expect(d.rules?.remove).toEqual([]);
    s = mergeFinykPrefsDelta(s, d, T("10:30")).state;
    const ids = (s.prefs["merchantRules"] as { id: string }[]).map((r) => r.id);
    expect(ids.sort()).toEqual(["mr_1", "mr_2"]);
    expect(s.excluded).toEqual(["tx"]);
    expect(
      (s.prefs["cashOnHand"] as { adjustments: unknown[] }).adjustments,
    ).toHaveLength(1);
  });

  it("клієнтський `_sync` у знімку не приймається", () => {
    const row = stripPrefsRowMeta({
      prefs_json: JSON.stringify({ merchantRules: [], _sync: { floor: 9e15 } }),
    });
    expect(String(row.prefs_json)).not.toContain("_sync");
  });
});

describe("детермінований тайбрейк рівних міток", () => {
  const planA = { v: 2, scalars: { monthlyPlanJson: '{"income":1}' } } as const;
  const planB = { v: 2, scalars: { monthlyPlanJson: '{"income":2}' } } as const;
  const tagA = deviceTag("device-A");
  const tagB = deviceTag("device-B");

  it("порядок прибуття не впливає на переможця", () => {
    const run = (first: "A" | "B") => {
      const order =
        first === "A"
          ? ([
              [planA, tagA],
              [planB, tagB],
            ] as const)
          : ([
              [planB, tagB],
              [planA, tagA],
            ] as const);
      let s = baseState();
      for (const [d, tag] of order)
        s = mergeFinykPrefsDelta(s, d, T("10:00"), tag).state;
      return s.monthlyPlanJson;
    };
    expect(tagA).not.toBe(tagB);
    expect(run("A")).toBe(run("B"));
  });
});

describe("v2: ідентичність рахунку готівки (baseCreatedAt)", () => {
  const create = (createdAt: number, amount = 100) => ({
    v: 2,
    cash: { create: { initialAmount: amount, createdAt } },
  });
  const adj = (base: number, id: string, at = 1) => ({
    v: 2,
    cash: { baseCreatedAt: base, adjustmentsAdd: [{ id, amount: 10, at }] },
  });
  const cashOf = (s: FinykPrefsState) =>
    s.prefs["cashOnHand"] as
      | {
          createdAt: number;
          initialAmount: number;
          adjustments: { id: string }[];
        }
      | undefined;

  it.each([
    { label: "без попереднього рахунку", state: blank },
    { label: "із конкурентним рахунком", state: baseState },
  ])("застосовує повний create $label", ({ state }) => {
    const account = {
      createdAt: 2000,
      initialAmount: 700,
      adjustments: [{ id: "initial", amount: 50, at: 2001 }],
      countAsExpenseTxIds: ["expense"],
      ignoredDepositTxIds: ["deposit"],
      preferForManual: true,
      flowOptions: { countDeposits: true },
      extra: { currencyNote: "saved" },
    };
    const parsed = parseFinykPrefsDelta({
      v: 2,
      cash: {
        create: account,
        baseCreatedAt: account.createdAt,
        amount: 999,
        adjustmentsAdd: [{ id: "side", amount: 50, at: 2002 }],
        countAsExpense: { add: ["side-expense"], remove: [] },
        ignoredDeposits: { add: ["side-deposit"], remove: [] },
        flowOptions: { countDeposits: false, countPartialReversals: true },
        preferForManual: false,
        extra: { set: { currencyNote: "side" }, remove: [] },
      },
    })!;
    const result = mergeFinykPrefsDelta(
      state(),
      parsed,
      T("10:05"),
      "device-b",
    );
    expect(result.effective.cash).toEqual({ create: account });
    const { extra, ...stored } = account;
    expect(cashOf(result.state)).toEqual({ ...stored, ...extra });
  });

  it.each(["a", "b"] as const)(
    "за однакового часу тег визначає переможця незалежно від першого пристрою %s",
    (first) => {
      const ts = T("10:05");
      const byDevice = {
        a: parseFinykPrefsDelta(create(1000, 500))!,
        b: parseFinykPrefsDelta(create(2000, 700))!,
      };
      const second = first === "a" ? "b" : "a";
      const firstState = mergeFinykPrefsDelta(
        blank(),
        byDevice[first],
        ts,
        first,
      ).state;
      const result = mergeFinykPrefsDelta(
        firstState,
        byDevice[second],
        ts,
        second,
      );
      expect(cashOf(result.state)).toMatchObject({
        createdAt: 2000,
        initialAmount: 700,
      });
      expect(readMeta(result.state.prefs).ts["cd:1000"]).toBe(ts);
    },
  );

  it("порожнє видалення без ідентичності не створює мітки видалення", () => {
    const result = mergeFinykPrefsDelta(
      blank(),
      { v: 2, cash: { clear: true } },
      T("10:05"),
    );
    expect(cashOf(result.state)).toBeUndefined();
    expect(result.effective.cash).toBeUndefined();
    expect(readMeta(result.state.prefs).ts).toEqual({});
  });

  it("Б1a: A видалено, створено B; запізнілі поправка й сума до A не чіпають B і не перестворюють A", () => {
    let s = apply(blank(), create(1000), T("10:00"));
    s = apply(s, adj(1000, "a1"), T("10:01"));
    s = apply(
      s,
      { v: 2, cash: { clear: true, baseCreatedAt: 1000 } },
      T("10:02"),
    );
    s = apply(s, create(2000), T("10:03"));
    // D0 не бачив видалення: поправка й зміна суми з ідентичністю A.
    s = apply(s, adj(1000, "late", 5), T("10:04"));
    s = apply(
      s,
      { v: 2, cash: { baseCreatedAt: 1000, amount: 999 } },
      T("10:05"),
    );
    expect(cashOf(s)?.createdAt).toBe(2000);
    expect(cashOf(s)?.initialAmount).toBe(100);
    expect(cashOf(s)?.adjustments).toEqual([]);
  });

  it("Б1b: правка суми видаленого рахунку не воскрешає його", () => {
    let s = apply(blank(), create(1000), T("10:00"));
    s = apply(
      s,
      { v: 2, cash: { clear: true, baseCreatedAt: 1000 } },
      T("10:01"),
    );
    s = apply(
      s,
      { v: 2, cash: { baseCreatedAt: 1000, amount: 5 } },
      T("10:02"),
    );
    expect(cashOf(s)).toBeUndefined();
  });

  it("Б1c: поправка до старого рахунку не чіпляється до перествореного", () => {
    let s = apply(blank(), create(1000), T("10:00"));
    s = apply(
      s,
      { v: 2, cash: { clear: true, baseCreatedAt: 1000 } },
      T("10:01"),
    );
    s = apply(s, create(2000), T("10:02"));
    const res = mergeFinykPrefsDelta(
      s,
      parseFinykPrefsDelta(adj(1000, "x"))!,
      T("10:03"),
    );
    expect(cashOf(res.state)?.adjustments).toEqual([]);
    expect(res.effective.cash).toBeUndefined();
  });

  it("В3: поправка з at < createdAt (відстаючий годинник) приймається для того самого рахунку", () => {
    let s = apply(blank(), create(1_000_000), T("10:00"));
    s = apply(s, adj(1_000_000, "late", 5), T("10:01"));
    expect(cashOf(s)?.adjustments.map((a) => a.id)).toEqual(["late"]);
  });

  it("конкурентне створення: переможець за міткою, поправки переможеного відкидаються; порядок прибуття не важливий", () => {
    const run = (order: "ab" | "ba") => {
      let s = blank();
      const A = () => apply(s, create(1000), T("10:00"));
      const B = () => apply(s, create(2000), T("10:05"));
      s = order === "ab" ? A() : B();
      s =
        order === "ab"
          ? apply(s, create(2000), T("10:05"))
          : apply(s, create(1000), T("10:00"));
      s = apply(s, adj(1000, "ofLoser"), T("10:06"));
      return cashOf(s);
    };
    expect(run("ab")?.createdAt).toBe(2000);
    expect(run("ba")?.createdAt).toBe(2000);
    expect(run("ab")?.adjustments).toEqual([]);
  });

  it("заміна clear+create: поправки старого відкидаються, нового приймаються", () => {
    let s = apply(blank(), create(1000), T("10:00"));
    s = apply(
      s,
      {
        v: 2,
        cash: {
          clear: true,
          baseCreatedAt: 1000,
          create: { initialAmount: 7, createdAt: 2000 },
        },
      },
      T("10:01"),
    );
    s = apply(s, adj(2000, "n"), T("10:02"));
    s = apply(s, adj(1000, "o"), T("10:03"));
    expect(cashOf(s)?.createdAt).toBe(2000);
    expect(cashOf(s)?.adjustments.map((a) => a.id)).toEqual(["n"]);
  });

  it.each(["старіше", "новіше"] as const)(
    "конкурентний рахунок не повертається після видалення переможця, якщо першим надійшло %s створення",
    (first) => {
      const attempts = [
        { delta: parseFinykPrefsDelta(create(1000, 500))!, ts: T("10:00") },
        { delta: parseFinykPrefsDelta(create(2000, 700))!, ts: T("10:05") },
      ];
      if (first === "новіше") attempts.reverse();
      let state = blank();
      for (const { delta, ts } of attempts) {
        state = mergeFinykPrefsDelta(state, delta, ts).state;
      }
      expect(cashOf(state)?.createdAt).toBe(2000);

      state = apply(
        state,
        { v: 2, cash: { clear: true, baseCreatedAt: 2000 } },
        T("10:06"),
      );
      const replay = mergeFinykPrefsDelta(
        state,
        parseFinykPrefsDelta(create(1000, 500))!,
        T("10:07"),
      );
      expect(cashOf(replay.state)).toBeUndefined();
      expect(replay.effective.cash).toBeUndefined();
    },
  );

  it.each([
    { editAmount: false, expected: 700 },
    { editAmount: true, expected: 900 },
  ])(
    "повторна заміна з тією самою ідентичністю зберігає журнал і дає суму $expected",
    ({ editAmount, expected }) => {
      const replace = (initialAmount: number): FinykPrefsDelta => ({
        v: 2,
        cash: {
          baseCreatedAt: 1000,
          clear: true,
          create: { createdAt: 2000, initialAmount },
        },
      });
      const initial = apply(blank(), create(1000), T("10:00"));
      const replaced = mergeFinykPrefsDelta(
        initial,
        replace(500),
        T("10:01"),
        "a",
      ).state;
      const withAdjustment = apply(
        replaced,
        adj(2000, "new-adjustment"),
        T("10:02"),
      );
      const current = editAmount
        ? apply(
            withAdjustment,
            { v: 2, cash: { baseCreatedAt: 2000, amount: 900 } },
            T("10:03"),
          )
        : withAdjustment;
      const result = mergeFinykPrefsDelta(
        current,
        replace(700),
        T("10:01"),
        "b",
      );
      expect(cashOf(result.state)).toMatchObject({
        createdAt: 2000,
        initialAmount: expected,
        adjustments: [{ id: "new-adjustment" }],
      });
      expect(result.effective.cash).toEqual(
        editAmount ? undefined : { baseCreatedAt: 2000, amount: 700 },
      );
    },
  );
});

describe("legacy-знімок старого клієнта над рядком з мітками", () => {
  const leg = (
    s: FinykPrefsState,
    cols: Parameters<typeof legacyFullToDelta>[0],
    ts: number,
  ) =>
    mergeFinykPrefsDelta(s, legacyFullToDelta(cols), ts, "", { legacy: true })
      .state;
  const cols = (prefs: unknown, over = {}) => ({
    ...emptyPrefsColumns(),
    prefsJson: JSON.stringify(prefs),
    ...over,
  });

  it("відновлює готівку зі старого знімка, якщо її ще не видаляли", () => {
    const restored = leg(
      blank(),
      cols({ cashOnHand: { initialAmount: 900, createdAt: 2000 } }),
      T("10:01"),
    );
    expect(cashOf2(restored)).toMatchObject({
      createdAt: 2000,
      initialAmount: 900,
    });
  });

  it("не відновлює видалене правило зі знімка поруч із пошкодженим елементом", () => {
    const initial = baseState();
    const deleted = apply(
      initial,
      { v: 2, rules: { upsert: [], remove: ["mr_1"] } },
      T("10:01"),
    );
    deleted.prefs["merchantRules"] = [false, rule("mr_2", "атб")];
    const restored = leg(
      deleted,
      cols({ merchantRules: [rule("mr_1", "сільпо"), rule("mr_2", "атб")] }),
      T("10:02"),
    );
    expect(restored.prefs["merchantRules"]).toEqual([rule("mr_2", "атб")]);
  });

  it("відсікає старий знімок з іншою ідентичністю після видалення готівки", () => {
    const opened = apply(
      blank(),
      { v: 2, cash: { create: { initialAmount: 100, createdAt: 1000 } } },
      T("10:00"),
    );
    const removed = apply(
      opened,
      { v: 2, cash: { clear: true, baseCreatedAt: 1000 } },
      T("10:05"),
    );
    const oldSnapshot = cols({
      cashOnHand: { initialAmount: 900, createdAt: 2000, adjustments: [] },
    });
    expect(cashOf2(leg(removed, oldSnapshot, T("10:01")))).toBeUndefined();
    expect(cashOf2(leg(removed, oldSnapshot, T("10:06")))).toMatchObject({
      createdAt: 2000,
      initialAmount: 900,
    });
  });

  it("старий знімок не повертає зняте виключення, а явна дельта може", () => {
    const withExcluded = apply(blank(), exclude("tx-old"), T("10:00"));
    const removed = apply(
      withExcluded,
      { v: 2, excluded: { add: [], remove: ["tx-old"] } },
      T("10:01"),
    );
    const fromSnapshot = leg(
      removed,
      cols({}, { excluded: ["tx-old", "tx-new"] }),
      T("10:02"),
    );
    expect(fromSnapshot.excluded).toEqual(["tx-new"]);

    const readded = apply(fromSnapshot, exclude("tx-old"), T("10:03"));
    expect(readded.excluded).toEqual(["tx-new", "tx-old"]);
  });

  it("не воскрешає видалений рахунок готівки й видалене правило", () => {
    let s = apply(
      blank(),
      {
        v: 2,
        cash: { create: { initialAmount: 1, createdAt: 1000 } },
        rules: { upsert: [rule("r1", "m")], remove: [] },
      },
      T("10:00"),
    );
    s = apply(
      s,
      {
        v: 2,
        cash: { clear: true, baseCreatedAt: 1000 },
        rules: { upsert: [], remove: ["r1"] },
      },
      T("10:01"),
    );
    // Стара вкладка (знімок ще з рахунком і правилом), мітка знімка новіша за видалення.
    s = leg(
      s,
      cols({
        merchantRules: [rule("r1", "m")],
        cashOnHand: {
          initialAmount: 1,
          createdAt: 1000,
          adjustments: [{ id: "old", amount: 1, at: 2 }],
          countAsExpenseTxIds: [],
          preferForManual: false,
        },
      }),
      T("10:30"),
    );
    expect(cashOf2(s)).toBeUndefined();
    expect((s.prefs["merchantRules"] as unknown[]).length).toBe(0);
  });

  it("не перетирає чинний рахунок з іншою ідентичністю", () => {
    let s = apply(
      blank(),
      { v: 2, cash: { create: { initialAmount: 1, createdAt: 2000 } } },
      T("10:00"),
    );
    s = leg(
      s,
      cols({
        merchantRules: [],
        cashOnHand: {
          initialAmount: 9,
          createdAt: 1000,
          adjustments: [],
          countAsExpenseTxIds: [],
          preferForManual: false,
        },
      }),
      T("10:30"),
    );
    expect(cashOf2(s)?.createdAt).toBe(2000);
    expect(cashOf2(s)?.initialAmount).toBe(1);
  });

  it("скаляри знімка утверджуються за LWW (showBalance=true, очищений план)", () => {
    let s = apply(
      blank(),
      {
        v: 2,
        scalars: { showBalance: false, monthlyPlanJson: '{"income":5}' },
      },
      T("10:00"),
    );
    s = leg(s, cols({ merchantRules: [] }), T("10:30"));
    expect(s.showBalance).toBe(true);
    expect(s.monthlyPlanJson).toBe("{}");
    // Старіший за мітку знімок програє.
    let s2 = apply(
      blank(),
      { v: 2, scalars: { showBalance: false } },
      T("11:00"),
    );
    s2 = leg(s2, cols({ merchantRules: [] }), T("10:30"));
    expect(s2.showBalance).toBe(false);
  });
});

function cashOf2(s: FinykPrefsState) {
  return s.prefs["cashOnHand"] as
    { createdAt: number; initialAmount: number } | undefined;
}

describe("невідомі й нові поля готівки та prefs_json", () => {
  it("пізня дельта відсікає лише застарілий прапорець готівки", () => {
    const recent = apply(
      baseState(),
      { v: 2, cash: { flowOptions: { countDeposits: true } } },
      T("10:02"),
    );
    const result = mergeFinykPrefsDelta(
      recent,
      {
        v: 2,
        cash: {
          flowOptions: { countDeposits: false, countPartialReversals: true },
        },
      },
      T("10:01"),
    );
    expect(result.state.prefs["cashOnHand"]).toMatchObject({
      flowOptions: { countDeposits: true, countPartialReversals: true },
    });
    expect(result.effective.cash?.flowOptions).toEqual({
      countPartialReversals: true,
    });
  });

  it("ignoredDepositTxIds зливається як множина add/remove", () => {
    let s = baseState();
    s = apply(
      s,
      { v: 2, cash: { ignoredDeposits: { add: ["d1", "d2"], remove: [] } } },
      T("10:00"),
    );
    s = apply(
      s,
      { v: 2, cash: { ignoredDeposits: { add: [], remove: ["d1"] } } },
      T("10:05"),
    );
    expect(
      (s.prefs["cashOnHand"] as { ignoredDepositTxIds: string[] })
        .ignoredDepositTxIds,
    ).toEqual(["d2"]);
  });

  it("невідомі ключі cashOnHand і prefs_json зберігаються, LWW на ключ", () => {
    const state = baseState();
    (state.prefs["cashOnHand"] as Record<string, unknown>)["futureCash"] = 7;
    state.prefs["futureTop"] = { a: 1 };
    let s = apply(state, { v: 2, cash: { preferForManual: true } }, T("10:00"));
    s = apply(
      s,
      { v: 2, extra: { set: { futureTop: { a: 2 } }, remove: [] } },
      T("10:01"),
    );
    s = apply(
      s,
      { v: 2, cash: { extra: { set: { futureCash: 8 }, remove: [] } } },
      T("10:02"),
    );
    // Старіша запізніла правка того ж ключа програє.
    s = apply(
      s,
      { v: 2, cash: { extra: { set: { futureCash: 1 }, remove: [] } } },
      T("10:00"),
    );
    expect(s.prefs["futureTop"]).toEqual({ a: 2 });
    expect(
      (s.prefs["cashOnHand"] as Record<string, unknown>)["futureCash"],
    ).toBe(8);
    // Невідоме не затирається дельтою готівки без цього ключа.
    s = apply(
      s,
      { v: 2, cash: { countAsExpense: { add: ["x"], remove: [] } } },
      T("10:03"),
    );
    expect(
      (s.prefs["cashOnHand"] as Record<string, unknown>)["futureCash"],
    ).toBe(8);
  });
});

describe("межа міток", () => {
  it("під час обрізки зберігає новішу стару мітку без тега пристрою", () => {
    const retained = "e:retained";
    const state: FinykPrefsState = {
      ...blank(),
      excluded: ["retained"],
      prefs: { _sync: { ts: { [retained]: 3000 } } },
    };
    const incoming = Array.from({ length: 2000 }, (_, i) => `tx${i}`);
    const merged = apply(
      state,
      { v: 2, excluded: { add: incoming, remove: [] } },
      2000,
    );
    const meta = readMeta(merged.prefs);
    expect(meta.floor).toBe(2000);
    expect(meta.ts[retained]).toBe(3000);
    expect(meta.dv).not.toHaveProperty(retained);
    expect(merged.excluded).toContain("retained");
  });

  it("не росте безмежно: лишаються найновіші", () => {
    let s = baseState();
    for (let i = 0; i < 2100; i++) s = apply(s, exclude(`t${i}`), 1000 + i);
    expect(Object.keys(readMeta(s.prefs).ts).length).toBeLessThanOrEqual(2000);
    expect(readMeta(s.prefs).ts["e:t2099"]).toBe(3099);
  });

  it("обрізка піднімає floor: видалене правило не воскресає запізнілим upsert", () => {
    // Видалення r1 (ts=1000), 2000 виключень (ts=2000), запізнілий upsert r1 (ts=900).
    let s = baseState();
    s = apply(s, { v: 2, rules: { upsert: [], remove: ["mr_1"] } }, 1000);
    const ids = Array.from({ length: 2000 }, (_, i) => `tx${i}`);
    s = apply(s, { v: 2, excluded: { add: ids, remove: [] } }, 2000);
    expect(readMeta(s.prefs).floor).toBeGreaterThanOrEqual(1000);
    s = apply(
      s,
      { v: 2, rules: { upsert: [rule("mr_1", "сільпо", "cafe")], remove: [] } },
      900,
    );
    expect(
      (s.prefs["merchantRules"] as { id: string }[]).map((r) => r.id),
    ).toEqual(["mr_2"]);
  });
});

describe("відкинуті за floor правки", () => {
  it("правка з міткою не новішою за floor рахується в droppedByFloor і стан не змінює", () => {
    const state: FinykPrefsState = {
      ...blank(),
      prefs: { _sync: { floor: 5000, ts: {}, dv: {} } },
    };
    const res = mergeFinykPrefsDelta(
      state,
      { v: 2, excluded: { add: ["a", "b"], remove: [] } },
      4000,
    );
    expect(res.droppedByFloor).toBe(2);
    expect(res.state.excluded).toEqual([]);
    expect(res.effective.excluded).toBeUndefined();
    const fresh = mergeFinykPrefsDelta(
      state,
      { v: 2, excluded: { add: ["a"], remove: [] } },
      6000,
    );
    expect(fresh.droppedByFloor).toBe(0);
    expect(fresh.state.excluded).toEqual(["a"]);
  });
});
