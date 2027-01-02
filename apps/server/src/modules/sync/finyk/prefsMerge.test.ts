import { emptyPrefsColumns } from "@sergeant/finyk-domain/domain/prefsDelta";
import { describe, expect, it } from "vitest";

import {
  deviceTag,
  FINYK_PREFS_META_MAX,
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

describe("stripPrefsRowMeta", () => {
  it("вирізає службові мітки з обʼєкта, не змінюючи рядок БД", () => {
    const meta = Object.freeze({ floor: 123 });
    const prefs = Object.freeze({ merchantRules: [], _sync: meta });
    const row = Object.freeze({ prefs_json: prefs, show_balance: false });

    const stripped = stripPrefsRowMeta(row);

    expect(stripped).toEqual({
      prefs_json: { merchantRules: [] },
      show_balance: false,
    });
    expect(stripped).not.toBe(row);
    expect(row.prefs_json._sync).toBe(meta);
  });

  it("залишає рядок зі скалярним значенням JSONB без змін", () => {
    const row = { prefs_json: false, show_balance: true };
    expect(stripPrefsRowMeta(row)).toBe(row);
  });

  it.each(["{", "null", "42", '"старий формат"', "[]"])(
    "зберігає prefs_json без обʼєкта міток (%s) без змін",
    (raw) => {
      const row = { prefs_json: raw, show_balance: true };

      expect(stripPrefsRowMeta(row)).toBe(row);
      expect(row.prefs_json).toBe(raw);
    },
  );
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

describe("мітки синхронізації старих пристроїв", () => {
  it("з однаковим часом правка без id пристрою не витісняє правку з тегом", () => {
    const now = T("10:00");
    const fromPhone = mergeFinykPrefsDelta(
      blank(),
      { v: 2, scalars: { showBalance: false } },
      now,
      deviceTag("phone"),
    );

    const withoutDevice = mergeFinykPrefsDelta(
      fromPhone.state,
      { v: 2, scalars: { showBalance: true } },
      now,
      deviceTag(null),
    );

    expect(withoutDevice.state.showBalance).toBe(false);
    expect(withoutDevice.effective).toEqual({ v: 2 });
  });

  it("зливає рядок зі старими мітками без тегів і зберігає їх при обрізці", () => {
    const now = T("10:00");
    const excluded = Array.from(
      { length: FINYK_PREFS_META_MAX - 2 },
      (_, i) => `old-tx-${i}`,
    );
    const stored: FinykPrefsState = {
      ...blank(),
      excluded,
      monthlyPlanJson: '{"income":10000}',
      prefs: {
        _sync: {
          floor: 0,
          ts: {
            "s:bal": now,
            "s:plan": now,
            ...Object.fromEntries(excluded.map((id) => [`e:${id}`, now])),
          },
        },
      },
    };
    const phone = deviceTag("phone");

    const tied = mergeFinykPrefsDelta(
      stored,
      { v: 2, scalars: { showBalance: false } },
      now,
      phone,
    );
    expect(tied.state.showBalance).toBe(false);

    const compacted = mergeFinykPrefsDelta(
      tied.state,
      exclude("new-tx"),
      T("10:01"),
      phone,
    );
    const meta = readMeta(compacted.state.prefs);

    expect(compacted.state.monthlyPlanJson).toBe(stored.monthlyPlanJson);
    expect(compacted.state.excluded).toContain("new-tx");
    expect(Object.keys(meta.ts)).toHaveLength(FINYK_PREFS_META_MAX);
    expect(meta.floor).toBe(now);
    expect(meta.ts["s:plan"]).toBe(now);
    expect(meta.dv).not.toHaveProperty("s:plan");
    expect(meta.dv["s:bal"]).toBe(phone);
  });
});

it("видалення без ідентичності для порожнього рахунку не створює мітки", () => {
  const raw = { v: 2, cash: { clear: true } };
  const delta = parseFinykPrefsDelta(raw);
  expect(delta).toEqual(raw);
  if (!delta) throw new Error("delta must parse");
  const cleared = mergeFinykPrefsDelta(blank(), delta, T("10:00"));

  expect(cashOf2(cleared.state)).toBeUndefined();
  expect(cleared.effective).toEqual({ v: 2 });
  expect(readMeta(cleared.state.prefs).ts).toEqual({});
});

it("валідує нову дельту над старим списком з пошкодженими правилами", () => {
  const keep = rule("r1", "магазин");
  const incoming = rule("r2", "кавʼярня", "cafe");
  const stored: FinykPrefsState = {
    ...blank(),
    prefs: { merchantRules: [null, {}, keep] },
  };

  const next = apply(
    stored,
    { v: 2, rules: { upsert: [incoming], remove: [] } },
    T("10:00"),
  );

  expect(next.prefs["merchantRules"]).toEqual([keep, incoming]);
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

  it("перший старий знімок додає рахунок, якщо готівку ще не видаляли", () => {
    const state = apply(blank(), exclude("tx-keep"), T("10:00"));
    expect(readMeta(state.prefs).ts).not.toHaveProperty("cdel");

    const snapshot = cols({
      cashOnHand: { initialAmount: 1200, createdAt: 2000 },
    });
    const merged = leg(state, snapshot, T("10:01"));

    expect(cashOf2(merged)).toMatchObject({
      initialAmount: 1200,
      createdAt: 2000,
    });
    expect(merged.excluded).toEqual(["tx-keep"]);
    expect(readMeta(merged.prefs).ts["ca:2000"]).toBe(T("10:01"));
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

  it.each([
    ["10:01", false],
    ["10:02", false],
    ["10:03", true],
  ])(
    "приймає старий знімок з іншим рахунком лише після видалення (%s)",
    (opTime, acceptsCash) => {
      const previous = apply(
        blank(),
        { v: 2, cash: { create: { initialAmount: 900, createdAt: 1000 } } },
        T("10:00"),
      );
      const deleted = apply(
        previous,
        { v: 2, cash: { clear: true, baseCreatedAt: 1000 } },
        T("10:02"),
      );
      const snapshot = cols({
        cashOnHand: {
          initialAmount: 1200,
          createdAt: 2000,
          adjustments: [{ id: "cash-adjustment", amount: 500, at: 2100 }],
        },
      });
      const merged = mergeFinykPrefsDelta(
        deleted,
        legacyFullToDelta(snapshot),
        T(opTime),
        "",
        { legacy: true },
      );

      if (acceptsCash) {
        expect(cashOf2(merged.state)).toMatchObject({
          initialAmount: 1200,
          createdAt: 2000,
          adjustments: [{ id: "cash-adjustment", amount: 500, at: 2100 }],
        });
        expect(merged.effective.cash?.create?.createdAt).toBe(2000);
      } else {
        expect(cashOf2(merged.state)).toBeUndefined();
        expect(merged.effective.cash).toBeUndefined();
      }
    },
  );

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

  it("старий знімок не відновлює зняте виключення й скасоване відхилення підписки", () => {
    const first = apply(
      blank(),
      {
        v: 2,
        excluded: { add: ["tx-restored"], remove: [] },
        dismissed: { add: ["sub-restored"], remove: [] },
      },
      T("10:00"),
    );
    const restored = apply(
      first,
      {
        v: 2,
        excluded: { add: [], remove: ["tx-restored"] },
        dismissed: { add: [], remove: ["sub-restored"] },
      },
      T("10:01"),
    );

    const uploaded = leg(
      restored,
      cols(
        {},
        {
          excluded: ["tx-restored", "tx-new"],
          dismissed: ["sub-restored", "sub-new"],
        },
      ),
      T("10:03"),
    );

    expect(uploaded.excluded).toEqual(["tx-new"]);
    expect(uploaded.dismissed).toEqual(["sub-new"]);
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

it("давнє видалення сумісного поля не стирає новіший запис", () => {
  const state = apply(
    blank(),
    { v: 2, extra: { set: { futureTop: "new" }, remove: [] } },
    T("10:02"),
  );
  const remove: FinykPrefsDelta = {
    v: 2,
    extra: { set: {}, remove: ["futureTop"] },
  };

  const stale = mergeFinykPrefsDelta(state, remove, T("10:01"));
  expect(stale.effective.extra).toBeUndefined();
  expect(stale.state.prefs["futureTop"]).toBe("new");

  const fresh = mergeFinykPrefsDelta(state, remove, T("10:03"));
  expect(fresh.effective.extra).toEqual(remove.extra);
  expect(fresh.state.prefs).not.toHaveProperty("futureTop");
});

describe("злиття над пошкодженими мітками сервера", () => {
  const currentRule = rule("r1", "магазин");

  it("зберігає правило й приймає дельту, коли карта міток пошкоджена", () => {
    const stored: FinykPrefsState = {
      ...blank(),
      prefs: {
        merchantRules: [currentRule],
        _sync: { floor: "пошкоджене значення", ts: null, dv: [] },
      },
    };
    const opTime = T("10:01");

    const merged = apply(stored, exclude("tx-new"), opTime);

    expect(merged.prefs["merchantRules"]).toEqual([currentRule]);
    expect(merged.excluded).toEqual(["tx-new"]);
    expect(merged.prefs["_sync"]).toEqual({
      floor: 0,
      ts: { "e:tx-new": opTime },
      dv: { "e:tx-new": "" },
    });
  });

  it("зберігає справні мітки поруч із пошкодженими значеннями", () => {
    const ruleTime = T("10:00");
    const stored: FinykPrefsState = {
      ...blank(),
      prefs: {
        merchantRules: [currentRule],
        _sync: {
          floor: 0,
          ts: { "r:r1": ruleTime, "r:r2": "не час" },
          dv: { "r:r1": "phone", "r:r2": 42 },
        },
      },
    };
    const opTime = T("10:01");

    const merged = apply(stored, exclude("tx-new"), opTime);

    expect(merged.prefs["merchantRules"]).toEqual([currentRule]);
    expect(merged.excluded).toEqual(["tx-new"]);
    expect(merged.prefs["_sync"]).toEqual({
      floor: 0,
      ts: { "r:r1": ruleTime, "e:tx-new": opTime },
      dv: { "r:r1": "phone", "e:tx-new": "" },
    });
  });
});

describe("межа міток", () => {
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
