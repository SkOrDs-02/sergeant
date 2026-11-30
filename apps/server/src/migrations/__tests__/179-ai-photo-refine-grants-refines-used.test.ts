// Міграція 179 - лічильник `refines_used` на `ai_photo_refine_grants`.
//
// Статичний лейн (форма SQL): additive, ідемпотентно, NOT NULL DEFAULT 0 (наявні
// гранти стають «0 витрачено»), down прибирає рівно свою колонку. Поведінку
// атомарного `UPDATE … WHERE refines_used < N RETURNING` тримає
// `modules/nutrition/photoRefineGrant.test.ts`; на живому Postgres її
// прогнано вручну (див. звіт до зміни).

import { describe, it, expect, beforeAll } from "vitest";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "..");
const UP_FILE = "179_ai_photo_refine_grants_refines_used.sql";
const DOWN_FILE = "179_ai_photo_refine_grants_refines_used.down.sql";

function statementsOnly(sql: string): string {
  return sql
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
}

describe("179 - форма (статичний лейн)", () => {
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

  it("додає колонку ідемпотентно з NOT NULL DEFAULT 0", () => {
    expect(up).toMatch(
      /ADD COLUMN IF NOT EXISTS refines_used SMALLINT NOT NULL DEFAULT 0/,
    );
  });

  it("тримає CHECK (refines_used >= 0)", () => {
    expect(up).toMatch(/CHECK \(refines_used >= 0\)/);
  });

  it("не містить руйнівних операцій", () => {
    expect(up).not.toMatch(/\bDROP\b|\bDELETE\b|\bTRUNCATE\b/i);
  });

  it("down прибирає рівно свою колонку", () => {
    expect(down).toMatch(
      /ALTER TABLE ai_photo_refine_grants\s+DROP COLUMN IF EXISTS refines_used/,
    );
    expect(down).not.toMatch(/DROP TABLE/i);
  });
});
