#!/usr/bin/env node
/**
 * Status: Active
 *
 * Генерує компактний каталог вправ для промпту розпізнавання вкладень чату
 * (`apps/server/src/modules/attachments/exerciseCatalog.generated.ts`).
 * Сервер не залежить від `@sergeant/fizruk-domain` (образ `Dockerfile.api`
 * його не копіює), тому список вправ живе в сервері копією, а дрейф ловить
 * тест `exerciseCatalog.test.ts`.
 *
 *   node scripts/fizruk/gen-attachments-exercise-catalog.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SRC = resolve(
  root,
  "packages/fizruk-domain/src/data/exercises.gymup.json",
);
const OUT = resolve(
  root,
  "apps/server/src/modules/attachments/exerciseCatalog.generated.ts",
);

// Каталог вставляється в системний промпт кожного розпізнавання вкладення,
// включно з фото їжі. Повний каталог додає близько 8,5 тис. токенів на запит,
// тож розширення цього переліку це рішення про вартість, а не синхронізація.
const PROMPT_IDS = JSON.parse(
  readFileSync(
    resolve(root, "scripts/fizruk/attachments-prompt-ids.json"),
    "utf8",
  ),
);

/** Рядок каталогу: `id | uk | en | alias, alias`. Без `|` і бектиків у назвах. */
export function catalogLines(json) {
  const byId = new Map(json.exercises.map((e) => [e.id, e]));
  const missing = PROMPT_IDS.filter((id) => !byId.has(id));
  if (missing.length > 0) {
    throw new Error(`Немає в каталозі: ${missing.join(", ")}`);
  }
  const promptIds = new Set(PROMPT_IDS);
  return json.exercises
    .filter((e) => promptIds.has(e.id))
    .map((e) => {
      const aliases = (e.aliases ?? []).slice(0, 4).join(", ");
      return [e.id, e.name.uk, e.name.en ?? "", aliases]
        .map((v) =>
          String(v)
            .replace(/[|`$\\]/g, " ")
            .trim(),
        )
        .join(" | ");
    });
}

export function buildCatalogSource(json) {
  return [
    "/**",
    " * Каталог вправ Фізрука для промпту розпізнавання, рядок на вправу:",
    " * `id | uk | en | aliases`. Шаблонний рядок, а не масив: prettier",
    " * розтягнув би 199 записів за межу 600 рядків модуля.",
    " *",
    " * AI-GENERATED: scripts/fizruk/gen-attachments-exercise-catalog.mjs",
    " */",
    "",
    "// Назви й аліаси — дані каталогу (ключі пошуку), апострофи як у джерелі.",
    "// eslint-disable-next-line sergeant-design/ukrainian-copy",
    "export const EXERCISE_CATALOG_TEXT = `" +
      catalogLines(json).join("\n") +
      "`;",
    "",
  ].join("\n");
}

const isMain =
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  writeFileSync(OUT, buildCatalogSource(JSON.parse(readFileSync(SRC, "utf8"))));
}
