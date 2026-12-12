import { describe, it, expect } from "vitest";
import {
  getFrequentCategories,
  getFrequentMerchants,
  manualCategoryToCanonicalId,
} from "./personalization.js";

// Зручний helper: робить банківську транзакцію-витрату у canonical-формі
// finyk (amount у копійках, time у секундах).
type BankTxOverrides = { id?: string; dateMs?: number } & Record<
  string,
  unknown
>;
function bankTx(overrides: BankTxOverrides = {}) {
  return {
    id: overrides.id || Math.random().toString(36).slice(2),
    amount: -10000,
    time: Math.floor((overrides.dateMs ?? Date.now()) / 1000),
    description: "Test",
    mcc: 0,
    ...overrides,
  };
}

type ManualOverrides = { id?: string; date?: string } & Record<string, unknown>;
function manual(overrides: ManualOverrides = {}) {
  return {
    id: overrides.id || Math.random().toString(36).slice(2),
    date: overrides.date || new Date().toISOString(),
    description: "ATB",
    amount: 100,
    category: "їжа",
    ...overrides,
  };
}

describe("manualCategoryToCanonicalId", () => {
  it("мапить стандартні підписи на canonical id", () => {
    expect(manualCategoryToCanonicalId("їжа")).toBe("food");
    expect(manualCategoryToCanonicalId("Транспорт")).toBe("transport");
    expect(manualCategoryToCanonicalId("інше")).toBe("other");
  });

  it("невідомі підписи лишає як є (нижній регістр)", () => {
    expect(manualCategoryToCanonicalId("Кальян")).toBe("кальян");
  });

  // Регресія 2026-08-13: мапа знала лише УКРАЇНСЬКІ підписи Ер 1–2, тож
  // слаги Ери 3 проходили крізь неї як є. `groceries`, `cafe` і `tech`
  // осідали окремими «категоріями», яких немає в MCC-каталозі: ліміт на
  // «Кафе та ресторани» (`restaurant`) не бачив ручних витрат зі слагом
  // `cafe`, а продукти й їжа рахувались як дві різні звички.
  it("зводить слаги Ери 3 до канонічної категорії", () => {
    expect(manualCategoryToCanonicalId("groceries")).toBe("food");
    expect(manualCategoryToCanonicalId("cafe")).toBe("restaurant");
    expect(manualCategoryToCanonicalId("tech")).toBe("tech");
    expect(manualCategoryToCanonicalId("tech", "2026-08-31T12:00:00Z")).toBe(
      "shopping",
    );
    expect(manualCategoryToCanonicalId("tech", "2026-09-01T12:00:00Z")).toBe(
      "tech",
    );
  });

  it("слаги, що збігаються з канонічним id, не змінюються", () => {
    for (const slug of ["food", "transport", "health", "travel", "other"]) {
      expect(manualCategoryToCanonicalId(slug)).toBe(slug);
    }
  });

  it("пусті значення → other", () => {
    expect(manualCategoryToCanonicalId("")).toBe("other");
    expect(manualCategoryToCanonicalId(undefined)).toBe("other");
  });
});

describe("getFrequentCategories", () => {
  const now = new Date("2025-03-15T12:00:00Z");

  it("порожні входи → порожній масив", () => {
    expect(getFrequentCategories([], [], { now })).toEqual([]);
    expect(getFrequentCategories(null, null, { now })).toEqual([]);
  });

  it("рахує частоту по банку і manual разом", () => {
    const txs = [
      bankTx({
        id: "t1",
        amount: -20000,
        dateMs: now.getTime() - 2 * 86400000,
        mcc: 5411,
        description: "АТБ",
      }),
      bankTx({
        id: "t2",
        amount: -15000,
        dateMs: now.getTime() - 5 * 86400000,
        mcc: 5411,
        description: "Сільпо",
      }),
      bankTx({
        id: "t3",
        amount: -30000,
        dateMs: now.getTime() - 1 * 86400000,
        mcc: 4121,
        description: "Bolt",
      }),
    ];
    const manuals = [
      manual({
        id: "m1",
        amount: 120,
        category: "їжа",
        date: new Date(now.getTime() - 3 * 86400000).toISOString(),
      }),
    ];
    const result = getFrequentCategories(txs as never, manuals as never, {
      now,
    });
    const ids = result.map((r) => r.id);
    expect(ids[0]).toBe("food"); // 3 використання (2 банк + 1 manual)
    expect(result[0]!.count).toBe(3);
    expect(ids).toContain("transport");
  });

  it("ігнорує операції поза вікном", () => {
    const txs = [
      bankTx({
        id: "old",
        mcc: 5411,
        dateMs: now.getTime() - 120 * 86400000,
      }),
      bankTx({
        id: "new",
        mcc: 5411,
        dateMs: now.getTime() - 2 * 86400000,
      }),
    ];
    const res = getFrequentCategories(txs as never, [], {
      now,
      windowDays: 60,
    });
    expect(res[0]!.count).toBe(1);
  });

  it("ігнорує виключені id", () => {
    const txs = [
      bankTx({ id: "x", mcc: 5411, dateMs: now.getTime() }),
      bankTx({ id: "y", mcc: 5411, dateMs: now.getTime() }),
    ];
    const res = getFrequentCategories(txs as never, [], {
      now,
      excludedTxIds: new Set(["x"]),
    });
    expect(res[0]!.count).toBe(1);
  });

  it("поважає overrides з txCategories", () => {
    const txs = [
      bankTx({
        id: "t1",
        mcc: 5411,
        description: "АТБ",
        dateMs: now.getTime(),
      }),
    ];
    const res = getFrequentCategories(txs as never, [], {
      now,
      txCategories: { t1: "entertainment" },
    });
    expect(res[0]!.id).toBe("entertainment");
  });

  it("resolves an unrecognized manual category label via the manualLabel fallback", () => {
    const manuals = [
      manual({ category: "Кальян", amount: 50 }), // unmapped, not a canonical MCC id
    ];
    const res = getFrequentCategories([], manuals as never, { now });
    expect(res[0]!.id).toBe("кальян");
    expect(res[0]!.label).toBe("Кальян");
  });

  it("breaks a count tie by total spent, then by most-recent use", () => {
    const txs = [
      // "food" (mcc 5411): 1 use, small amount, oldest
      bankTx({
        id: "t1",
        mcc: 5411,
        amount: -5000,
        dateMs: now.getTime() - 10 * 86400000,
      }),
      // "transport" (mcc 4121): 1 use, larger amount, more recent
      bankTx({
        id: "t2",
        mcc: 4121,
        amount: -50000,
        dateMs: now.getTime() - 1 * 86400000,
      }),
    ];
    const res = getFrequentCategories(txs as never, [], { now });
    expect(res[0]!.id).toBe("transport"); // ties on count(1), wins on total
    expect(res[1]!.id).toBe("food");
  });
});

describe("getFrequentMerchants", () => {
  const now = new Date("2025-03-15T12:00:00Z");

  it("групує повторення одного мерчанта", () => {
    const txs = [
      bankTx({
        id: "a",
        description: "АТБ",
        amount: -10000,
        dateMs: now.getTime() - 1 * 86400000,
        mcc: 5411,
      }),
      bankTx({
        id: "b",
        description: "атб  ",
        amount: -20000,
        dateMs: now.getTime() - 2 * 86400000,
        mcc: 5411,
      }),
      bankTx({
        id: "c",
        description: "Сільпо",
        amount: -50000,
        dateMs: now.getTime(),
        mcc: 5411,
      }),
    ];
    const res = getFrequentMerchants(txs as never, [], { now });
    // АТБ — 2 хіти → у топі; Сільпо — 1, отже відфільтрований (threshold = 2).
    expect(res.length).toBe(1);
    expect(res[0]!.count).toBe(2);
    expect(res[0]!.total).toBe(300);
    expect(res[0]!.suggestedCategoryId).toBe("food");
  });

  it("manual-витрати рахуються разом із банковими", () => {
    const txs = [
      bankTx({
        id: "a",
        description: "Bolt",
        amount: -10000,
        dateMs: now.getTime(),
        mcc: 4121,
      }),
    ];
    const manuals = [
      manual({
        description: "bolt",
        amount: 200,
        category: "транспорт",
        date: new Date(now.getTime() - 1 * 86400000).toISOString(),
      }),
    ];
    const res = getFrequentMerchants(txs as never, manuals as never, { now });
    expect(res[0]!.count).toBe(2);
    expect(res[0]!.suggestedCategoryId).toBe("transport");
  });

  it("поважає limit", () => {
    const txs: ReturnType<typeof bankTx>[] = [];
    for (let i = 0; i < 10; i++) {
      txs.push(
        bankTx({
          id: `m${i}a`,
          description: `Merchant_${i}`,
          dateMs: now.getTime() - i * 86400000,
          mcc: 5411,
        }),
      );
      txs.push(
        bankTx({
          id: `m${i}b`,
          description: `Merchant_${i}`,
          dateMs: now.getTime() - i * 86400000,
          mcc: 5411,
        }),
      );
    }
    const res = getFrequentMerchants(txs as never, [], { now, limit: 3 });
    expect(res).toHaveLength(3);
  });
});

describe("ручні надходження не формують частих витрат", () => {
  const now = new Date("2025-03-15T12:00:00Z");
  const day = (n: number) =>
    new Date(now.getTime() - n * 86400000).toISOString();
  const entries = [
    manual({
      id: "s1",
      date: day(1),
      description: "Зарплата",
      amount: 50000,
      category: "salary",
      kind: "income",
    }),
    manual({
      id: "s2",
      date: day(2),
      description: "Зарплата",
      amount: 50000,
      category: "salary",
      kind: "income",
    }),
    manual({
      id: "f1",
      date: day(3),
      description: "АТБ",
      amount: 200,
      category: "food",
    }),
    manual({
      id: "f2",
      date: day(4),
      description: "АТБ",
      amount: 150,
      category: "food",
    }),
  ];

  it("категорії: зарплата не очолює список", () => {
    const top = getFrequentCategories([], entries, { now });
    expect(top.map((c) => c.id)).toEqual(["food"]);
  });

  it("мерчанти: «Зарплата» не потрапляє в часті", () => {
    const top = getFrequentMerchants([], entries, { now });
    expect(top.map((m) => m.key)).toEqual(["атб"]);
  });
});
