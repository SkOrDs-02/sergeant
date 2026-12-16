// Міграція 191 - `weak_attempts` у спільному кеші категорій мерчантів
// (перепитування слабких відповідей моделі, рішення власника 2026-12-16).
//
// Статичний лейн (форма SQL): additive, ідемпотентно, дефолт 1 для наявних
// рядків, CHECK на невідʼємність, down прибирає рівно своє.

import { describe, it, expect, beforeAll } from "vitest";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "..");
const UP_FILE = "191_finyk_merchant_cache_weak_attempts.sql";
const DOWN_FILE = "191_finyk_merchant_cache_weak_attempts.down.sql";

function statementsOnly(sql: string): string {
  return sql
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
}

describe("191 - форма (статичний лейн)", () => {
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

  it("додає колонку ідемпотентно з дефолтом 1", () => {
    expect(up).toMatch(
      /ADD COLUMN IF NOT EXISTS weak_attempts SMALLINT NOT NULL DEFAULT 1/,
    );
  });

  it("CHECK на невідʼємність ставиться повторно без помилки", () => {
    expect(up).toMatch(
      /DROP CONSTRAINT IF EXISTS finyk_merchant_category_cache_weak_attempts_check/,
    );
    expect(up).toMatch(/CHECK \(weak_attempts >= 0\)/);
  });

  it("additive: нічого не видаляє і не чіпає дані", () => {
    expect(up).not.toMatch(/DROP COLUMN|DROP TABLE|DELETE|UPDATE/i);
  });

  it("down прибирає лише свою колонку й обмеження", () => {
    expect(down).toMatch(/DROP COLUMN IF EXISTS weak_attempts/);
    expect(down).not.toMatch(/DROP TABLE/);
  });
});
