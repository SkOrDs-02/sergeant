import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";

import {
  filterTransactionsBySearch,
  normalizeSearchQuery,
} from "./transactionSearch";
import {
  filterTransactionsByAdvanced,
  type TxAdvancedFilters,
} from "./transactionAdvancedFilters";
import { computeMonthSummaries } from "./transactionsAllScope";
import { computeDaySummary, dayKeyFromTx } from "./transactionsLib";

const WORDS = [
  "Сільпо",
  "АТБ",
  "кава",
  "Їжа",
  "ґудзик",
  "Здоровʼя",
  "здоров'я",
  "(a+)+$",
  "[x]",
  "\\d*",
  ".*",
  "?",
  "a|b",
  "ÉCLAIR",
  "İstanbul",
];

const textArb = fc
  .array(fc.oneof(fc.constantFrom(...WORDS), fc.string({ maxLength: 6 })), {
    maxLength: 4,
  })
  .map((ws) => ws.join(" "));

const txArb = (i: number) =>
  fc
    .record({
      description: textArb,
      merchant: fc.option(textArb, { nil: undefined }),
      amount: fc.oneof(
        fc.integer({ min: -10_000_000, max: 10_000_000 }),
        fc.constantFrom(0, -0, Number.NaN),
      ),
      accountId: fc.option(fc.constantFrom("acc1", "acc2", "acc3"), {
        nil: undefined,
      }),
    })
    .map(
      (r) =>
        ({
          id: `t${i}`,
          time: 1_760_000_000 + i * 600,
          ...r,
        }) as unknown as Transaction,
    );

const listArb = fc
  .integer({ min: 0, max: 40 })
  .chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => txArb(i))));

const tagsArb = fc.dictionary(
  fc.constantFrom(...Array.from({ length: 40 }, (_, i) => `t${i}`)),
  fc.array(fc.constantFrom("Відпустка", "робота", " Дім ", "ДІМ"), {
    maxLength: 3,
  }),
);

const advArb: fc.Arbitrary<TxAdvancedFilters> = fc.record({
  minKop: fc.option(fc.nat({ max: 10_000_000 }), { nil: null }),
  maxKop: fc.option(fc.nat({ max: 10_000_000 }), { nil: null }),
  accountKey: fc.option(fc.constantFrom("acc1", "acc2", "_none"), {
    nil: null,
  }),
  tagKey: fc.option(fc.constantFrom("відпустка", "дім", "робота"), {
    nil: null,
  }),
});

const ids = (l: readonly Transaction[]) => l.map((t) => t.id);

describe("пошук і фільтри Операцій: властивості", () => {
  it("пошук: підмножина зі збереженим порядком, не кидає на regex-символах", () => {
    fc.assert(
      fc.property(listArb, textArb, tagsArb, (list, q, tags) => {
        const out = filterTransactionsBySearch(list, q, { tags });
        const pos = new Map(list.map((t, i) => [t.id, i]));
        let last = -1;
        for (const t of out) {
          const p = pos.get(t.id)!;
          expect(p).toBeGreaterThan(last);
          last = p;
        }
      }),
    );
  });

  it("багатослівний запит дорівнює перетину пошуків по кожному слову", () => {
    fc.assert(
      fc.property(listArb, textArb, tagsArb, (list, q, tags) => {
        const words = normalizeSearchQuery(q).split(" ").filter(Boolean);
        let expected = list;
        for (const w of words)
          expected = filterTransactionsBySearch(expected, w, { tags });
        expect(ids(filterTransactionsBySearch(list, q, { tags }))).toEqual(
          ids(expected),
        );
      }),
    );
  });

  it("регістр і варіанти апострофа не змінюють результату", () => {
    fc.assert(
      fc.property(listArb, textArb, (list, q) => {
        const variants = [
          q.toLocaleUpperCase("uk"),
          q.replace(/'/g, "ʼ"),
          `  ${q.replace(/ /g, "   ")}  `,
        ];
        const base = ids(filterTransactionsBySearch(list, q, {}));
        for (const v of variants) {
          expect(ids(filterTransactionsBySearch(list, v, {}))).toEqual(base);
        }
      }),
    );
  });

  it("розширені фільтри дорівнюють наївному предикату", () => {
    fc.assert(
      fc.property(listArb, advArb, tagsArb, (list, f, tags) => {
        const out = filterTransactionsByAdvanced(list, f, tags);
        const want = list.filter((t) => {
          const abs = Math.abs(Number(t.amount) || 0);
          if (f.minKop !== null && abs < f.minKop) return false;
          if (f.maxKop !== null && abs > f.maxKop) return false;
          const acc = t.accountId ?? "_none";
          if (f.accountKey !== null && acc !== f.accountKey) return false;
          if (
            f.tagKey !== null &&
            !(tags[t.id] ?? []).some(
              (x) => x.trim().toLocaleLowerCase("uk") === f.tagKey,
            )
          ) {
            return false;
          }
          return true;
        });
        expect(ids(out)).toEqual(ids(want));
      }),
    );
  });

  it("пошук і розширені фільтри комутують (логічне «і»)", () => {
    fc.assert(
      fc.property(listArb, textArb, advArb, tagsArb, (list, q, f, tags) => {
        const a = filterTransactionsByAdvanced(
          filterTransactionsBySearch(list, q, { tags }),
          f,
          tags,
        );
        const b = filterTransactionsBySearch(
          filterTransactionsByAdvanced(list, f, tags),
          q,
          { tags },
        );
        expect(ids(a)).toEqual(ids(b));
      }),
    );
  });

  it("підсумки місяців дорівнюють сумі підсумків їхніх днів", () => {
    fc.assert(
      fc.property(listArb, (list) => {
        const clean = list.filter((t) => Number.isFinite(t.amount));
        const byDay = new Map<string, Transaction[]>();
        for (const t of clean) {
          const k = dayKeyFromTx(t.time);
          byDay.set(k, [...(byDay.get(k) ?? []), t]);
        }
        const groups = [...byDay].map(([key, items]) => ({ key, items }));
        const opts = { excludedTxIds: new Set(["t1", "t3"]), txSplits: {} };
        const months = computeMonthSummaries(groups, opts);
        const expected: Record<string, { total: number; count: number }> = {};
        for (const g of groups) {
          const d = computeDaySummary(g.items, opts);
          const m = (expected[g.key.slice(0, 7)] ??= { total: 0, count: 0 });
          m.total += d.total;
          m.count += d.count;
        }
        for (const [k, v] of Object.entries(expected)) {
          expect(months[k]?.total).toBe(v.total);
          expect(months[k]?.count).toBe(v.count);
          expect(Object.is(months[k]?.total, -0)).toBe(false);
        }
      }),
    );
  });
});

function bigList(n: number): Transaction[] {
  return Array.from(
    { length: n },
    (_, i) =>
      ({
        id: `t${i}`,
        time: 1_760_000_000 + i * 60,
        amount: -((i * 7919) % 500_000),
        description: `${WORDS[i % WORDS.length]} покупка №${i}`,
        merchant: i % 3 === 0 ? "ТОВ Сільпо-Фуд" : undefined,
        accountId: `acc${i % 4}`,
      }) as unknown as Transaction,
  );
}

describe("пошук і фільтри Операцій: обсяг", () => {
  it("20 тис. операцій: пошук і фільтри лінійні й укладаються в стелю", () => {
    const tagsFor = (n: number) =>
      Object.fromEntries(
        Array.from({ length: n / 10 }, (_, i) => [`t${i * 10}`, ["Відпустка"]]),
      );
    const run = (n: number) => {
      const list = bigList(n);
      const tags = tagsFor(n);
      const t0 = performance.now();
      const found = filterTransactionsBySearch(list, "сільпо покупка", {
        tags,
      });
      const filtered = filterTransactionsByAdvanced(
        found,
        { minKop: 10_000, maxKop: 400_000, accountKey: "acc0", tagKey: null },
        tags,
      );
      const withTag = filterTransactionsByAdvanced(
        list,
        { minKop: null, maxKop: null, accountKey: null, tagKey: "відпустка" },
        tags,
      );
      const ms = performance.now() - t0;
      expect(withTag).toHaveLength(n / 10);
      expect(filtered.length).toBeGreaterThan(0);
      return ms;
    };
    const best = (n: number) => Math.min(run(n), run(n), run(n));
    const small = best(5_000);
    const big = best(20_000);
    // Лише відносна межа з підлогою 50 мс: абсолютна стеля флакає на спільному раннері.
    expect(big).toBeLessThan(Math.max(small, 50) * 10);
  });

  it("запит на 10 тис. символів і regex-подібний запит не зависають", () => {
    const list = bigList(20_000);
    const t0 = performance.now();
    expect(
      filterTransactionsBySearch(list, "(a+)+$".repeat(2_000), {}),
    ).toEqual([]);
    filterTransactionsBySearch(list, "x".repeat(10_000), {});
    expect(performance.now() - t0).toBeLessThan(5_000);
  });
});
