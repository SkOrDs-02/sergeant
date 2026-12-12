import { describe, expect, it } from "vitest";

import {
  calcCategorySpent,
  getTxStatAmount,
  sanitizeTxSplitList,
  sanitizeTxSplitsMap,
} from "./transactions.js";

const garbage = {
  x: [
    { categoryId: "food", amount: "150" },
    { categoryId: "health", amount: "150" },
  ],
};

describe("сплітів: стійкість до сміття", () => {
  it("рядкові частки не склеюються в рядок і не рахуються", () => {
    const v = getTxStatAmount({ id: "x", amount: -30000 }, garbage);
    expect(typeof v).toBe("number");
    expect(v).toBe(300);
  });

  it("NaN / відʼємні / нульові частки і порожній categoryId відкидаються", () => {
    expect(
      sanitizeTxSplitList([
        { categoryId: "a", amount: Number.NaN },
        { categoryId: "a", amount: -5 },
        { categoryId: "a", amount: 0 },
        { categoryId: "", amount: 10 },
        { categoryId: 7, amount: 10 },
        null,
        "oops",
        { categoryId: "ok", amount: 12.5 },
      ]),
    ).toEqual([{ categoryId: "ok", amount: 12.5 }]);
    expect(sanitizeTxSplitList("nope")).toEqual([]);
  });

  it("calcCategorySpent не віддає NaN на смітті", () => {
    const r = calcCategorySpent(
      [{ id: "x", amount: -30000 }],
      "food",
      {},
      { x: [{ categoryId: "food", amount: Number.NaN }] },
    );
    expect(Number.isFinite(r)).toBe(true);
  });

  it("sanitizeTxSplitsMap викидає небезпечні ключі та порожні списки", () => {
    const raw = JSON.parse(
      '{"__proto__":[{"categoryId":"a","amount":1}],"constructor":[{"categoryId":"a","amount":1}],"t":[{"categoryId":"a","amount":1}],"e":[{"categoryId":"","amount":1}]}',
    );
    const out = sanitizeTxSplitsMap(raw);
    expect(Object.keys(out)).toEqual(["t"]);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
  });
});
