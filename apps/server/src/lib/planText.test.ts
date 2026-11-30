import { describe, expect, it } from "vitest";
import { clipPlanText, fixMixedScript } from "./planText.js";

describe("fixMixedScript", () => {
  it("замінює латинські двійники всередині кириличного слова", () => {
    // «o» і «k» у слові «кokaл» - латинські
    expect(fixMixedScript("кokaл")).toBe("кокал");
    expect(fixMixedScript("Сніданoк з сиpом")).toBe("Сніданок з сиром");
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
