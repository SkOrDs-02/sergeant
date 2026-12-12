import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();
vi.mock("@shared/lib/storage/storage", () => ({
  safeReadLS: (k: string) => (store.has(k) ? store.get(k) : null),
  safeWriteLS: (k: string, v: unknown) => {
    store.set(k, JSON.parse(JSON.stringify(v)));
    return true;
  },
}));

import { FOOD_CATALOG_VERSION } from "@sergeant/nutrition-domain";
import {
  PANTRY_CATEGORY_ASKED_KEY,
  PANTRY_CATEGORY_DECISIONS_KEY,
  bumpPolls,
  decisionKey,
  markAsked,
  readAsked,
  readDecisions,
  recordDecisions,
} from "./pantryCategoryDecisions";

beforeEach(() => store.clear());

describe("стор рішень кешу", () => {
  it("записує і читає рішення за name_norm", () => {
    recordDecisions([{ nameNorm: decisionKey("Нут"), categoryId: "legumes" }]);
    expect(readDecisions()[decisionKey("нут ")]).toBe("legumes");
  });

  it("інша версія каталогу інвалідує збережене", () => {
    store.set(PANTRY_CATEGORY_DECISIONS_KEY, {
      v: FOOD_CATALOG_VERSION + 1,
      d: { нут: "legumes" },
    });
    expect(readDecisions()).toEqual({});
    store.set(PANTRY_CATEGORY_ASKED_KEY, {
      v: FOOD_CATALOG_VERSION + 1,
      a: { нут: { at: 1, p: 0 } },
    });
    expect(readAsked()).toEqual({});
  });

  it("новий запис після зміни версії не тягне старі рішення", () => {
    store.set(PANTRY_CATEGORY_DECISIONS_KEY, {
      v: FOOD_CATALOG_VERSION + 1,
      d: { горох: "legumes" },
    });
    recordDecisions([{ nameNorm: "нут", categoryId: "legumes" }]);
    expect(readDecisions()).toEqual({ нут: "legumes" });
  });

  it("сміття в сховищі читається як порожнє", () => {
    store.set(PANTRY_CATEGORY_DECISIONS_KEY, "oops");
    expect(readDecisions()).toEqual({});
    store.set(PANTRY_CATEGORY_DECISIONS_KEY, { v: FOOD_CATALOG_VERSION, d: 5 });
    expect(readDecisions()).toEqual({});
  });

  it("множина «вже питав» персистентна, лічильник опитувань росте", () => {
    markAsked(["нут", "горох"], 100);
    markAsked(["нут"], 200);
    expect(readAsked()["нут"]).toEqual({ at: 100, p: 0 });
    bumpPolls(["нут"]);
    bumpPolls(["нут"]);
    expect(readAsked()["нут"]?.p).toBe(2);
    expect(readAsked()["горох"]?.p).toBe(0);
  });

  it("markAsked і bumpPolls не пишуть, коли нічого не змінилось", () => {
    markAsked(["нут"], 100);
    const before = store.get(PANTRY_CATEGORY_ASKED_KEY);
    store.delete(PANTRY_CATEGORY_ASKED_KEY);
    store.set("sentinel", 1);
    markAsked([], 1);
    bumpPolls(["немає"]);
    expect(store.has(PANTRY_CATEGORY_ASKED_KEY)).toBe(false);
    store.set(PANTRY_CATEGORY_ASKED_KEY, before);
    markAsked(["нут"], 999);
    expect(store.get(PANTRY_CATEGORY_ASKED_KEY)).toEqual(before);
  });
});
