// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  SAVED_TX_FILTERS_KEY,
  SAVED_TX_FILTERS_MAX,
  addSavedFilter,
  readSavedTxFilters,
  sameSnapshot,
  snapshotHasConditions,
  writeSavedTxFilters,
  type SavedTxFilter,
} from "./savedTxFilters";

const adv = { minKop: null, maxKop: null, accountKey: null, tagKey: null };
const entry = (id: string, name: string, tab = "all"): SavedTxFilter => ({
  id,
  name,
  tab,
  advanced: adv,
  range: null,
});

describe("savedTxFilters", () => {
  beforeEach(() => localStorage.clear());

  it("читає лише коректні записи, биті відкидає", () => {
    localStorage.setItem(
      SAVED_TX_FILTERS_KEY,
      JSON.stringify([
        entry("1", "Кава", "food"),
        { id: "", name: "x" },
        "junk",
        {
          id: "2",
          name: "Рік",
          range: { fromKey: "2026-01-01", toKey: "2026-12-31" },
          advanced: { minKop: 100, maxKop: -5, accountKey: "cash", tagKey: 3 },
        },
      ]),
    );
    const list = readSavedTxFilters();
    expect(list.map((f) => f.id)).toEqual(["1", "2"]);
    expect(list[1]?.advanced).toEqual({
      minKop: 100,
      maxKop: null,
      accountKey: "cash",
      tagKey: null,
    });
    expect(list[1]?.range).toEqual({
      fromKey: "2026-01-01",
      toKey: "2026-12-31",
    });
  });

  it("запис і читання круговим шляхом; ключ не з реєстру синку", () => {
    writeSavedTxFilters([entry("1", "Кава", "food")]);
    expect(readSavedTxFilters()).toEqual([entry("1", "Кава", "food")]);
    expect(SAVED_TX_FILTERS_KEY).not.toBe("finyk_tx_filters_v1");
  });

  it("однакова назва без регістру замінює, а не дублює; кап", () => {
    const next = addSavedFilter(
      [entry("1", "Кава")],
      entry("2", "кава", "food"),
    );
    expect(next).toHaveLength(1);
    expect(next[0]?.id).toBe("2");
    let list: SavedTxFilter[] = [];
    for (let i = 0; i < SAVED_TX_FILTERS_MAX + 3; i++) {
      list = addSavedFilter(list, entry(String(i), `n${i}`));
    }
    expect(list).toHaveLength(SAVED_TX_FILTERS_MAX);
  });

  it("знімок: умови й порівняння", () => {
    const base = { tab: "all", advanced: adv, range: null };
    expect(snapshotHasConditions(base)).toBe(false);
    expect(snapshotHasConditions({ ...base, tab: "expense" })).toBe(true);
    expect(
      snapshotHasConditions({ ...base, advanced: { ...adv, minKop: 1 } }),
    ).toBe(true);
    expect(sameSnapshot(base, { ...base })).toBe(true);
    expect(sameSnapshot(base, { ...base, tab: "income" })).toBe(false);
  });
});
