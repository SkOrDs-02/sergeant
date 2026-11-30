// Міграція 180 - таблиця `nutrition_plans` (плани харчування в sync).
//
// Статичний лейн (форма SQL): additive, ідемпотентно, FK з ON DELETE CASCADE
// (GDPR), PK (user_id, kind), CHECK-и на kind / формат ключа / розмір, down
// прибирає рівно свою таблицю. Поведінку хендлера тримає
// `modules/sync/nutrition/applyPlans.test.ts`.

import { describe, it, expect, beforeAll } from "vitest";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "..");
const UP_FILE = "180_nutrition_plans.sql";
const DOWN_FILE = "180_nutrition_plans.down.sql";

function statementsOnly(sql: string): string {
  return sql
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
}

describe("180 - форма (статичний лейн)", () => {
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

  it("створює таблицю ідемпотентно", () => {
    expect(up).toMatch(/CREATE TABLE IF NOT EXISTS nutrition_plans/);
  });

  it("FK на user з ON DELETE CASCADE і PK (user_id, kind)", () => {
    expect(up).toMatch(
      /user_id\s+TEXT NOT NULL REFERENCES "user"\(id\) ON DELETE CASCADE/,
    );
    expect(up).toMatch(/PRIMARY KEY \(user_id, kind\)/);
  });

  it("data - JSONB NOT NULL, updated_at - TIMESTAMPTZ NOT NULL", () => {
    expect(up).toMatch(/data\s+JSONB NOT NULL/);
    expect(up).toMatch(/updated_at\s+TIMESTAMPTZ NOT NULL DEFAULT now\(\)/);
  });

  it("тримає CHECK-и kind, формат plan_key і розмір документа", () => {
    expect(up).toMatch(/CHECK \(kind IN \('day', 'week'\)\)/);
    expect(up).toMatch(/plan_key ~ '\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$'/);
    expect(up).toMatch(/octet_length\(data::text\) <= 65536/);
  });

  it("не містить руйнівних операцій", () => {
    expect(up).not.toMatch(
      /\bDROP\b|(?<!ON )\bDELETE\b|\bTRUNCATE\b|\bALTER\b/i,
    );
  });

  it("down прибирає рівно свою таблицю", () => {
    expect(down).toMatch(/DROP TABLE IF EXISTS nutrition_plans/);
    expect(down.match(/DROP TABLE/gi)).toHaveLength(1);
  });
});
