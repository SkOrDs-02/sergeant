import { describe, expect, it } from "vitest";
import { hideMoneyText } from "./hideMoneyText";

describe("hideMoneyText", () => {
  it.each([
    "Витрачено 75 ₴",
    "Близько 12 тис. грн",
    "Відкладено 200 zł",
    "Квиток коштував 340 Kč",
    "Залишилося 120 CHF",
    "На рахунку 50 PLN",
    "Списано 90 CZK",
    "Підписка 10 GBP",
    "Пішло сто крон",
    "Лишилось двадцять франків",
  ])("ховає «%s»", (text) => {
    expect(hideMoneyText(text, true)).toBe("Суми приховано");
    expect(hideMoneyText(text, false)).toBe(text);
  });

  it.each([
    "Читання 5 із 7",
    "Три тренування, 4 200 кг",
    "Хронологія тижня",
    "Пробіжка в Івано-Франківську",
  ])("лишає «%s»", (text) => {
    expect(hideMoneyText(text, true)).toBe(text);
  });
});
