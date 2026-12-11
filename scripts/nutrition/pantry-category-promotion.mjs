#!/usr/bin/env node
// scripts/nutrition/pantry-category-promotion.mjs
//
// Ручний прогін черги промоції кешу категорій комори
// (`docs/work/specs/pantry-categorization-ai.md` § Фаза Б, §4).
//
// Читає з `pantry_category_cache` ВСІ записи `source = 'ai'` (поки користувач
// один, поріг 3 зустрічей не набереться, тож прогін це той самий крок із
// порогом 1) і друкує їх для ревʼю людиною: назва, категорія, лічильник
// зустрічей, версія промпту, впевненість. Нічого не комітить у корпус:
// промоція проходить через людину, автомат тиражував би помилку моделі.
//
// `reason` і `raw` породжує модель із назви, яку ввів користувач, тож вони
// НЕДОВІРЕНІ (можлива промпт-інʼєкція): у виводі вони позначені `UNTRUSTED`,
// очищені від керівних символів, обрізані й показуються лише як дані.
//
// Вибіркове скидання (`--reset-stale`): видаляє записи `source = 'ai'` із
// `promptVersion` менше поточної, щоб наступний `resolve` перепитав модель
// новим промптом. За замовчуванням dry-run (лише рахує); видаляє тільки з
// `--apply`. Записи `source = 'human'` не чіпаються ніколи.
//
// Межа скидання: воно чистить лише серверний кеш. Браузер, який уже зберіг
// рішення для назви (локальний стор за `name_norm` і версією каталогу), більше
// її не питає, тож показує старе рішення, доки користувач не вийде з акаунта
// (вихід чистить стор `nutrition_`) або не зміниться `FOOD_CATALOG_VERSION`.
// Щоб виправлення дійшло до всіх клієнтів, підніми версію каталогу.
//
// Usage:
//   DATABASE_URL=... node scripts/nutrition/pantry-category-promotion.mjs
//   DATABASE_URL=... node scripts/nutrition/pantry-category-promotion.mjs --json
//   DATABASE_URL=... node scripts/nutrition/pantry-category-promotion.mjs --min-encounters 3
//   DATABASE_URL=... node scripts/nutrition/pantry-category-promotion.mjs --reset-stale [--apply]
//
// DATABASE_URL у вивід не потрапляє (Hard Rule #21).

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MODEL_FILE = resolve(
  __dirname,
  "../../apps/server/src/modules/nutrition/pantryCategoryModel.ts",
);

const FIELD_MAX = 160;

/** Недоведене значення в один безпечний рядок: без керівних символів, обрізане. */
export function sanitizeUntrusted(value, max = FIELD_MAX) {
  if (typeof value !== "string") return "";
  const flat = value.replace(
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/g,
    " ",
  );
  const trimmed = flat.replace(/\s+/g, " ").trim();
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
}

export function parseArgs(argv) {
  const out = {
    json: false,
    resetStale: false,
    apply: false,
    minEncounters: 1,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--json") out.json = true;
    else if (a === "--reset-stale") out.resetStale = true;
    else if (a === "--apply") out.apply = true;
    else if (a === "--min-encounters") {
      const n = Number(argv[i + 1]);
      if (!Number.isInteger(n) || n < 1) {
        throw new Error("--min-encounters очікує ціле число >= 1");
      }
      out.minEncounters = n;
      i += 1;
    } else throw new Error(`Невідомий прапорець: ${a}`);
  }
  if (out.apply && !out.resetStale) {
    throw new Error("--apply має сенс лише разом із --reset-stale");
  }
  return out;
}

/** Поточна версія промпту з вихідника сервера (константа в TS). */
export function readCurrentPromptVersion(source) {
  const m = /export const PANTRY_CATEGORY_PROMPT_VERSION\s*=\s*(\d+)/.exec(
    source,
  );
  if (!m) throw new Error("PANTRY_CATEGORY_PROMPT_VERSION не знайдено");
  return Number(m[1]);
}

/** Рядок БД у запис для ревʼю; `model_response` читається обережно. */
export function toReviewRow(row) {
  const mr =
    row.model_response && typeof row.model_response === "object"
      ? row.model_response
      : {};
  const pv = Number.isInteger(mr.promptVersion) ? mr.promptVersion : null;
  return {
    key: row.name_norm,
    nameNorm: sanitizeUntrusted(row.name_norm, 200),
    categoryId: row.category_id,
    encounters: Number(row.encounters),
    catalogVersion: Number(row.catalog_version),
    promptVersion: pv,
    model: sanitizeUntrusted(mr.model, 80),
    confidence: typeof mr.confidence === "number" ? mr.confidence : null,
    untrustedReason: sanitizeUntrusted(mr.reason),
    untrustedRaw: sanitizeUntrusted(mr.raw),
  };
}

/** Записи, чия версія промпту нижча за поточну (відсутня версія теж стара). */
export function selectStale(rows, currentPromptVersion) {
  return rows.filter(
    (r) => r.promptVersion === null || r.promptVersion < currentPromptVersion,
  );
}

/** Рядок для `--json`: сирий ключ БД (`key`) у вивід не потрапляє. */
export function toPublicRow(row) {
  // eslint-disable-next-line no-unused-vars
  const { key, ...rest } = row;
  return rest;
}

/** Видалення застарілого `ai`-запису; перевіряє версію промпту ще й у БД. */
export const DELETE_STALE_SQL = `DELETE FROM pantry_category_cache
            WHERE name_norm = $1 AND catalog_version = $2 AND source = 'ai'
              AND COALESCE((model_response->>'promptVersion')::int, 0) < $3`;

export function formatTable(rows) {
  if (rows.length === 0) return "Черга порожня.\n";
  const head =
    "encounters | category        | prompt | conf | name_norm | UNTRUSTED reason";
  const lines = rows.map((r) =>
    [
      String(r.encounters).padStart(10),
      r.categoryId.padEnd(15),
      String(r.promptVersion ?? "?").padStart(6),
      r.confidence === null ? "  -  " : r.confidence.toFixed(2).padStart(5),
      JSON.stringify(r.nameNorm),
      JSON.stringify(r.untrustedReason),
    ].join(" | "),
  );
  return `${head}\n${lines.join("\n")}\n`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL не задано");
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows: raw } = await client.query(
      `SELECT name_norm, catalog_version, category_id, encounters, model_response
         FROM pantry_category_cache
        WHERE source = 'ai' AND encounters >= $1
        ORDER BY encounters DESC, name_norm ASC`,
      [args.minEncounters],
    );
    const rows = raw.map(toReviewRow);

    if (args.resetStale) {
      const current = readCurrentPromptVersion(
        readFileSync(MODEL_FILE, "utf8"),
      );
      const stale = selectStale(rows, current);
      process.stdout.write(
        `Поточна версія промпту: ${current}. Застарілих записів ai: ${stale.length} з ${rows.length}.\n`,
      );
      if (!args.apply) {
        process.stdout.write(
          "Dry-run: нічого не видалено. Додай --apply, щоб скинути.\n",
        );
        return;
      }
      let removed = 0;
      for (const r of stale) {
        const res = await client.query(DELETE_STALE_SQL, [
          r.key,
          r.catalogVersion,
          current,
        ]);
        removed += res.rowCount ?? 0;
      }
      process.stdout.write(`Видалено: ${removed}.\n`);
      return;
    }

    process.stdout.write(
      args.json
        ? `${JSON.stringify(rows.map(toPublicRow), null, 2)}\n`
        : formatTable(rows),
    );
  } finally {
    await client.end();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.message : err}\n`);
    process.exit(1);
  });
}
