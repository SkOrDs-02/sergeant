import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { monthKeysOf } from "@sergeant/finyk-domain/domain/analyticsPeriod";

import {
  applyAnalyticsUrl,
  analyticsUrlStateEqual,
  parseAnalyticsUrl,
  type AnalyticsUrlState,
} from "./analyticsUrlState";
import {
  applyTransactionsUrl,
  parseTransactionsUrl,
  transactionsUrlStateEqual,
  type TransactionsUrlState,
} from "./transactionsUrlState";
import {
  buildFinykPath,
  finykRoutePath,
  parseFinykSegments,
  type FinykPage,
} from "./finykRouter";
import { canonicalFinykPath } from "../useFinykUrlHygiene";

const NOW = { year: 2026, month: 10 };
const TODAY = "2026-11-29";
const PAGES: readonly FinykPage[] = [
  "overview",
  "transactions",
  "budgets",
  "analytics",
  "assets",
];
const CATEGORIES = new Set(["food", "transport", "custom_123"]);
const isKnown = (id: string) => CATEGORIES.has(id);

function isRealDay(key: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === mo - 1 &&
    dt.getUTCDate() === d
  );
}

// Days 2000-01-01 .. 2026-12-31 as real calendar keys.
const dayArb = fc
  .integer({ min: Date.UTC(2000, 0, 1), max: Date.UTC(2026, 11, 31) })
  .map((ms) => new Date(ms - (ms % 86_400_000)).toISOString().slice(0, 10));

// Lone surrogates never come from a text field, and URLSearchParams rewrites
// them to U+FFFD by spec, so the generator stays on well-formed strings.
const textArb = fc.fullUnicodeString({ maxLength: 40 });
const keyArb = fc.option(
  fc.fullUnicodeString({ minLength: 1, maxLength: 20 }),
  {
    nil: null,
  },
);
const kopArb = fc.option(fc.nat({ max: Number.MAX_SAFE_INTEGER }), {
  nil: null,
});

const txStateArb: fc.Arbitrary<TransactionsUrlState> = fc.record({
  month: fc
    .integer({ min: 2000 * 12, max: NOW.year * 12 + NOW.month })
    .map((idx) => ({ year: Math.floor(idx / 12), month: idx % 12 })),
  query: textArb,
  filter: fc.constantFrom("all", "expense", "income", "credit", ...CATEGORIES),
  range: fc.option(
    fc
      .tuple(dayArb, dayArb)
      .map(([a, b]) =>
        a <= b ? { fromKey: a, toKey: b } : { fromKey: b, toKey: a },
      )
      .filter((r) => r.fromKey.slice(0, 7) <= "2026-11"),
    { nil: null },
  ),
  showHidden: fc.boolean(),
  advanced: fc.record({
    minKop: kopArb,
    maxKop: kopArb,
    accountKey: keyArb,
    tagKey: keyArb,
  }),
  scope: fc.constantFrom("month" as const, "all" as const),
});

// Hostile query strings: random text plus our own keys with junk values,
// duplicated keys, double encoding and very long values.
const hostileSearchArb = fc.oneof(
  fc.fullUnicodeString({ maxLength: 200 }),
  fc
    .array(
      fc.tuple(
        fc.constantFrom(
          "m",
          "q",
          "f",
          "from",
          "to",
          "hidden",
          "min",
          "max",
          "acc",
          "tag",
          "scope",
          "p",
          "__proto__",
          "constructor",
        ),
        fc.oneof(
          fc.fullUnicodeString({ maxLength: 30 }),
          fc.constantFrom(
            "2026-02-30",
            "2026-13-01",
            "0000-01-01",
            "9999-12-31",
            "1969-12-31",
            "2026%2D05",
            "%252026-05",
            "-1",
            "1e3",
            "0x10",
            "9007199254740993",
            "NaN",
            "Infinity",
            "range",
            "week",
            "year",
            "month",
            "toString",
            "x".repeat(10_000),
          ),
        ),
      ),
      { maxLength: 12 },
    )
    .map((pairs) =>
      pairs.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&"),
    ),
);

describe("transactionsUrlState: стрес", () => {
  it("apply → toString → parse повертає той самий стан", () => {
    fc.assert(
      fc.property(txStateArb, (state) => {
        const params = new URLSearchParams();
        applyTransactionsUrl(params, state, NOW);
        const back = parseTransactionsUrl(
          new URLSearchParams(params.toString()),
          NOW,
          isKnown,
        );
        expect(back).toEqual(state);
        expect(transactionsUrlStateEqual(back, state)).toBe(true);
      }),
    );
  });

  it("чужі параметри переживають apply без змін", () => {
    fc.assert(
      fc.property(txStateArb, textArb, (state, foreign) => {
        const params = new URLSearchParams();
        params.set("tx", foreign);
        params.set("date", "2026-11-01");
        params.set("cat", "food");
        applyTransactionsUrl(params, state, NOW);
        expect(params.get("tx")).toBe(foreign);
        expect(params.get("date")).toBe("2026-11-01");
        expect(params.get("cat")).toBe("food");
      }),
    );
  });

  it("ворожа адреса не кидає і дає валідний стан, а розбір ідемпотентний", () => {
    fc.assert(
      fc.property(hostileSearchArb, (search) => {
        const s = parseTransactionsUrl(
          new URLSearchParams(search),
          NOW,
          isKnown,
        );
        expect(s.month.month).toBeGreaterThanOrEqual(0);
        expect(s.month.month).toBeLessThanOrEqual(11);
        expect(s.month.year).toBeGreaterThanOrEqual(2000);
        expect(
          s.month.year * 12 + s.month.month <= NOW.year * 12 + NOW.month,
        ).toBe(true);
        expect(
          ["all", "expense", "income", "credit"].includes(s.filter) ||
            CATEGORIES.has(s.filter),
        ).toBe(true);
        if (s.range) {
          expect(isRealDay(s.range.fromKey)).toBe(true);
          expect(isRealDay(s.range.toKey)).toBe(true);
          expect(s.range.fromKey <= s.range.toKey).toBe(true);
        }
        for (const k of [s.advanced.minKop, s.advanced.maxKop]) {
          if (k !== null) {
            expect(Number.isSafeInteger(k)).toBe(true);
            expect(k).toBeGreaterThanOrEqual(0);
          }
        }
        expect(["month", "all"]).toContain(s.scope);

        const params = new URLSearchParams(search);
        applyTransactionsUrl(params, s, NOW);
        const again = parseTransactionsUrl(params, NOW, isKnown);
        expect(again).toEqual(s);
      }),
    );
  });

  it("дубльований ключ: виграє перший, apply лишає рівно один", () => {
    const s = parseTransactionsUrl(
      new URLSearchParams("m=2025-03&m=2024-01&q=a&q=b"),
      NOW,
      isKnown,
    );
    expect(s.month).toEqual({ year: 2025, month: 2 });
    expect(s.query).toBe("a");
    const params = new URLSearchParams("m=2025-03&m=2024-01&q=a&q=b");
    applyTransactionsUrl(params, s, NOW);
    expect(params.getAll("m")).toEqual(["2025-03"]);
    expect(params.getAll("q")).toEqual(["a"]);
  });

  it("подвійне кодування не розкодовується вдруге", () => {
    const s = parseTransactionsUrl(
      new URLSearchParams("q=%2525&m=2026%252D05"),
      NOW,
    );
    expect(s.query).toBe("%25");
    expect(s.month).toEqual(NOW);
  });
});

const analyticsStateArb: fc.Arbitrary<AnalyticsUrlState> = fc
  .tuple(
    fc.constantFrom("week", "month", "year", "range" as const),
    dayArb.filter((d) => d <= TODAY),
    dayArb,
    keyArb,
    keyArb,
  )
  .map(([kind, a, b, acc, tag]) => {
    const parsed = parseAnalyticsUrl(
      new URLSearchParams(
        kind === "range" ? `p=range&from=${a}&to=${b}` : `p=${kind}&from=${a}`,
      ),
      TODAY,
    );
    return { period: parsed.period, accountFilter: acc, tagFilter: tag };
  });

describe("analyticsUrlState: стрес", () => {
  it("apply → toString → parse повертає той самий стан", () => {
    fc.assert(
      fc.property(analyticsStateArb, (state) => {
        const params = new URLSearchParams();
        applyAnalyticsUrl(params, state, TODAY);
        const back = parseAnalyticsUrl(
          new URLSearchParams(params.toString()),
          TODAY,
        );
        expect(back).toEqual(state);
        expect(analyticsUrlStateEqual(back, state)).toBe(true);
      }),
    );
  });

  it("ворожа адреса не кидає, дає справжні дні і не починається в майбутньому", () => {
    fc.assert(
      fc.property(hostileSearchArb, (search) => {
        const s = parseAnalyticsUrl(new URLSearchParams(search), TODAY);
        expect(isRealDay(s.period.fromKey)).toBe(true);
        expect(isRealDay(s.period.toKey)).toBe(true);
        expect(s.period.fromKey <= s.period.toKey).toBe(true);
        expect(s.period.fromKey <= TODAY).toBe(true);
      }),
    );
  });

  it("неіснуючий день (30 лютого) не стає періодом", () => {
    for (const search of [
      "p=week&from=2026-02-30",
      "p=month&from=2026-02-31",
      "p=range&from=2026-02-30&to=2026-03-05",
    ]) {
      const s = parseAnalyticsUrl(new URLSearchParams(search), TODAY);
      expect(isRealDay(s.period.fromKey)).toBe(true);
      expect(isRealDay(s.period.toKey)).toBe(true);
    }
  });

  // Кожен місяць періоду й порівняння тягне окремий запит до сервера
  // (`useAnalyticsPeriodData`), а вибір дат обмежено HARD_MIN/HARD_MAX.
  it("адреса не дає періоду ширшого, ніж дозволяє вибір дат", () => {
    for (const search of [
      "p=range&from=0001-01-01&to=2026-11-29",
      "p=year&from=0001-01-01",
      "p=range&from=2026-11-01&to=9999-12-31",
    ]) {
      const s = parseAnalyticsUrl(new URLSearchParams(search), TODAY);
      expect(s.period.fromKey >= "1970-01-01").toBe(true);
      expect(s.period.toKey <= "2100-01-01").toBe(true);
      expect(
        monthKeysOf(s.period.fromKey, s.period.toKey).length,
      ).toBeLessThanOrEqual((2100 - 1970 + 1) * 12);
    }
  });
});

describe("finykRouter: стрес", () => {
  it("будь-який сегмент дає одну з п'яти сторінок", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.fullUnicodeString({ maxLength: 30 }),
          fc.constantFrom(
            "constructor",
            "__proto__",
            "toString",
            "hasOwnProperty",
            "valueOf",
            "isPrototypeOf",
          ),
        ),
        (segment) => {
          const parsed = parseFinykSegments([segment]);
          expect(PAGES).toContain(parsed.page);
          expect(finykRoutePath(parsed.page)).toMatch(
            /^\/finyk(\/(transactions|budgets|analytics|assets))?$/,
          );
        },
      ),
    );
  });

  it("buildFinykPath ↔ parseFinykSegments сходяться для всіх сторінок", () => {
    for (const page of PAGES) {
      const suffix = buildFinykPath(page);
      const segments = suffix ? [suffix] : [];
      expect(parseFinykSegments(segments).page).toBe(page);
    }
  });

  it("гігієна URL сходиться за один крок для довільного шляху", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.fullUnicodeString({ maxLength: 30 }),
          fc.constantFrom("constructor", "__proto__", "Cards", "PAYMENTS"),
        ),
        (segment) => {
          const target = canonicalFinykPath(`/finyk/${segment}`);
          if (target === null) return;
          expect(target).toMatch(
            /^\/finyk(\/(transactions|budgets|analytics|assets))?$/,
          );
          expect(canonicalFinykPath(target)).toBeNull();
        },
      ),
    );
  });
});
