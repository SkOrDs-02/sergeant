import { describe, expect, it, vi } from "vitest";

import {
  dedupeAndSortTransactions,
  manualExpenseToTransaction,
  normalizeTransaction,
  normalizeTransactions,
} from "./transactions.js";

describe("час / дата / id", () => {
  it("числовий рядок часу читається як число", () => {
    expect(normalizeTransaction({ id: "a", time: "1763000000" }).time).toBe(
      1763000000,
    );
    expect(normalizeTransaction({ id: "a", time: "1763000000000" }).time).toBe(
      1763000000,
    );
  });
  it("DD.MM.YYYY це день.місяць", () => {
    const t = manualExpenseToTransaction({ id: "1", date: "10.11.2026" });
    expect(new Date(t.time * 1000).toISOString().slice(0, 10)).toBe(
      "2026-11-10",
    );
  });
  it("нечитана дата стабільна між викликами і не «сьогодні»", () => {
    const a = manualExpenseToTransaction({ id: "1", date: "щось" });
    const b = manualExpenseToTransaction({ id: "1", date: "щось" });
    expect(a.time).toBe(b.time);
    expect(a.time).toBe(0);
    expect(normalizeTransaction({ id: "x", time: "garbage" }).time).toBe(0);
  });
  it("id 0 валідний і дедуплікується", () => {
    const r = dedupeAndSortTransactions([
      { id: 0, time: 1, amount: 1 },
      { id: 0, time: 1, amount: 2 },
    ]);
    expect(r).toHaveLength(1);
    expect(r[0]!.id).toBe("0");
    expect(r[0]!.amount).toBe(2);
  });
  it.each([
    { label: "число", time: 9e15 },
    { label: "числовий рядок", time: "9000000000000000" },
    { label: "рядок із переповненням", time: "9".repeat(309) },
  ])(
    "зберігає весь список, коли одна дата за межами діапазону ($label)",
    ({ time }) => {
      const result = normalizeTransactions([
        { id: "damaged", time, amount: -4500 },
        { id: "valid", time: 1763000000, amount: -2500 },
      ]);

      expect(result).toMatchObject([
        {
          id: "damaged",
          time: 0,
          date: "1970-01-01T00:00:00.000Z",
          amount: -4500,
        },
        { id: "valid", time: 1763000000, amount: -2500 },
      ]);
    },
  );
  it.each([Infinity, NaN, new Date(NaN), " ", "31.02.2026", "10.13.2026"])(
    "позначає наявну, але невалідну дату епохою: %s",
    (date) => {
      expect(normalizeTransaction({ id: "a", date })).toMatchObject({
        time: 0,
        date: "1970-01-01T00:00:00.000Z",
      });
    },
  );
  it("використовує поточний час для нового запису без дати", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1763000000000);
      expect(normalizeTransaction({ id: "a", date: "" }).time).toBe(1763000000);
    } finally {
      vi.useRealTimers();
    }
  });
  it("зберігає граничний час і відкидає наступну мілісекунду", () => {
    expect(normalizeTransaction({ id: "limit", time: 8.64e15 })).toMatchObject({
      time: 8.64e12,
      date: "+275760-09-13T00:00:00.000Z",
    });
    expect(
      normalizeTransaction({ id: "overflow", time: 8.64e15 + 1 }).time,
    ).toBe(0);
  });
  it("читає валідний Date і відкидає пошкоджену дату в старій ручній витраті", () => {
    expect(
      normalizeTransaction({ id: "a", createdAt: new Date(1763000000789) })
        .time,
    ).toBe(1763000000);
    expect(
      manualExpenseToTransaction({
        id: "b",
        date: "9000000000000000",
        amount: 12.5,
      }),
    ).toMatchObject({ id: "manual_b", time: 0, amount: -1250 });
  });
  it("не перетворює допустиму дату старої ручної витрати двічі", () => {
    expect(
      manualExpenseToTransaction({
        id: "a",
        date: "+275760-09-13T00:00:00.000Z",
      }),
    ).toMatchObject({ time: 8.64e12, date: "+275760-09-13T00:00:00.000Z" });
  });
});
