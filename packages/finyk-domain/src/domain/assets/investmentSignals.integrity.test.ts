import { describe, expect, it } from "vitest";

import { investmentSignalOf } from "./investmentSignals.js";

describe("investmentSignalOf: скасування", () => {
  it("«Скасування. Процент від облігацій» не сигнал доходу", () => {
    expect(
      investmentSignalOf({
        description: "Скасування. Процент від облігацій",
        amount: 1000,
      }),
    ).toBeNull();
  });
  it("звичайний процент від облігацій лишається сигналом", () => {
    expect(
      investmentSignalOf({
        description: "Процент від облігацій",
        amount: 1000,
      }),
    ).toEqual({ direction: "income", kind: "ovdp" });
  });
});
