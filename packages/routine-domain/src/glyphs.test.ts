import { expect, it } from "vitest";

import { isRoutineGlyph, upgradeHabitGlyph } from "./glyphs.js";

it("розпізнає збережений slug і перетворює складене старе emoji", () => {
  expect(isRoutineGlyph("run")).toBe(true);
  expect(isRoutineGlyph("🏃‍♂️")).toBe(false);
  expect(isRoutineGlyph(null)).toBe(false);
  expect(upgradeHabitGlyph("🏃‍♂️")).toBe("run");
});
