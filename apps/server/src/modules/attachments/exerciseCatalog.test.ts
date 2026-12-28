import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error -- .mjs-генератор без типів
import { catalogLines } from "../../../../../scripts/fizruk/gen-attachments-exercise-catalog.mjs";
import { EXERCISE_CATALOG_TEXT } from "./exerciseCatalog.generated.js";
import { EXERCISE_CATALOG_IDS } from "./exerciseCatalog.js";

const SRC = fileURLToPath(
  new URL(
    "../../../../../packages/fizruk-domain/src/data/exercises.gymup.json",
    import.meta.url,
  ),
);

describe("exerciseCatalog.generated", () => {
  it("збігається з каталогом Фізрука (інакше: node scripts/fizruk/gen-attachments-exercise-catalog.mjs)", () => {
    const json = JSON.parse(readFileSync(SRC, "utf8"));
    expect(EXERCISE_CATALOG_TEXT).toBe(
      (catalogLines(json) as string[]).join("\n"),
    );
  });

  it("містить id вправ з еталону GymUp і нових вправ на іншому обладнанні", () => {
    for (const id of [
      "bench_press_barbell",
      "leg_press",
      "cable_curl",
      "tricep_pushdown",
      "cable_lat_pulldown",
      "smith_shrug",
      "machine_lateral_raise",
    ]) {
      expect(EXERCISE_CATALOG_IDS.has(id)).toBe(true);
    }
  });
});
