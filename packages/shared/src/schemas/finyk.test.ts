import { describe, it, expect } from "vitest";
import {
  BudgetSchema,
  BudgetsSchema,
  ManualExpenseCreateSchema,
} from "./finyk";

describe("BudgetSchema", () => {
  it("приймає limit-бюджет з валідним числовим limit", () => {
    const r = BudgetSchema.safeParse({
      id: "b1",
      type: "limit",
      limit: 500,
      categoryId: "food",
    });
    expect(r.success).toBe(true);
  });

  it("приймає goal-бюджет з порожнім limit (legacy-форма)", () => {
    // Goal-бюджети успадковують `limit: ""` із initial-state форми у
    // Budgets.jsx. Раніше такі записи мовчки відфільтровувалися при читанні бюджетів.
    const r = BudgetSchema.safeParse({
      id: "g1",
      type: "goal",
      limit: "",
      target: 10000,
      current: 2500,
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.limit).toBeUndefined();
  });

  it("приймає goal-бюджет без поля limit взагалі", () => {
    const r = BudgetSchema.safeParse({
      id: "g2",
      type: "goal",
      target: 5000,
    });
    expect(r.success).toBe(true);
  });

  it("нормалізує string-числа у limit", () => {
    const r = BudgetSchema.safeParse({ id: "b3", limit: "750" });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.limit).toBe(750);
  });

  it("дропає запис без id", () => {
    const r = BudgetSchema.safeParse({ limit: 100 });
    expect(r.success).toBe(false);
  });

  it("приймає мульти-категорійний ліміт і зберігає categoryIds", () => {
    const r = BudgetSchema.safeParse({
      id: "b4",
      type: "limit",
      limit: 20000,
      categoryId: "food",
      categoryIds: ["food", "restaurant"],
      label: "Їжа",
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.categoryIds).toEqual(["food", "restaurant"]);
      expect(r.data.label).toBe("Їжа");
    }
  });

  it("масив: валідні goal + limit записи обидва проходять", () => {
    const r = BudgetsSchema.safeParse([
      { id: "g1", type: "goal", limit: "", target: 10000 },
      { id: "l1", type: "limit", limit: 500, categoryId: "food" },
    ]);
    expect(r.success).toBe(true);
    if (r.success) expect(r.data).toHaveLength(2);
  });
});

describe("ManualExpenseCreateSchema", () => {
  it("приймає мінімальне тіло (amount у копійках + category)", () => {
    const r = ManualExpenseCreateSchema.safeParse({
      amount: 20000,
      category: "food",
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.amount).toBe(20000);
      expect(r.data.date).toBeUndefined();
      expect(r.data.note).toBeUndefined();
    }
  });

  it("приймає date (YYYY-MM-DD) і note", () => {
    const r = ManualExpenseCreateSchema.safeParse({
      amount: 5000,
      category: "transport",
      date: "2026-06-06",
      note: "метро",
    });
    expect(r.success).toBe(true);
  });

  it.each([
    ["нуль", { amount: 0, category: "food" }],
    ["відʼємний", { amount: -100, category: "food" }],
    ["float (копійки мають бути цілими)", { amount: 199.5, category: "food" }],
    ["без category", { amount: 1000 }],
    ["порожня category", { amount: 1000, category: "" }],
    [
      "битий формат date",
      { amount: 1000, category: "food", date: "06.06.2026" },
    ],
    ["зайве поле (strict)", { amount: 1000, category: "food", userId: "u1" }],
  ])("відхиляє невалідне тіло (%s)", (_label, body) => {
    expect(ManualExpenseCreateSchema.safeParse(body).success).toBe(false);
  });
});

describe("ManualExpenseCreateSchema — межі (beta-input-boundaries)", () => {
  it("приймає верхню межу суми (10 000 000 ₴ у копійках)", () => {
    const r = ManualExpenseCreateSchema.safeParse({
      amount: 1_000_000_000,
      category: "food",
    });
    expect(r.success).toBe(true);
  });

  it.each([
    ["сума понад верхню межу", { amount: 1_000_000_001, category: "food" }],
    ["дата до 1970", { amount: 100, category: "food", date: "1969-12-31" }],
    ["дата після 2100", { amount: 100, category: "food", date: "2100-01-02" }],
  ])("відхиляє %s", (_label, body) => {
    expect(ManualExpenseCreateSchema.safeParse(body).success).toBe(false);
  });
});
