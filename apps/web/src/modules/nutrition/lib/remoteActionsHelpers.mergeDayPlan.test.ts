/**
 * Last validated: 2026-11-29
 * Status: Active
 * D1: заміна одного з двох рядків одного типу не чіпає другий.
 */
import { describe, expect, it } from "vitest";
import { mergeDayPlan } from "./remoteActionsHelpers";

const prev = {
  meals: [
    { type: "breakfast", name: "Омлет", kcal: 500 },
    { type: "snack", name: "Йогурт", kcal: 310 },
    { type: "snack", name: "Яблуко", kcal: 210 },
  ],
  totalKcal: 1020,
} as never;

const resp = (meals: unknown[]) => ({ meals }) as never;

describe("mergeDayPlan: заміна конкретного рядка (D1)", () => {
  it("замінює лише рядок за індексом, другий перекус лишається", () => {
    const out = mergeDayPlan(
      prev,
      resp([{ type: "snack", name: "Сир", kcal: 200 }]),
      "snack",
      2,
    ) as unknown as { meals: { name: string }[]; totalKcal: number };
    expect(out.meals.map((m) => m.name)).toEqual(["Омлет", "Йогурт", "Сир"]);
    expect(out.totalKcal).toBe(1010);
  });

  it("з кількох страв відповіді бере першу, що не дублює сусідню", () => {
    const out = mergeDayPlan(
      prev,
      resp([
        { type: "snack", name: "йогурт", kcal: 100 },
        { type: "snack", name: "Горіхи", kcal: 150 },
      ]),
      "snack",
      2,
    ) as unknown as { meals: { name: string }[] };
    expect(out.meals.map((m) => m.name)).toEqual(["Омлет", "Йогурт", "Горіхи"]);
  });

  it("без індексу поведінка попередня: усі страви типу замінюються", () => {
    const out = mergeDayPlan(
      prev,
      resp([{ type: "snack", name: "Сир", kcal: 200 }]),
      "snack",
    ) as unknown as { meals: { name: string }[] };
    expect(out.meals.map((m) => m.name)).toEqual(["Омлет", "Сир"]);
  });
});
