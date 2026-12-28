// @vitest-environment jsdom
/** Status: Active */
import { expect, it, vi } from "vitest";
import {
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
} from "@routine/lib/sqliteReader";
import { loadRoutineState } from "@routine/lib/routineStorage";
import { saveFirstRecord } from "./firstRecord";

const meal = vi.hoisted(() => vi.fn());
vi.mock("@nutrition/lib/sqliteWriter", () => ({
  isNutritionDualWriteRegistered: () => true,
  nutritionDualWriteIdle: async () => {},
}));
vi.mock("@nutrition/lib/nutritionStorage", () => ({
  loadNutritionLog: () => ({}),
  peekNutritionDualWriteState: () => ({}),
  addLogEntry: meal,
  persistNutritionLog: () => false,
}));
it("не домислює БЖВ, коли відомі тільки калорії", async () => {
  await saveFirstRecord("nutrition", "Омлет", 320);
  expect(meal).toHaveBeenCalledWith(
    expect.anything(),
    expect.any(String),
    expect.objectContaining({
      macros: { kcal: 320, protein_g: null, fat_g: null, carbs_g: null },
    }),
  );
});
it("дві спроби без сховища не лишають фантомних звичок чи порядку", async () => {
  clearSqliteRoutineStateCache();
  clearSqliteCompletionsCache();
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(await saveFirstRecord("routine", "Читати", null)).toBe(false);
  }
  expect(loadRoutineState()).toMatchObject({ habits: [], habitOrder: [] });
});
