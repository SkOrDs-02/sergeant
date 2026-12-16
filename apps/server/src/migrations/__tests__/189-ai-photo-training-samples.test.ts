// Міграція 189 — датасет фото страв для навчання моделі
// (`ai_photo_training_samples` + `user_preferences.ai_training_consent`).
//
// Два лейни, як у `153-ai-photo-refine-grants.test.ts`.
// 1. СТАТИЧНИЙ фіксує намір: additive, FK на "user" з каскадом (фото не
//    переживає акаунт), UNIQUE (user_id, image_sha256) під upsert, дефолт
//    згоди TRUE (opt-out, рішення власника 2026-12-14), down прибирає своє.
// 2. ЖИВИЙ ставить усі міграції з нуля і ганяє СПРАВЖНІЙ код
//    `photoTrainingSamples.ts`, `exportPhotoDataset.ts` і
//    `upsertUserPreferences` по справжній схемі: `db.js` тут лише
//    перенаправлено на пул контейнера. Soft-skip без Docker.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import pg from "pg";
import { GenericContainer, Wait } from "testcontainers";
import type { StartedTestContainer } from "testcontainers";

const holder = vi.hoisted(() => ({ pool: null as unknown }));

vi.mock("../../db.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const run = (fn: (db: unknown) => Promise<unknown>) => fn(holder.pool);
  return {
    ...actual,
    withUserContext: (_userId: string, fn: (db: unknown) => Promise<unknown>) =>
      run(fn),
    withBypassContext: (fn: (db: unknown) => Promise<unknown>) => run(fn),
  };
});
vi.mock("../../http/badOutputRefundCap.js", () => ({
  isDatabaseConfigured: () => true,
}));

const {
  recordAnalyzeSample,
  recordRefineSample,
  recordCorrection,
  PENDING_TTL_MS,
  __photoTrainingTestHooks,
} = await import("../../modules/nutrition/photoTrainingSamples.js");
const { photoSha256 } =
  await import("../../modules/nutrition/photoRefineGrant.js");
const { runExport } = await import("../../scripts/exportPhotoDataset.js");
const { upsertUserPreferences } =
  await import("../../modules/me/dataRights.js");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "..");
const UP_FILE = "189_ai_photo_training_samples.sql";
const DOWN_FILE = "189_ai_photo_training_samples.down.sql";
const TIMEOUT_MS = 180_000;

// Справжній JPEG-підпис + хвіст: кадр має пережити base64 -> BYTEA -> base64.
const IMAGE_B64 = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.from("photo-bytes-".repeat(20)),
]).toString("base64");

function statementsOnly(sql: string): string {
  return sql
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
}

describe("189 — форма (статичний лейн)", () => {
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

  it("згода opt-out: колонка NOT NULL DEFAULT TRUE", () => {
    expect(up).toMatch(
      /ADD COLUMN IF NOT EXISTS ai_training_consent BOOLEAN NOT NULL DEFAULT TRUE/,
    );
  });

  it("таблиця з FK-каскадом і UNIQUE (user_id, image_sha256)", () => {
    expect(up).toMatch(/CREATE TABLE IF NOT EXISTS ai_photo_training_samples/);
    expect(up).toMatch(
      /user_id\s+TEXT\s+NOT NULL REFERENCES "user"\(id\) ON DELETE CASCADE/,
    );
    expect(up).toMatch(/UNIQUE \(user_id, image_sha256\)/);
  });

  it("additive: без DROP у forward-міграції (Hard Rule #4)", () => {
    expect(up).not.toMatch(/\bDROP\b/);
  });

  it("down прибирає рівно своє", () => {
    expect(down).toMatch(/DROP TABLE IF EXISTS ai_photo_training_samples;/);
    expect(down).toMatch(/DROP COLUMN IF EXISTS ai_training_consent;/);
  });
});

describe("189 — живий Postgres", () => {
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
      holder.pool = pool;
      dockerAvailable = true;
    } catch (e) {
      console.warn(
        `[189-ai-photo-training-samples] Skipping live lane: Testcontainers unavailable — ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
  }, TIMEOUT_MS);

  afterAll(async () => {
    await pool?.end().catch(() => {});
    await container?.stop().catch(() => {});
  }, TIMEOUT_MS);

  async function seedUser(id: string, consent?: boolean): Promise<void> {
    await pool!.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
       VALUES ($1, $1, $1 || '@example.test', false, NOW(), NOW())`,
      [id],
    );
    if (consent === undefined) {
      // Рядок без явного значення: діє DEFAULT колонки.
      // `health_data_consent` DEFAULT FALSE, а експорт вимагає обидві згоди
      // (фото їжі це дані здоровʼя), тож тут вона виставлена явно.
      await pool!.query(
        `INSERT INTO user_preferences (user_id, health_data_consent) VALUES ($1, TRUE)`,
        [id],
      );
    } else {
      await pool!.query(
        `INSERT INTO user_preferences (user_id, ai_training_consent, health_data_consent) VALUES ($1, $2, TRUE)`,
        [id, consent],
      );
    }
  }

  async function rows(userId: string) {
    const r = await pool!.query(
      `SELECT * FROM ai_photo_training_samples WHERE user_id = $1`,
      [userId],
    );
    return r.rows;
  }

  const analyze = (userId: string, image = IMAGE_B64) =>
    recordAnalyzeSample({
      userId,
      imageBase64: image,
      mimeType: "image/jpeg",
      model: "test/vision",
      result: { dishName: "Сирники", items: [{ name: "Сирники" }] },
    });

  it("analyze -> refine -> збереження дає закриту пару, кадр цілий", async (ctx) => {
    if (!dockerAvailable) return ctx.skip();
    await seedUser("ds-u1");
    await analyze("ds-u1");
    await recordRefineSample({
      userId: "ds-u1",
      imageBase64: IMAGE_B64,
      result: { dishName: "Сирники зі сметаною" },
      qna: [{ question: "Скільки штук?", answer: "4" }],
    });
    const stored = await recordCorrection("ds-u1", {
      image_sha256: photoSha256(IMAGE_B64),
      items: [
        {
          name: "Сирники",
          grams: 200,
          kcal: 420,
          protein_g: 28,
          fat_g: 18,
          carbs_g: 36,
        },
      ],
    });
    expect(stored).toBe(true);
    const [row] = await rows("ds-u1");
    expect(row.ai_result.dishName).toBe("Сирники");
    expect(row.refined_result.dishName).toBe("Сирники зі сметаною");
    expect(row.refine_qna[0].answer).toBe("4");
    expect(row.refine_count).toBe(1);
    expect(row.final_items[0].grams).toBe(200);
    expect(row.corrected_at).not.toBeNull();
    expect(Buffer.from(row.image).toString("base64")).toBe(IMAGE_B64);

    // Друге збереження тієї самої пари нічого не переписує.
    expect(
      await recordCorrection("ds-u1", {
        image_sha256: photoSha256(IMAGE_B64),
        items: [
          {
            name: "Інше",
            grams: null,
            kcal: null,
            protein_g: null,
            fat_g: null,
            carbs_g: null,
          },
        ],
      }),
    ).toBe(false);
  });

  it("вимкнена згода: кадр не зберігається, feedback дає stored=false", async (ctx) => {
    if (!dockerAvailable) return ctx.skip();
    await seedUser("ds-u2", false);
    await analyze("ds-u2");
    expect(await rows("ds-u2")).toHaveLength(0);
    expect(
      await recordCorrection("ds-u2", {
        image_sha256: photoSha256(IMAGE_B64),
        items: [
          {
            name: "Борщ",
            grams: 300,
            kcal: 150,
            protein_g: 5,
            fat_g: 6,
            carbs_g: 18,
          },
        ],
      }),
    ).toBe(false);
  });

  it("без рядка налаштувань збору немає (fail-closed)", async (ctx) => {
    if (!dockerAvailable) return ctx.skip();
    await pool!.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
       VALUES ('ds-u3', 'ds-u3', 'ds-u3@example.test', false, NOW(), NOW())`,
    );
    await analyze("ds-u3");
    expect(await rows("ds-u3")).toHaveLength(0);
  });

  it("незбережений кадр старший за добу стирається, збережений лишається", async (ctx) => {
    if (!dockerAvailable) return ctx.skip();
    await seedUser("ds-u4");
    await analyze("ds-u4", IMAGE_B64 + "AAAA");
    await pool!.query(
      `UPDATE ai_photo_training_samples SET created_at = $2 WHERE user_id = $1`,
      ["ds-u4", new Date(Date.now() - PENDING_TTL_MS - 60_000)],
    );
    __photoTrainingTestHooks.resetSweepClock();
    await analyze("ds-u4");
    const left = await rows("ds-u4");
    expect(left).toHaveLength(1);
    expect(left[0].image_sha256).toBe(photoSha256(IMAGE_B64));
  });

  it("експорт віддає лише закриті пари і без user_id", async (ctx) => {
    if (!dockerAvailable) return ctx.skip();
    const lines: string[] = [];
    const count = await runExport(
      pool!,
      { out: null, since: null, help: false },
      (l) => lines.push(l),
    );
    expect(count).toBe(1);
    const rec = JSON.parse(lines[0]!);
    expect(rec).not.toHaveProperty("user_id");
    expect(typeof rec.id).toBe("number");
    expect(rec.image_base64).toBe(IMAGE_B64);
    expect(rec.final_items[0].name).toBe("Сирники");
  });

  it("експорт не віддає закриті пари без однієї з двох згод, навіть якщо рядок лишився", async (ctx) => {
    if (!dockerAvailable) return ctx.skip();
    // ds-u5: навчання вимкнено; ds-u6: немає згоди на дані здоровʼя.
    // Рядки вставлені повз `upsertUserPreferences` (імітація збою чистки).
    await seedUser("ds-u5", false);
    await seedUser("ds-u6");
    await pool!.query(
      `UPDATE user_preferences SET health_data_consent = FALSE WHERE user_id = 'ds-u6'`,
    );
    for (const id of ["ds-u5", "ds-u6"]) {
      await pool!.query(
        `INSERT INTO ai_photo_training_samples
           (user_id, image_sha256, image, image_mime, ai_result, final_items, corrected_at)
         VALUES ($1, 'stale', 'x', 'image/jpeg', '{}'::jsonb, '[]'::jsonb, NOW())`,
        [id],
      );
    }
    const lines: string[] = [];
    const count = await runExport(
      pool!,
      { out: null, since: null, help: false },
      (l) => lines.push(l),
    );
    expect(count).toBe(1);
  });

  it("відкликання згоди на навчання чи на дані здоровʼя стирає зібране; видалення акаунта теж", async (ctx) => {
    if (!dockerAvailable) return ctx.skip();
    expect(await rows("ds-u1")).toHaveLength(1);
    const prefs = await upsertUserPreferences(pool!, "ds-u1", {
      aiTrainingConsent: false,
    });
    expect(prefs.aiTrainingConsent).toBe(false);
    expect(await rows("ds-u1")).toHaveLength(0);

    expect(await rows("ds-u4")).toHaveLength(1);
    await pool!.query(
      `UPDATE user_preferences SET health_data_consent = true WHERE user_id = $1`,
      ["ds-u4"],
    );
    await upsertUserPreferences(pool!, "ds-u4", { healthDataConsent: false });
    expect(await rows("ds-u4")).toHaveLength(0);

    await analyze("ds-u4");
    expect(await rows("ds-u4")).toHaveLength(1);
    await pool!.query(`DELETE FROM "user" WHERE id = $1`, ["ds-u4"]);
    expect(await rows("ds-u4")).toHaveLength(0);
  });

  it("down.sql відкочує, up.sql повертає: ідемпотентно", async (ctx) => {
    if (!dockerAvailable) return ctx.skip();
    const downSql = await fs.readFile(
      path.join(MIGRATIONS_DIR, DOWN_FILE),
      "utf8",
    );
    const upSql = await fs.readFile(path.join(MIGRATIONS_DIR, UP_FILE), "utf8");
    await pool!.query(downSql);
    const gone = await pool!.query(
      `SELECT to_regclass('public.ai_photo_training_samples') AS t`,
    );
    expect(gone.rows[0].t).toBeNull();
    await pool!.query(upSql);
    await pool!.query(upSql);
    const back = await pool!.query(
      `SELECT to_regclass('public.ai_photo_training_samples') AS t`,
    );
    expect(back.rows[0].t).not.toBeNull();
  });
});
