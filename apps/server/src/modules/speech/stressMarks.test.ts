import { describe, expect, it } from "vitest";
import { addStressMarks } from "./stressMarks.js";

describe("addStressMarks", () => {
  it.each([
    ["Болить спина.", "Болить спи\u0301на."],
    ["Білки, жири й вуглеводи", "Білки\u0301, жири\u0301 й вуглеводи"],
    ["Видалено 11 повторень", "Ви\u0301далено 11 повто\u0301рень"],
  ])("ставить знак після наголошеної голосної: %s", (input, expected) => {
    expect(addStressMarks(input)).toBe(expected);
  });

  it("не чіпає інших слів, частин слів і вже позначених", () => {
    for (const text of [
      "Випий склянку кави",
      "сумарно, спинами",
      "спи\u0301на",
    ]) {
      expect(addStressMarks(text)).toBe(text);
    }
  });
});
