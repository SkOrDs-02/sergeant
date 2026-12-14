// Міграція 186 - таблиця `finyk_merchant_category_cache` (спільний кеш рішень
// моделі про категорію мерчанта, етап 2 спеки finyk-smart-categorization).
//
// Статичний лейн (форма SQL): additive, ідемпотентно, PK (merchant_key,
// catalog_version), CHECK-и, down прибирає рівно свою таблицю. Головний
// інваріант: у кеші НЕМАЄ посилання на користувача, суми чи операції.

import { describe, it, expect, beforeAll } from "vitest";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "..");
const UP_FILE = "186_finyk_merchant_category_cache.sql";
const DOWN_FILE = "186_finyk_merchant_category_cache.down.sql";

function statementsOnly(sql: string): string {
  return sql
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
}

describe("186 - форма (статичний лейн)", () => {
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

  it("створює таблицю ідемпотентно з PK (merchant_key, catalog_version)", () => {
    expect(up).toMatch(
      /CREATE TABLE IF NOT EXISTS finyk_merchant_category_cache/,
    );
    expect(up).toMatch(/PRIMARY KEY \(merchant_key, catalog_version\)/);
  });

  it("не містить посилання на користувача, суму чи операцію", () => {
    expect(up).not.toMatch(
      /user_id|REFERENCES|"user"|amount|mono_tx|transaction_id/i,
    );
  });

  it("тримає CHECK-и ключа, версії, категорії, впевненості й джерела", () => {
    expect(up).toMatch(
      /char_length\(btrim\(merchant_key\)\) BETWEEN 1 AND 200/,
    );
    expect(up).toMatch(/catalog_version >= 1/);
    expect(up).toMatch(/confidence >= 0 AND confidence <= 1/);
    expect(up).toMatch(/source IN \('ai', 'human'\)/);
  });

  it("down прибирає лише свою таблицю", () => {
    expect(down.trim()).toBe(
      "DROP TABLE IF EXISTS finyk_merchant_category_cache;",
    );
  });
});
