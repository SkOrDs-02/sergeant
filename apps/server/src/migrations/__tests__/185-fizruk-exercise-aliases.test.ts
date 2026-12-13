// Міграція 185 - памʼять зіставлень назв вправ з інших застосунків,
// `fizruk_exercise_aliases` (спека hubchat-attachments, PR-3).
//
// Два лейни, як у `173-fizruk-exercise-prefs.test.ts`.
// 1. СТАТИЧНИЙ фіксує намір: нова таблиця з PK `(user_id, id)`, каскадом
//    від "user", CHECK на довжину ключа і вправи, без індексу і без DROP;
//    down прибирає лише її.
// 2. ЖИВИЙ ставить усі міграції з нуля на справжньому Postgres: вставка,
//    CHECK, каскад при видаленні людини, up -> down -> up. Soft-skip без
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
const UP_FILE = "185_fizruk_exercise_aliases.sql";
const DOWN_FILE = "185_fizruk_exercise_aliases.down.sql";
const TIMEOUT_MS = 180_000;

let up = "";
let down = "";

function statementsOnly(sql: string): string {
  return sql
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
}

describe("185 - форма (статичний лейн)", () => {
  beforeAll(async () => {
    up = await fs.readFile(path.join(MIGRATIONS_DIR, UP_FILE), "utf8");
    down = await fs.readFile(path.join(MIGRATIONS_DIR, DOWN_FILE), "utf8");
  });

  it("таблиця за зразком fizruk_exercise_prefs: PK (user_id, id), LWW, soft-delete", () => {
    const body = statementsOnly(up);
    expect(body).toMatch(
      /CREATE TABLE IF NOT EXISTS fizruk_exercise_aliases \(/,
    );
    expect(body).toMatch(
      /id\s+TEXT NOT NULL\s+CONSTRAINT fizruk_exercise_aliases_id_check CHECK \(char_length\(id\) BETWEEN 1 AND 200\),/,
    );
    expect(body).toMatch(
      /user_id\s+TEXT NOT NULL REFERENCES "user"\(id\) ON DELETE CASCADE,/,
    );
    expect(body).toMatch(
      /exercise_id\s+TEXT NOT NULL\s+CONSTRAINT fizruk_exercise_aliases_exercise_check CHECK \(char_length\(exercise_id\) BETWEEN 1 AND 100\),/,
    );
    expect(body).toMatch(/updated_at\s+TIMESTAMPTZ NOT NULL DEFAULT now\(\),/);
    expect(body).toMatch(/deleted_at\s+TIMESTAMPTZ,/);
    expect(body).toMatch(/PRIMARY KEY \(user_id, id\)/);
  });

  it("additive: без DROP, ALTER і окремого індексу (PK покриває)", () => {
    const body = statementsOnly(up);
    expect(body).not.toMatch(/\bDROP\b/);
    expect(body).not.toMatch(/\bALTER\b/);
    expect(body).not.toMatch(/CREATE\s+INDEX/i);
  });

  it("COMMENT ON TABLE", () => {
    expect(up).toMatch(/COMMENT ON TABLE fizruk_exercise_aliases IS/);
  });

  it("down прибирає лише нову таблицю", () => {
    const body = statementsOnly(down).trim();
    expect(body).toBe("DROP TABLE IF EXISTS fizruk_exercise_aliases;");
  });
});

describe("185 - живий Postgres", () => {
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
        `[185-fizruk-exercise-aliases] Skipping live lane: Testcontainers unavailable - ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
  }, TIMEOUT_MS);

  afterAll(async () => {
    await pool?.end().catch(() => {});
    await container?.stop().catch(() => {});
  }, TIMEOUT_MS);

  it("рядок на назву, CHECK на довжину, каскад при видаленні людини", async (ctx) => {
    if (!dockerAvailable) return ctx.skip();
    await pool!.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
       VALUES ('ea-u1', 'ea-u1', 'ea-u1@example.test', false, NOW(), NOW())`,
    );
    await pool!.query(
      `INSERT INTO fizruk_exercise_aliases (id, user_id, exercise_id)
       VALUES ('тяга верхнего блока к груди', 'ea-u1', 'cable_lat_pulldown')`,
    );
    const r = await pool!.query(
      `SELECT exercise_id, deleted_at FROM fizruk_exercise_aliases
        WHERE user_id = 'ea-u1' AND id = 'тяга верхнего блока к груди'`,
    );
    expect(r.rows[0]).toEqual({
      exercise_id: "cable_lat_pulldown",
      deleted_at: null,
    });
    await expect(
      pool!.query(
        `INSERT INTO fizruk_exercise_aliases (id, user_id, exercise_id)
         VALUES ('тяга верхнего блока к груди', 'ea-u1', 'lat_pulldown')`,
      ),
    ).rejects.toThrow(/fizruk_exercise_aliases_pkey/);
    await expect(
      pool!.query(
        `INSERT INTO fizruk_exercise_aliases (id, user_id, exercise_id)
         VALUES ('', 'ea-u1', 'lat_pulldown')`,
      ),
    ).rejects.toThrow(/fizruk_exercise_aliases_id_check/);
    await pool!.query(`DELETE FROM "user" WHERE id = 'ea-u1'`);
    const left = await pool!.query(
      `SELECT count(*)::int AS n FROM fizruk_exercise_aliases WHERE user_id = 'ea-u1'`,
    );
    expect(left.rows[0]).toEqual({ n: 0 });
  });

  it("up -> down -> up: таблиця зникає і повертається", async (ctx) => {
    if (!dockerAvailable) return ctx.skip();
    const exists = async () =>
      (
        await pool!.query<{ t: string | null }>(
          `SELECT to_regclass('public.fizruk_exercise_aliases')::text AS t`,
        )
      ).rows[0]!.t;
    await pool!.query(down);
    expect(await exists()).toBeNull();
    await pool!.query(down);
    await pool!.query(up);
    await pool!.query(up);
    expect(await exists()).toBe("fizruk_exercise_aliases");
  });
});
