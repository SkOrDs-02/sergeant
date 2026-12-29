// Status: Active.
import { describe, expect, it } from "vitest";
import { forAll, mulberry32 } from "./stressKit.testkit.js";

describe("forAll reports a reproducible failure", () => {
  it("includes the seed, run index, input and original assertion message", () => {
    const seed = 42;
    const generator = mulberry32(seed);
    generator();
    const secondInput = { grams: Math.floor(generator() * 1000) };
    let completed = 0;

    expect(() =>
      forAll(
        "pantry stock",
        seed,
        (random) => ({ grams: Math.floor(random() * 1000) }),
        () => {
          completed += 1;
          if (completed === 2) throw new Error("stock mismatch");
        },
        10,
      ),
    ).toThrow(
      `pantry stock: seed=42 run=1 input=${JSON.stringify(secondInput)}\nstock mismatch`,
    );
    expect(completed).toBe(2);
  });

  it("keeps details from a primitive thrown by a property", () => {
    expect(() =>
      forAll(
        "pantry import",
        8,
        () => "100 г",
        () => {
          throw "invalid item";
        },
        1,
      ),
    ).toThrow('pantry import: seed=8 run=0 input="100 г"\ninvalid item');
  });
});
