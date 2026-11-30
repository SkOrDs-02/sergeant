/**
 * Last validated: 2026-11-29
 * Status: Active
 * D1: заміна одного з двох рядків одного типу не чіпає другий.
 */
import { describe, expect, it } from "vitest";
import { findRegenTarget, mergeDayPlan } from "./remoteActionsHelpers";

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

  it("MINOR-1: план змінився — рядок шукається за type+name деінде", () => {
    const shifted = {
      meals: [
        { type: "snack", name: "Яблуко", kcal: 210 },
        { type: "breakfast", name: "Омлет", kcal: 500 },
        { type: "snack", name: "Йогурт", kcal: 310 },
      ],
    } as never;
    const out = mergeDayPlan(
      shifted,
      resp([{ type: "snack", name: "Сир", kcal: 200 }]),
      "snack",
      2,
      "Яблуко",
    ) as unknown as { meals: { name: string }[] };
    expect(out.meals.map((m) => m.name)).toEqual(["Сир", "Омлет", "Йогурт"]);
  });

  it("MINOR-1: рядка немає — нічого не зливається, і ніколи не діє «усі страви типу»", () => {
    const changed = {
      meals: [
        { type: "snack", name: "Банан", kcal: 100 },
        { type: "snack", name: "Груша", kcal: 100 },
      ],
    } as never;
    const out = mergeDayPlan(
      changed,
      resp([{ type: "snack", name: "Сир", kcal: 200 }]),
      "snack",
      1,
      "Яблуко",
    );
    expect(out).toBe(changed);
    // Тип на позиції інший — теж без злиття.
    expect(
      mergeDayPlan(
        prev,
        resp([{ type: "snack", name: "Сир", kcal: 200 }]),
        "snack",
        0,
        "Омлет",
      ),
    ).toBe(prev);
    expect(findRegenTarget([], "snack", 0, "x")).toBe(-1);
  });
});

describe("mergeDayPlan: прилад страви", () => {
  it("заміна одного рядка бере equipment нової страви, решта не чіпається", () => {
    const withEq = {
      meals: [
        {
          type: "dinner",
          name: "Курка",
          kcal: 500,
          equipment: { id: "oven", label: null, missing: true },
        },
        {
          type: "snack",
          name: "Йогурт",
          kcal: 100,
          equipment: { id: "blender", label: null, missing: false },
        },
      ],
      totalKcal: 600,
    } as never;
    const out = mergeDayPlan(
      withEq,
      resp([
        {
          type: "dinner",
          name: "Картопля",
          kcal: 450,
          equipment: { id: "airfryer", label: null, missing: false },
        },
      ]),
      "dinner",
      0,
    ) as unknown as {
      meals: { name: string; equipment: { id: string } | null }[];
    };
    expect(out.meals.map((m) => [m.name, m.equipment?.id])).toEqual([
      ["Картопля", "airfryer"],
      ["Йогурт", "blender"],
    ]);
  });
});
