// Міграція 184 - таблиця `pantry_category_cache` (спільний кеш рішень моделі).
//
// Статичний лейн (форма SQL): additive, ідемпотентно, PK (name_norm,
// catalog_version), CHECK-и, down прибирає рівно свою таблицю. Головний
// інваріант - у кеші НЕМАЄ жодного посилання на користувача (спека
// `pantry-categorization-ai`, §3, рішення founder-а 2026-09-01): тест падає,
// якщо хтось додасть `user_id`, FK на "user" чи ідентифікатор чека.

import { describe, it, expect, beforeAll } from "vitest";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "..");
const UP_FILE = "184_pantry_category_cache.sql";
const DOWN_FILE = "184_pantry_category_cache.down.sql";

function statementsOnly(sql: string): string {
  return sql
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
}

describe("184 - форма (статичний лейн)", () => {
  let up = "";
  let down = "";
  beforeAll(async () => {
    up = statementsOnly(
      await fs.readFile(path.join(MIGRATIONS_DIR, UP_FILE), "utf8"),
    );
    down = statementsOnly(
      await fs.readFile(path.join(MIGRATIONS_DIR, DOWN_FILE), "utf8"),
    );
  });

  it("створює таблицю ідемпотентно з PK (name_norm, catalog_version)", () => {
    expect(up).toMatch(/CREATE TABLE IF NOT EXISTS pantry_category_cache/);
    expect(up).toMatch(/PRIMARY KEY \(name_norm, catalog_version\)/);
  });

  it("не містить жодного посилання на користувача чи чек", () => {
    expect(up).not.toMatch(/user_id|REFERENCES|"user"|receipt|qty|quantity/i);
  });

  it("тримає CHECK-и назви, версії, категорії, джерела й лічильника", () => {
    expect(up).toMatch(/char_length\(btrim\(name_norm\)\) BETWEEN 1 AND 200/);
    expect(up).toMatch(/catalog_version >= 1/);
    expect(up).toMatch(/category_id ~ '\^\[a-z\]\[a-z_\]\{1,31\}\$'/);
    expect(up).toMatch(/source IN \('ai', 'human'\)/);
    expect(up).toMatch(/encounters >= 1/);
  });

  it("resolved_at має мілісекундну точність (курсор дельта-читання)", () => {
    expect(up).toMatch(
      /resolved_at\s+TIMESTAMPTZ\(3\) NOT NULL DEFAULT now\(\)/,
    );
  });

  it("не містить руйнівних операцій", () => {
    expect(up).not.toMatch(
      /\bDROP\b|(?<!ON )\bDELETE\b|\bTRUNCATE\b|\bALTER\b/i,
    );
  });

  it("down прибирає рівно свою таблицю й два індекси", () => {
    expect(down).toMatch(/DROP TABLE IF EXISTS pantry_category_cache/);
    expect(down.match(/DROP TABLE/gi)).toHaveLength(1);
    expect(down.match(/DROP INDEX IF EXISTS/gi)).toHaveLength(2);
  });
});
