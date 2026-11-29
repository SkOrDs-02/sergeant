/**
 * Last validated: 2026-11-29
 * Status: Active
 * D3: рядок, який модель загубила, не зникає мовчки.
 */
import { describe, expect, it } from "vitest";
import { coverAiParse, lineCoveredByItems } from "./pantryUnparsed";

const ai = (name: string) => ({ name, qty: 1, unit: "шт" }) as never;

describe("coverAiParse (D3)", () => {
  it("рядок, якого немає у відповіді моделі, добирається локально й позначається", () => {
    const text = "Молоко 1 л\nОмега 3-6-9 1 уп\n200 г";
    const { deviceItems, unparsed } = coverAiParse(text, [ai("Молоко")]);
    expect(deviceItems.map((i) => i.name.toLowerCase())).toEqual([
      expect.stringContaining("омега"),
    ]);
    expect(unparsed).toEqual(["200 г"]);
  });

  it("переформульована моделлю назва вважається покритою", () => {
    expect(lineCoveredByItems("яйця 10 шт", ["Яйця курячі"])).toBe(true);
    expect(lineCoveredByItems("молоко 2 л", ["Молоко Яготинське 2.5%"])).toBe(
      true,
    );
  });

  it("сумнівне зіставлення не вважається покритим", () => {
    expect(lineCoveredByItems("гречка 1 кг", ["Рис"])).toBe(false);
    expect(lineCoveredByItems("200 г", ["Рис"])).toBe(false);
  });
});
