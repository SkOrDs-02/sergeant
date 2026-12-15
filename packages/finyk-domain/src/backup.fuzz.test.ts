import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";

import { normalizeFinykBackupWithReport, type FinykBackup } from "./backup";

/** Або звичайна помилка з текстом для людини, або стан; ніколи інший виняток. */
function tryNormalize(input: unknown): FinykBackup | null {
  try {
    return normalizeFinykBackupWithReport(input).backup;
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message.length).toBeGreaterThan(0);
    return null;
  }
}

const UNSAFE = ["__proto__", "constructor", "prototype"];

function assertCleanBackup(b: FinykBackup): void {
  for (const row of b.budgets ?? []) {
    const limit = (row as { limit?: unknown }).limit;
    if (limit !== undefined) {
      expect(typeof limit).toBe("number");
      expect(Number.isFinite(limit)).toBe(true);
      expect(limit as number).toBeGreaterThanOrEqual(0);
    }
  }
  for (const row of b.manualExpenses ?? []) {
    const amount = (row as { amount?: unknown }).amount;
    if (amount !== undefined) {
      expect(typeof amount).toBe("number");
      expect(Number.isFinite(amount)).toBe(true);
    }
  }
  for (const row of b.subscriptions ?? []) {
    const day = (row as { billingDay?: unknown }).billingDay;
    if (day !== undefined) {
      expect(Number.isInteger(day)).toBe(true);
      expect(day as number).toBeGreaterThanOrEqual(1);
      expect(day as number).toBeLessThanOrEqual(31);
    }
  }
  for (const parts of Object.values(b.txSplits ?? {})) {
    for (const p of parts as { categoryId: unknown; amount: unknown }[]) {
      expect(typeof p.categoryId).toBe("string");
      expect(typeof p.amount).toBe("number");
      expect(Number.isFinite(p.amount) && (p.amount as number) > 0).toBe(true);
    }
  }
  for (const v of Object.values(b.txCategories ?? {}))
    expect(typeof v).toBe("string");
  for (const map of [
    b.txCategories,
    b.txSplits,
    b.txNotes,
    b.txTags,
    b.monthlyPlan,
  ]) {
    for (const key of UNSAFE) {
      expect(Object.prototype.hasOwnProperty.call(map ?? {}, key)).toBe(false);
    }
  }
}

const VALID: FinykBackup = {
  version: 3,
  budgets: [
    { id: "b1", type: "limit", categoryId: "food", limit: 5_000 },
    { id: "g1", type: "goal", name: "Відпустка", targetAmount: 30_000 },
  ],
  subscriptions: [
    { id: "s1", name: "Netflix", billingDay: 15, keyword: "netflix" },
  ],
  manualExpenses: [
    { id: "e1", amount: 150.5, date: "2026-03-29", category: "food" },
  ],
  manualAssets: [{ id: "a1", name: "Депозит", amount: 10_000 }],
  manualDebts: [{ id: "d1", name: "Кредит", totalAmount: 2_000 }],
  receivables: [{ id: "r1", name: "Друг", amount: 500 }],
  hiddenAccounts: ["acc"],
  hiddenTxIds: ["t1"],
  excludedStatTxIds: ["t2"],
  monthlyPlan: { income: "40000", expense: 25_000, savings: "" },
  txCategories: { t3: "transport" },
  txSplits: {
    t4: [
      { categoryId: "food", amount: 100 },
      { categoryId: "health", amount: 50.25 },
    ],
  },
  txNotes: { t5: "нотатка" },
  txTags: { t6: ["відпустка"] },
  customCategories: [{ id: "c1", label: "Своє" }],
  dismissedRecurring: ["netflix"],
  merchantRules: [
    { merchantKey: "сільпо", categoryId: "food", kind: "expense" },
  ],
  cashOnHand: {
    initialAmount: 100_000,
    createdAt: 1_790_000_000_000,
    adjustments: [],
  },
};

/** Шлях у валідному бекапі, куди мутація кладе довільне значення. */
const PATHS: readonly (readonly (string | number)[])[] = [
  ["version"],
  ["budgets"],
  ["budgets", 0, "limit"],
  ["budgets", 1, "limit"],
  ["budgets", 0, "id"],
  ["subscriptions", 0, "billingDay"],
  ["manualExpenses", 0, "amount"],
  ["manualExpenses", 0],
  ["hiddenTxIds", 0],
  ["monthlyPlan", "income"],
  ["monthlyPlan"],
  ["txCategories", "t3"],
  ["txSplits", "t4"],
  ["txSplits", "t4", 1, "amount"],
  ["txNotes", "t5"],
  ["txTags", "t6", 0],
  ["customCategories", 0, "label"],
  ["cashOnHand", "initialAmount"],
  ["cashOnHand", "adjustments"],
  ["merchantRules", 0],
];

function mutate(path: readonly (string | number)[], value: unknown): unknown {
  const copy = JSON.parse(JSON.stringify(VALID)) as Record<string, unknown>;
  let node: Record<string | number, unknown> = copy;
  for (const step of path.slice(0, -1))
    node = node[step] as Record<string | number, unknown>;
  node[path[path.length - 1] as string | number] = value;
  return copy;
}

const hostileValue = fc.oneof(
  fc.anything(),
  fc.constantFrom(
    Number.NaN,
    Infinity,
    -Infinity,
    -0,
    1e308,
    -1,
    "1 500",
    "0x10",
    "1e3",
    "",
    " ",
    null,
  ),
);

describe("normalizeFinykBackup: довільний вхід", () => {
  afterEach(() => {
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  it("будь-яке JSON-значення: типізована відмова або чистий стан", () => {
    fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        const b = tryNormalize(value);
        if (b) assertCleanBackup(b);
      }),
    );
  });

  it("будь-яке значення JS, зокрема обʼєкти без прототипу", () => {
    fc.assert(
      fc.property(
        fc.anything({
          withNullPrototype: true,
          withBoxedValues: true,
          withMap: true,
        }),
        (value) => {
          const b = tryNormalize(value);
          if (b) assertCleanBackup(b);
        },
      ),
    );
  });

  it("мутація одного поля валідного бекапу: відмова або чистий стан", () => {
    fc.assert(
      fc.property(fc.constantFrom(...PATHS), hostileValue, (path, value) => {
        const b = tryNormalize(mutate(path, value));
        if (b) assertCleanBackup(b);
      }),
    );
  });

  it("нормалізований бекап, записаний і прочитаний знову, не змінюється", () => {
    fc.assert(
      fc.property(fc.constantFrom(...PATHS), hostileValue, (path, value) => {
        const first = tryNormalize(mutate(path, value));
        if (!first) return;
        const again = normalizeFinykBackupWithReport(
          JSON.parse(JSON.stringify(first)),
        );
        expect(again.backup).toEqual(JSON.parse(JSON.stringify(first)));
        expect(again.report).toEqual({ dropped: {}, fixed: {} });
      }),
    );
  });

  it("ключ __proto__ з файлу не підміняє прототип", () => {
    const text =
      '{"txCategories":{"__proto__":{"polluted":"yes"},"t":"food"},"txSplits":{"__proto__":[{"categoryId":"food","amount":1}]},"monthlyPlan":{"__proto__":{"polluted":1}}}';
    const b = normalizeFinykBackupWithReport(JSON.parse(text)).backup;
    expect(b.txCategories).toEqual({ t: "food" });
    expect(Object.getPrototypeOf(b.txCategories)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });
});
