// Міграція 193 - проходження активної програми, `fizruk_programs.program_run`
// (спека fizruk-warmup-notes-program-weeks, § 3).
//
// Два лейни, як у `168-notification-quiet-hours.test.ts`.
// 1. СТАТИЧНИЙ фіксує намір: одна nullable колонка, без DROP,
//    down прибирає рівно своє.
// 2. ЖИВИЙ ставить усі міграції з нуля на справжньому Postgres: наявний
//    рядок лишається з NULL, up -> down -> up. Soft-skip без
//    Docker.

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import pg from "pg";
import { GenericContainer, Wait } from "testcontainers";
import type { StartedTestContainer } from "testcontainers";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "..");
const UP_FILE = "193_fizruk_program_run.sql";
const DOWN_FILE = "193_fizruk_program_run.down.sql";
const TIMEOUT_MS = 180_000;

let up = "";
let down = "";

function statementsOnly(sql: string): string {
  return sql
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
}

describe("193 - форма (статичний лейн)", () => {
  beforeAll(async () => {
    up = await fs.readFile(path.join(MIGRATIONS_DIR, UP_FILE), "utf8");
    down = await fs.readFile(path.join(MIGRATIONS_DIR, DOWN_FILE), "utf8");
  });

  it("одна nullable колонка з межею довжини, additive", () => {
    const body = statementsOnly(up);
    expect(body).toMatch(
      /ALTER TABLE fizruk_programs\s+ADD COLUMN IF NOT EXISTS program_run TEXT\s+CONSTRAINT fizruk_programs_program_run_check CHECK \(char_length\(program_run\) <= 1000\);/,
    );
    expect(body).not.toMatch(/NOT NULL|DEFAULT|\bDROP\b/);
    expect(up).toMatch(/COMMENT ON COLUMN fizruk_programs\.program_run IS/);
  });

  it("down прибирає лише свою колонку", () => {
    const body = statementsOnly(down);
    expect(body).toMatch(/DROP COLUMN IF EXISTS program_run;/);
    expect(body).not.toMatch(/active_program_id/);
  });
});

describe("193 - живий Postgres", () => {
  let container: StartedTestContainer | null = null;
  let pool: pg.Pool | null = null;
  let dockerAvailable = false;

  beforeAll(async () => {
    try {
      container = await new GenericContainer("pgvector/pgvector:pg17")
        .withEnvironment({
          POSTGRES_USER: "hub",
          POSTGRES_PASSWORD: "hub",
          POSTGRES_DB: "hub_test",
        })
        .withExposedPorts(5432)
        .withWaitStrategy(
          Wait.forLogMessage(
            /database system is ready to accept connections/,
            2,
          ),
        )
        .start();
      pool = new pg.Pool({
        connectionString: `postgresql://hub:hub@${container.getHost()}:${container.getMappedPort(5432)}/hub_test`,
        max: 4,
      });
      const files = (await fs.readdir(MIGRATIONS_DIR))
        .filter((f) => /^\d{3}_.+\.sql$/.test(f) && !f.endsWith(".down.sql"))
        .sort();
      for (const f of files) {
        const sql = (
          await fs.readFile(path.join(MIGRATIONS_DIR, f), "utf8")
        ).trim();
        if (sql) await pool.query(sql);
      }
      dockerAvailable = true;
    } catch (e) {
      console.warn(
        `[193-fizruk-program-run] Skipping live lane: Testcontainers unavailable - ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
  }, TIMEOUT_MS);

  afterAll(async () => {
    await pool?.end().catch(() => {});
    await container?.stop().catch(() => {});
  }, TIMEOUT_MS);

  it("наявний рядок лишається з NULL, задовгий запис відкидає CHECK", async (ctx) => {
    if (!dockerAvailable) return ctx.skip();
    await pool!.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
       VALUES ('pr-u1', 'pr-u1', 'pr-u1@example.test', false, NOW(), NOW())`,
    );
    await pool!.query(
      `INSERT INTO fizruk_programs (user_id, active_program_id) VALUES ('pr-u1', 'ppl')`,
    );
    const r = await pool!.query(
      `SELECT program_run FROM fizruk_programs WHERE user_id = 'pr-u1'`,
    );
    expect(r.rows[0]).toEqual({ program_run: null });
    await expect(
      pool!.query(
        `UPDATE fizruk_programs SET program_run = repeat('x', 1001) WHERE user_id = 'pr-u1'`,
      ),
    ).rejects.toThrow(/fizruk_programs_program_run_check/);
  });

  it("up -> down -> up: колонка зникає і повертається", async (ctx) => {
    if (!dockerAvailable) return ctx.skip();
    const columns = async () =>
      (
        await pool!.query<{ column_name: string }>(
          `SELECT column_name FROM information_schema.columns
            WHERE table_name = 'fizruk_programs'`,
        )
      ).rows.map((r) => r.column_name);
    await pool!.query(down);
    expect(await columns()).not.toContain("program_run");
    expect(await columns()).toContain("active_program_id");
    await pool!.query(down);
    await pool!.query(up);
    await pool!.query(up);
    expect(await columns()).toContain("program_run");
  });
});
