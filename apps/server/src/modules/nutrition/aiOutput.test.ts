import { describe, expect, it } from "vitest";
import { isMaxTokensCut } from "./aiOutput.js";

describe("isMaxTokensCut", () => {
  it("OpenRouter: finish_reason length", () => {
    expect(isMaxTokensCut({ choices: [{ finish_reason: "length" }] })).toBe(
      true,
    );
    expect(isMaxTokensCut({ choices: [{ finish_reason: "stop" }] })).toBe(
      false,
    );
  });

  it("Anthropic: stop_reason max_tokens", () => {
    expect(isMaxTokensCut({ stop_reason: "max_tokens" })).toBe(true);
    expect(isMaxTokensCut({ stop_reason: "end_turn" })).toBe(false);
  });

  it("без raw чи з порожніми choices: не обрізано", () => {
    expect(isMaxTokensCut(undefined)).toBe(false);
    expect(isMaxTokensCut(null)).toBe(false);
    expect(isMaxTokensCut({ choices: [] })).toBe(false);
  });
});
