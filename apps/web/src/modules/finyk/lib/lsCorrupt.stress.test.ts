// @vitest-environment jsdom
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MERCHANT_MODEL_CATALOG_VERSION } from "@sergeant/finyk-domain/lib/merchantModelCategory";

import {
  SAVED_TX_FILTERS_KEY,
  SAVED_TX_FILTERS_MAX,
  readSavedTxFilters,
  writeSavedTxFilters,
} from "../pages/transactions/savedTxFilters";
import {
  RECEIPT_LINKS_KEY,
  readReceiptLinks,
  removeReceiptLink,
  writeReceiptLink,
} from "./receiptLinks";
import {
  MERCHANT_CATEGORY_DECISIONS_KEY,
  MERCHANT_CATEGORY_DISMISSED_KEY,
  __resetMerchantCategoryDecisionsForTests,
  dismissMerchantModelHint,
  readDismissedMerchants,
  readMerchantModelDecisions,
  recordMerchantModelDecisions,
} from "./merchantCategoryDecisions";
import {
  getCategories,
  getTransactions,
  FINYK_STORAGE_KEYS,
} from "./finykStorage";

// Whatever an older app version, a manual edit or a half-written value could
// have left under the key: random JSON plus a few classic poison values.
const junkJsonArb = fc.oneof(
  fc.jsonValue().map((v) => JSON.stringify(v)),
  fc.constantFrom(
    "",
    "{",
    "undefined",
    "null",
    "NaN",
    '{"__proto__":{"polluted":1}}',
    '[{"id":"x","name":"n","advanced":null,"range":"bad"}]',
    `{"v":${MERCHANT_MODEL_CATALOG_VERSION},"d":[1,2]}`,
    `{"v":${MERCHANT_MODEL_CATALOG_VERSION},"d":{"k":{"c":"","f":"x"},"":{"c":"food","f":1}}}`,
    '{"a":-1,"b":1.5,"c":"7","d":0,"e":9007199254740993}',
  ),
  fc.string({ maxLength: 50 }),
);

const KEYS = [
  SAVED_TX_FILTERS_KEY,
  RECEIPT_LINKS_KEY,
  MERCHANT_CATEGORY_DECISIONS_KEY,
  MERCHANT_CATEGORY_DISMISSED_KEY,
  FINYK_STORAGE_KEYS.transactions,
  FINYK_STORAGE_KEYS.categories,
];

beforeEach(() => {
  localStorage.clear();
  __resetMerchantCategoryDecisionsForTests();
});
afterEach(() => vi.restoreAllMocks());

describe("локальне сховище Фініка: зіпсований вміст", () => {
  it("будь-яке значення під ключем: читачі не кидають і дають валідну форму", () => {
    fc.assert(
      fc.property(fc.constantFrom(...KEYS), junkJsonArb, (key, raw) => {
        localStorage.setItem(key, raw);

        const filters = readSavedTxFilters();
        expect(filters.length).toBeLessThanOrEqual(SAVED_TX_FILTERS_MAX);
        for (const f of filters) {
          expect(typeof f.id).toBe("string");
          expect(f.id).not.toBe("");
          expect(typeof f.name).toBe("string");
          for (const k of [f.advanced.minKop, f.advanced.maxKop]) {
            if (k !== null)
              expect(Number.isSafeInteger(k) && k >= 0).toBe(true);
          }
          if (f.range) expect(f.range.fromKey <= f.range.toKey).toBe(true);
        }

        for (const [ref, id] of Object.entries(readReceiptLinks())) {
          expect(ref).not.toBe("");
          expect(Number.isInteger(id) && id > 0).toBe(true);
        }

        for (const d of Object.values(readMerchantModelDecisions())) {
          if (!d) throw new Error("undefined decision entry");
          expect(typeof d.categoryId).toBe("string");
          expect(d.categoryId).not.toBe("");
          expect(typeof d.confidence).toBe("number");
        }

        for (const [k, at] of Object.entries(readDismissedMerchants())) {
          expect(k).not.toBe("");
          expect(typeof at).toBe("number");
        }

        expect(Array.isArray(getTransactions())).toBe(true);
        expect(Array.isArray(getCategories())).toBe(true);
        expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
        localStorage.removeItem(key);
      }),
    );
  });

  it("запис поверх сміття дає читабельний результат, а не губиться", () => {
    fc.assert(
      fc.property(junkJsonArb, fc.integer({ min: 1, max: 1e6 }), (raw, id) => {
        localStorage.setItem(RECEIPT_LINKS_KEY, raw);
        writeReceiptLink("mx_1", id);
        expect(readReceiptLinks()["mx_1"]).toBe(id);
        removeReceiptLink("mx_1");
        expect(readReceiptLinks()["mx_1"]).toBeUndefined();

        localStorage.setItem(MERCHANT_CATEGORY_DECISIONS_KEY, raw);
        recordMerchantModelDecisions([
          { merchantKey: "сільпо", categoryId: "food", confidence: 0.9 },
        ]);
        expect(readMerchantModelDecisions()["сільпо"]).toMatchObject({
          categoryId: "food",
          confidence: 0.9,
        });

        localStorage.setItem(MERCHANT_CATEGORY_DISMISSED_KEY, raw);
        dismissMerchantModelHint("сільпо", 1);
        expect(readDismissedMerchants()["сільпо"]).toBe(1);
      }),
    );
  });
});

describe("локальне сховище Фініка: квота", () => {
  function failWrites() {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
  }

  it("переповнене сховище: запис не кидає, а збережене раніше лишається", () => {
    writeReceiptLink("mx_old", 7);
    writeSavedTxFilters([
      {
        id: "f1",
        name: "Кава",
        tab: "food",
        advanced: {
          minKop: null,
          maxKop: null,
          accountKey: null,
          tagKey: null,
        },
        range: null,
      },
    ]);
    recordMerchantModelDecisions([
      { merchantKey: "атб", categoryId: "food", confidence: 1 },
    ]);
    failWrites();
    expect(() => writeReceiptLink("mx_new", 8)).not.toThrow();
    expect(() => writeSavedTxFilters([])).not.toThrow();
    expect(() =>
      recordMerchantModelDecisions([
        { merchantKey: "атб", categoryId: "cafe", confidence: 1 },
      ]),
    ).not.toThrow();
    vi.restoreAllMocks();
    expect(readReceiptLinks()).toEqual({ mx_old: 7 });
    expect(readSavedTxFilters().map((f) => f.id)).toEqual(["f1"]);
    expect(readMerchantModelDecisions()["атб"]?.categoryId).toBe("food");
  });
});

describe("лінки чеків: стеля кешу", () => {
  it("понад 500 записів лишаються найновіші, а щойно записаний завжди є", () => {
    for (let i = 0; i < 520; i++) writeReceiptLink(`mx_${i}`, i + 1);
    const links = readReceiptLinks();
    expect(Object.keys(links)).toHaveLength(500);
    expect(links["mx_519"]).toBe(520);
    expect(links["mx_0"]).toBeUndefined();
    expect(links["mx_20"]).toBe(21);
  });
});
