import { EXERCISE_CATALOG_TEXT } from "./exerciseCatalog.generated.js";

/** Id вправ каталогу Фізрука: `catalogId` моделі поза ним стає `null`. */
export const EXERCISE_CATALOG_IDS: ReadonlySet<string> = new Set(
  EXERCISE_CATALOG_TEXT.split("\n")
    .map((line) => line.split(" | ")[0]?.trim() ?? "")
    .filter(Boolean),
);
