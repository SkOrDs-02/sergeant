import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { INTERNAL_TRANSFER_ID } from "../constants";
import {
  findInternalTransferSuggestions,
  transferSuggestionPairKey,
} from "./transferMatching";
import type { Transaction } from "./types";

const T0 = Date.UTC(2026, 9, 25, 6) / 1000;
const DESCRIPTIONS = [
  "Переказ на картку",
  "З білої картки",
  "Сільпо",
  "Поповнення «Ціль»",
  "",
];

// Ворожі нічиї: мало сум, мало рахунків, часті збіги секунд.
const txArb = fc.uniqueArray(
  fc.record({
    id: fc.string({ minLength: 1, maxLength: 4 }),
    amount: fc
      .tuple(fc.constantFrom(1, -1), fc.constantFrom(10_000, 25_050, 100_000))
      .map(([s, a]) => s * a),
    // До 8 годин кроком 30 хв: вікно пари 6 годин, тож частина ніг поза ним.
    time: fc.integer({ min: 0, max: 16 }).map((h) => T0 + h * 1_800),
    accountId: fc.constantFrom("black", "white", "jar-1"),
    description: fc.constantFrom(...DESCRIPTIONS),
  }),
  { selector: (t) => t.id, maxLength: 24 },
);

function asTx(
  rows: readonly {
    id: string;
    amount: number;
    time: number;
    accountId: string;
    description: string;
  }[],
): Transaction[] {
  return rows.map((r) => ({ ...r }) as unknown as Transaction);
}

function keysOf(
  list: ReturnType<typeof findInternalTransferSuggestions>,
): string[] {
  return list.map(transferSuggestionPairKey).sort();
}

describe("findInternalTransferSuggestions: властивості", () => {
  it("кожна операція в щонайбільше одній пропозиції, ноги протилежні й рівні", () => {
    fc.assert(
      fc.property(txArb, (rows) => {
        const out = findInternalTransferSuggestions(asTx(rows), {
          jarAccountIds: ["jar-1"],
        });
        const seen = new Set<string>();
        for (const s of out) {
          expect(seen.has(s.outgoing.id)).toBe(false);
          expect(seen.has(s.incoming.id)).toBe(false);
          seen.add(s.outgoing.id);
          seen.add(s.incoming.id);
          expect(s.outgoing.amount).toBeLessThan(0);
          expect(s.incoming.amount).toBeGreaterThan(0);
          expect(Math.abs(s.outgoing.amount)).toBe(s.incoming.amount);
          expect(s.amountMinor).toBe(s.incoming.amount);
          expect(s.timeDeltaSeconds).toBeGreaterThanOrEqual(0);
        }
      }),
    );
  });

  it("результат не залежить від порядку входу", () => {
    fc.assert(
      fc.property(txArb, (rows) => {
        const a = findInternalTransferSuggestions(asTx(rows), {
          jarAccountIds: ["jar-1"],
        });
        const b = findInternalTransferSuggestions(asTx([...rows].reverse()), {
          jarAccountIds: ["jar-1"],
        });
        expect(b.map(transferSuggestionPairKey)).toEqual(
          a.map(transferSuggestionPairKey),
        );
      }),
    );
  });

  it("підтверджена пара не повертається, а її ноги не стають чужими партнерами", () => {
    fc.assert(
      fc.property(txArb, (rows) => {
        const txs = asTx(rows);
        const first = findInternalTransferSuggestions(txs, {
          jarAccountIds: ["jar-1"],
        });
        const txCategories: Record<string, string> = {};
        for (const s of first) {
          txCategories[s.outgoing.id] = INTERNAL_TRANSFER_ID;
          txCategories[s.incoming.id] = INTERNAL_TRANSFER_ID;
        }
        const second = findInternalTransferSuggestions(txs, {
          jarAccountIds: ["jar-1"],
          txCategories,
        });
        for (const s of second) {
          expect(txCategories[s.outgoing.id]).toBeUndefined();
          expect(txCategories[s.incoming.id]).toBeUndefined();
        }
      }),
    );
  });

  it("дві однакові вхідні ноги на одну вихідну дають нічию, а не вгадування", () => {
    const txs = asTx([
      {
        id: "out",
        amount: -10_000,
        time: T0,
        accountId: "black",
        description: "Переказ на картку",
      },
      {
        id: "in1",
        amount: 10_000,
        time: T0 + 60,
        accountId: "white",
        description: "Переказ з картки",
      },
      {
        id: "in2",
        amount: 10_000,
        time: T0 + 60,
        accountId: "white",
        description: "Переказ з картки",
      },
    ]);
    expect(findInternalTransferSuggestions(txs)).toEqual([]);
  });
});

/** Типова історія: щодня покупки й кілька переказів картка ↔ банка. */
function syntheticHistory(n: number): Transaction[] {
  const out: Transaction[] = [];
  for (let i = 0; i < n; i++) {
    const day = Math.floor(i / 20);
    const time = T0 - day * 86_400 + (i % 20) * 1_200;
    const kind = i % 10;
    if (kind === 0) {
      out.push({
        id: `o${i}`,
        amount: -50_000,
        time,
        accountId: "black",
        description: "Переказ на картку",
      } as unknown as Transaction);
    } else if (kind === 1) {
      out.push({
        id: `i${i}`,
        amount: 50_000,
        time: time - 60,
        accountId: "jar-1",
        description: "З чорної картки",
      } as unknown as Transaction);
    } else {
      out.push({
        id: `p${i}`,
        amount: -(1_000 + (i % 97) * 100),
        time,
        accountId: "black",
        description: "Сільпо",
      } as unknown as Transaction);
    }
  }
  return out;
}

function timeIt(fn: () => unknown): number {
  const started = performance.now();
  fn();
  return performance.now() - started;
}

describe("findInternalTransferSuggestions: обсяг", () => {
  // Історія за кілька років це десятки тисяч операцій, а екран Операцій
  // рахує пропозиції на кожну зміну списку. Квадратичний перебір пар на 4n
  // дає x16 часу; лінійно-логарифмічний не більше ~x6, межа x10 лишає запас на шум.
  it("час росте майже лінійно: n=12 500 проти 4n=50 000", () => {
    const small = syntheticHistory(12_500);
    const large = syntheticHistory(50_000);
    findInternalTransferSuggestions(small, { jarAccountIds: ["jar-1"] });
    const tSmall = timeIt(() =>
      findInternalTransferSuggestions(small, { jarAccountIds: ["jar-1"] }),
    );
    const tLarge = timeIt(() =>
      findInternalTransferSuggestions(large, { jarAccountIds: ["jar-1"] }),
    );
    expect(tLarge).toBeLessThan(Math.max(tSmall, 50) * 10);
  }, 60_000);

  it("на 50 000 операцій пари знаходяться, і жодна операція не двічі", () => {
    const out = findInternalTransferSuggestions(syntheticHistory(50_000), {
      jarAccountIds: ["jar-1"],
    });
    expect(out.length).toBeGreaterThan(0);
    const ids = keysOf(out).flatMap((k) => k.split(":"));
    expect(new Set(ids).size).toBe(ids.length);
  }, 60_000);
});
