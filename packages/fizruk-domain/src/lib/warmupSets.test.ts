import { describe, expect, it } from "vitest";
import { buildWarmupSteps } from "./warmupSets.js";

const short = (...args: Parameters<typeof buildWarmupSteps>) =>
  buildWarmupSteps(...args).map((s) => `${s.weightKg}×${s.reps}`);

describe("buildWarmupSteps", () => {
  it("80 кг: гриф, 30, 50, 65", () => {
    expect(short(80)).toEqual(["20×10", "30×5", "50×3", "65×2"]);
  });

  it("для легкої ваги кроки випадають", () => {
    // 40% від 40 легше за гриф, 60% = 25, 80% = 30.
    expect(short(40)).toEqual(["20×10", "25×3", "30×2"]);
    expect(short(25)).toEqual(["20×10"]);
    expect(short(20)).toEqual([]);
    expect(short(0)).toEqual([]);
    expect(short(Number.NaN)).toEqual([]);
  });

  it("враховує гриф", () => {
    expect(short(40, 10)).toEqual(["10×10", "15×5", "25×3", "30×2"]);
  });

  it("не пропонує вагу, яку не зібрати наявними дисками", () => {
    // Без 2,5 і 1,25 кроки йдуть по 10 кг: 65 стає 60.
    expect(short(80, 20, [25, 20, 15, 10, 5])).toEqual([
      "20×10",
      "30×5",
      "50×3",
      "60×2",
    ]);
  });
});
