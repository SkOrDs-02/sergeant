import { describe, expect, it } from "vitest";
import { clipPlanText, fixMixedScript } from "./planText.js";

describe("fixMixedScript", () => {
  it("замінює латинські двійники всередині кириличного слова", () => {
    // «o» і «k» у слові «кokaл» - латинські
    expect(fixMixedScript("кokaл")).toBe("кокал");
    expect(fixMixedScript("Сніданoк з сиpом")).toBe("Сніданок з сиром");
  });

  it("слово без повного набору двійників не чіпає (не лишає змішаним)", () => {
    expect(fixMixedScript("кokal")).toBe("кokal");
    expect(fixMixedScript("Smoothieбоул")).toBe("Smoothieбоул");
  });

  it("слово, де двійники є для всіх латинських літер, стає повністю кириличним", () => {
    // B, I, O мають двійники: «BIOйогурт» -> «ВІОйогурт» без змішаної абетки.
    expect(fixMixedScript("BIOйогурт")).toBe("ВІОйогурт");
  });

  it("лишає без змін типові змішані назви", () => {
    for (const w of [
      "Омега-3",
      "B12",
      "pH",
      "Coca-Cola",
      "L-карнітин",
      "kcal",
      "мл/ml",
      "McDonaldʼs",
      "iPhone-салат",
      "Т-bone",
    ]) {
      expect(fixMixedScript(w)).toBe(w);
    }
  });

  it("слова повністю латиницею й повністю кирилицею не чіпає", () => {
    expect(fixMixedScript("Coca-Cola Zero яйця")).toBe("Coca-Cola Zero яйця");
  });

  it("російські написання не виправляє", () => {
    expect(fixMixedScript("яйца")).toBe("яйца");
  });

  it("clipPlanText обрізає і виправляє", () => {
    expect(clipPlanText("  сирoк  ")).toBe("сирок");
  });
});
