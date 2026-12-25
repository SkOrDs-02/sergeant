import { describe, expect, it } from "vitest";
import type { FrequentCategory } from "@sergeant/finyk-domain/domain/personalization";
import { toKyivISODate } from "@sergeant/shared";
import {
  expenseAmountHryvnia,
  UAH_FIELDS,
  expenseFormSchema,
  parseRate,
  getFrequentCategorySlugs,
  isExpenseDayPlaceholder,
  toExpenseInstant,
} from "./manualExpenseForm";

function frequentCategory(
  overrides: Partial<FrequentCategory>,
): FrequentCategory {
  return {
    id: "unknown",
    label: "Невідома",
    count: 1,
    total: 100,
    lastUsedTs: 1,
    ...overrides,
  };
}

describe("getFrequentCategorySlugs", () => {
  it("не підміняє невідому часту категорію на «Інше»", () => {
    expect(
      getFrequentCategorySlugs([
        frequentCategory({ manualLabel: "Кава з друзями" }),
      ]),
    ).toEqual([]);
  });

  it("лишає явну категорію «Інше» частою", () => {
    expect(
      getFrequentCategorySlugs([
        frequentCategory({ id: "other", manualLabel: "other" }),
      ]),
    ).toEqual(["other"]);
  });
});

// Р6 спеки аналітики v2: сьогоднішній запис несе реальну мить, минулий день
// лише плейсхолдер, і CSV відрізняє одне від іншого.
describe("toExpenseInstant / isExpenseDayPlaceholder", () => {
  const now = new Date("2026-09-24T01:12:00.000Z");

  it("сьогоднішній день зберігає поточну мить", () => {
    const instant = toExpenseInstant(toKyivISODate(now), now);
    expect(instant).toBe(now.toISOString());
    expect(isExpenseDayPlaceholder(Date.parse(instant))).toBe(false);
  });

  it("минулий день зберігає полудень UTC, і це плейсхолдер", () => {
    const instant = toExpenseInstant("2026-09-20", now);
    expect(instant).toBe("2026-09-20T12:00:00.000Z");
    expect(isExpenseDayPlaceholder(Date.parse(instant))).toBe(true);
  });

  it("голий день старих записів (північ UTC) теж плейсхолдер", () => {
    expect(isExpenseDayPlaceholder(Date.parse("2026-05-20"))).toBe(true);
  });
});

describe("expenseFormSchema: сума «,5» і дата", () => {
  const base = { description: "", category: "food", date: "", ...UAH_FIELDS };
  it("«,5» і «.5» приймаються як 0,50", () => {
    expect(expenseFormSchema.safeParse({ ...base, amount: ",5" }).success).toBe(
      true,
    );
    expect(expenseFormSchema.safeParse({ ...base, amount: ".5" }).success).toBe(
      true,
    );
    expect(expenseAmountHryvnia(",5")).toBe(0.5);
    expect(expenseAmountHryvnia("12,5")).toBe(12.5);
  });
  it("сміття лишається відхиленим", () => {
    expect(expenseFormSchema.safeParse({ ...base, amount: "," }).success).toBe(
      false,
    );
    expect(
      expenseFormSchema.safeParse({ ...base, amount: "abc" }).success,
    ).toBe(false);
  });
  it("майбутня дата відхиляється, сьогодні й минуле ні", () => {
    const today = toKyivISODate();
    const parse = (date: string) =>
      expenseFormSchema.safeParse({ ...base, amount: "5", date });
    expect(parse(today).success).toBe(true);
    expect(parse("2020-01-01").success).toBe(true);
    expect(parse("2099-01-01").success).toBe(false);
  });
  it("валютна сума без курсу чи поза межами гривні відхиляється", () => {
    const parse = (amount: string, rate: string) =>
      expenseFormSchema.safeParse({
        ...base,
        amount,
        currency: "CZK",
        rate,
      }).success;
    expect(parse("100", "1,84")).toBe(true);
    expect(parse("100", "")).toBe(false);
    expect(parse("0,01", "0,1")).toBe(false);
    expect(parse("9999999", "44")).toBe(false);
  });
  it("курс: кома й крапка, лише додатне число", () => {
    expect(parseRate(" 44,75 ")).toBe(44.75);
    expect(parseRate("44.7512")).toBe(44.7512);
    for (const bad of ["", "0", "-1", "1e3", "44,7,5", "abc"]) {
      expect(parseRate(bad), bad).toBeNull();
    }
  });
});
