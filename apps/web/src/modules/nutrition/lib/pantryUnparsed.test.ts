/**
 * Last validated: 2026-11-29
 * Status: Active
 * D3: рядок, який модель загубила, не зникає мовчки і не дублюється.
 */
import { describe, expect, it } from "vitest";
import { coverAiParse } from "./pantryUnparsed";

const ai = (...names: string[]) =>
  names.map((name) => ({ name, qty: 1, unit: "шт" })) as never;

describe("coverAiParse (D3)", () => {
  it("вихідний кейс: «Омега 3-6-9 1 уп» і «200 г» не губляться, покриті не дублюються", () => {
    const text = [
      "Молоко 1 л",
      "Яйця 10",
      "Сир 200 г",
      "Гречка 1 кг",
      "Рис 1 кг",
      "Масло 1 уп",
      "Хліб 1",
      "Банани 3",
      "Омега 3-6-9 1 уп",
      "200 г",
    ].join("\n");
    const { unparsed } = coverAiParse(
      text,
      ai("Молоко", "Яйця", "Сир", "Гречка", "Рис", "Масло", "Хліб", "Банани"),
    );
    expect(unparsed).toEqual(["Омега 3-6-9 1 уп", "200 г"]);
  });

  it.each([
    ["сир твердий 200г", ["Сир"]],
    ["яйця 10", ["Яйце куряче"]],
    ["ковбаса докторська 300 г", ["Ковбаса варена"]],
  ])("скорочення/уточнення «%s» покрите без дубля", (line, names) => {
    expect(coverAiParse(line, ai(...names)).unparsed).toEqual([]);
  });

  it("«курка і рис» покрита двома позиціями моделі", () => {
    expect(
      coverAiParse("курка і рис 500 г", ai("Курка", "Рис")).unparsed,
    ).toEqual([]);
  });

  it("переклад: єдина пара без зв'язку («Гречка» ↔ «Buckwheat»)", () => {
    expect(coverAiParse("Гречка", ai("Buckwheat")).unparsed).toEqual([]);
  });

  it("коментар без кількості, відкинутий моделлю, не стає позицією і не шумить", () => {
    const { unparsed } = coverAiParse(
      "молоко 1 л\nкупив у сільпо вчора",
      ai("Молоко", "Хліб"),
    );
    expect(unparsed).toEqual([]);
  });

  it("модель дала не менше позицій, але рядок із кількістю без пари — нерозібраний", () => {
    const { unparsed } = coverAiParse(
      "молоко 1 л\nомега 3-6-9 1 уп",
      ai("Молоко", "Кефір", "Хліб"),
    );
    expect(unparsed).toEqual(["омега 3-6-9 1 уп"]);
  });

  it("моделі менше, ніж рядків: усі непокриті рядки нерозібрані", () => {
    expect(
      coverAiParse("молоко 1 л\nкупив у сільпо вчора", ai("Молоко")).unparsed,
    ).toEqual(["купив у сільпо вчора"]);
  });
});
