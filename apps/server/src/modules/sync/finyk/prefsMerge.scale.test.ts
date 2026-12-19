// Великі `finyk_prefs` (10 тис. правил магазинів, тисячі виключених операцій):
// злиття вкладається в щедру часову стелю, нічого не губить і не роздуває
// службові мітки понад стелю `FINYK_PREFS_META_MAX`.
import { describe, expect, it } from "vitest";
import {
  columnsToLike,
  computePrefsDelta,
  emptyPrefsColumns,
  type PrefsColumns,
} from "@sergeant/finyk-domain/domain/prefsDelta";

import {
  deviceTag,
  FINYK_PREFS_META_MAX,
  mergeFinykPrefsDelta,
  readMeta,
  type FinykPrefsState,
} from "./prefsMerge.js";

const EMPTY: FinykPrefsState = {
  prefs: {},
  monthlyPlanJson: "{}",
  showBalance: true,
  excluded: [],
  dismissed: [],
};

const rule = (i: number, categoryId = "food") => ({
  id: `rule-${i}`,
  kind: "expense",
  merchantKey: `merchant-${i}`,
  categoryId,
  label: `Магазин ${i}`,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

function bigColumns(rules: number, excluded: number): PrefsColumns {
  const cols = emptyPrefsColumns();
  cols.prefsJson = JSON.stringify({
    merchantRules: Array.from({ length: rules }, (_, i) => rule(i)),
  });
  cols.excluded = Array.from({ length: excluded }, (_, i) => `tx-${i}`);
  return cols;
}

function deltaFrom(prev: PrefsColumns, next: PrefsColumns) {
  return computePrefsDelta(columnsToLike(prev), columnsToLike(next));
}

function timed<T>(fn: () => T): { value: T; ms: number } {
  const t0 = performance.now();
  const value = fn();
  return { value, ms: performance.now() - t0 };
}

const T0 = 1_765_000_000_000;

describe("великі finyk_prefs", () => {
  // Локальний замір ~150 мс на створення і ~100 мс на правку; стеля з запасом.
  const CEILING_MS = 3_000;

  it("10 тис. правил і 3 тис. виключених одним опом: у межах стелі, нічого не загублено, мітки обрізані", () => {
    const cols = bigColumns(10_000, 3_000);
    const delta = deltaFrom(emptyPrefsColumns(), cols);

    const { value, ms } = timed(() =>
      mergeFinykPrefsDelta(EMPTY, delta, T0, deviceTag("a")),
    );

    expect(ms).toBeLessThan(CEILING_MS);
    expect((value.state.prefs["merchantRules"] as unknown[]).length).toBe(
      10_000,
    );
    expect(value.state.excluded).toHaveLength(3_000);
    expect(
      Object.keys(readMeta(value.state.prefs).ts).length,
    ).toBeLessThanOrEqual(FINYK_PREFS_META_MAX);
  });

  it("правка одного правила над 10 тис.: у межах стелі, інші 9 999 правил на місці", () => {
    const cols = bigColumns(10_000, 0);
    const base = mergeFinykPrefsDelta(
      EMPTY,
      deltaFrom(emptyPrefsColumns(), cols),
      T0,
      deviceTag("a"),
    ).state;
    const edited: PrefsColumns = {
      ...cols,
      prefsJson: JSON.stringify({
        merchantRules: Array.from({ length: 10_000 }, (_, i) =>
          i === 4_242 ? rule(i, "cafe") : rule(i),
        ),
      }),
    };

    const { value, ms } = timed(() =>
      mergeFinykPrefsDelta(
        base,
        deltaFrom(cols, edited),
        T0 + 60_000,
        deviceTag("b"),
      ),
    );

    expect(ms).toBeLessThan(CEILING_MS);
    const rules = value.state.prefs["merchantRules"] as {
      id: string;
      categoryId: string;
    }[];
    expect(rules).toHaveLength(10_000);
    expect(rules.find((r) => r.id === "rule-4242")?.categoryId).toBe("cafe");
    expect(rules.filter((r) => r.categoryId === "cafe")).toHaveLength(1);
  });

  it("обрізка зберігає план і баланс та не відкриває старі записи для запізнілих правок", () => {
    const scalars = { monthlyPlanJson: '{"income":42}', showBalance: false };
    const initial = mergeFinykPrefsDelta(
      EMPTY,
      { v: 2, scalars },
      T0 - 100,
    ).state;
    const imported = mergeFinykPrefsDelta(
      initial,
      deltaFrom(emptyPrefsColumns(), bigColumns(FINYK_PREFS_META_MAX + 1, 0)),
      T0,
    ).state;
    const meta = readMeta(imported.prefs);
    expect(Object.keys(meta.ts)).toHaveLength(FINYK_PREFS_META_MAX);
    expect(meta.ts["s:plan"]).toBe(T0 - 100);
    expect(meta.ts["s:bal"]).toBe(T0 - 100);
    const edit = {
      v: 2,
      scalars: { monthlyPlanJson: "{}", showBalance: true },
    } as const;
    expect(mergeFinykPrefsDelta(imported, edit, T0 - 200).state).toMatchObject(
      scalars,
    );
    expect(mergeFinykPrefsDelta(imported, edit, T0 - 50).state).toMatchObject(
      edit.scalars,
    );
    const old = {
      ...initial,
      prefs: { _sync: { floor: T0 - 100, ts: {}, dv: {} } },
    };
    const upgraded = mergeFinykPrefsDelta(
      old,
      deltaFrom(emptyPrefsColumns(), bigColumns(FINYK_PREFS_META_MAX + 1, 0)),
      T0,
    ).state;
    expect(mergeFinykPrefsDelta(upgraded, edit, T0 - 100).droppedByFloor).toBe(
      2,
    );
  });

  it("конкурентна правка плану іншим пристроєм на секунду раніше за великий оп не губиться", () => {
    const cols = bigColumns(FINYK_PREFS_META_MAX + 1, 0);
    const big = mergeFinykPrefsDelta(
      EMPTY,
      deltaFrom(emptyPrefsColumns(), cols),
      T0,
      deviceTag("importer"),
    ).state;
    const planEdit = deltaFrom(emptyPrefsColumns(), {
      ...emptyPrefsColumns(),
      monthlyPlanJson: JSON.stringify({ income: 5_000 }),
    });

    const after = mergeFinykPrefsDelta(
      big,
      planEdit,
      T0 - 1_000,
      deviceTag("phone"),
    );

    expect(after.droppedByFloor).toBe(0);
    expect(after.state.monthlyPlanJson).toBe(JSON.stringify({ income: 5_000 }));
  });
});
