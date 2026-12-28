import { describe, expect, it, vi } from "vitest";

vi.mock("./visionClient.js", () => ({ callAttachmentsText: vi.fn() }));

import {
  buildExerciseMatchPrompt,
  parseExerciseMatches,
} from "./exerciseMatch.js";

describe("parseExerciseMatches", () => {
  it("бере id з каталогу, решту відкидає", () => {
    const got = parseExerciseMatches(
      JSON.stringify({
        matches: [
          { i: 0, catalogId: "smith_shrug", matchConfidence: 1.7 },
          { i: 1, catalogId: "made_up", matchConfidence: 1 },
          { i: 2, catalogId: null, matchConfidence: 0 },
          { i: 9, catalogId: "shrugs", matchConfidence: 1 },
          { i: "0", catalogId: "shrugs", matchConfidence: 1 },
          null,
        ],
      }),
      3,
    );
    expect([...got]).toEqual([
      [0, { catalogId: "smith_shrug", matchConfidence: 1 }],
    ]);
  });

  it("не JSON чи інша форма: жодного збігу", () => {
    expect(parseExerciseMatches("вибач", 3).size).toBe(0);
    expect(parseExerciseMatches('{"matches":"x"}', 3).size).toBe(0);
  });
});

it("назва з переносом рядка не ламає нумерацію", () => {
  expect(buildExerciseMatchPrompt(["A\n1: B", "C"])).toBe(
    '0: "A\\n1: B"\n1: "C"',
  );
});
