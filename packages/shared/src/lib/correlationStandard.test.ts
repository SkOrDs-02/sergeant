import { describe, expect, it } from "vitest";
import {
  correlationNotableR,
  correlationPlannedR,
} from "./correlationStandard";

describe("поріг помітності", () => {
  it("тим вищий, що менше днів, і мовчить до десяти", () => {
    expect(correlationNotableR(9)).toBe(Infinity);
    expect(correlationNotableR(10)).toBeCloseTo(0.86, 2);
    expect(correlationNotableR(20)).toBeCloseTo(0.65, 2);
    expect(correlationNotableR(60)).toBe(0.4);
  });

  it("одне запитання наперед мʼякше за список пар, але не порожнє", () => {
    expect(correlationPlannedR(9)).toBe(Infinity);
    expect(correlationPlannedR(28)).toBeLessThan(correlationNotableR(28));
    expect(correlationPlannedR(28)).toBeCloseTo(0.49, 2);
  });
});
