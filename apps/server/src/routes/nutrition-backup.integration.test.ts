/**
 * Integration tests for the nutrition backup-upload / backup-download
 * handlers (PR-5, Stage 2; re-pointed to Postgres by the pre-beta
 * schema-debt audit, 2026-08-04 — migration 114 `nutrition_backups`).
 *
 * The backup handlers used to be filesystem-only (`.data/nutrition-backup-
 * <key>.json` on the container's ephemeral filesystem — wiped on every
 * Coolify redeploy). They now write through to the `nutrition_backups`
 * table (`user_id, key` PK, `payload` JSONB), so this suite needs a real
 * Postgres (Testcontainers) rather than a temp directory.
 *
 * Tests:
 *   1. upload as user A → download as user A returns the original blob.
 *   2. user B cannot download user A's backup — the HMAC storage key is
 *      bound to userId, so different userId → different `key` → row not
 *      found → NotFoundError (status 404).
 *   3. re-upload (same user + token) upserts in place rather than erroring.
 *
 * `nutrition_backups.user_id` has `ON DELETE CASCADE REFERENCES
 * "user"(id)` (migration 114) — unlike the old filesystem path, every
 * caller now needs a REAL `"user"` row for the INSERT to succeed, so each
 * test seeds one via `seedIntegrationUser()` first.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Request, Response } from "express";
import type pg from "pg";
import {
  applyIntegrationEnv,
  bootIntegrationHarness,
  seedIntegrationUser,
  shutdownIntegrationHarness,
  INTEGRATION_TIMEOUT_MS,
} from "../test/createIntegrationApp.js";

// Dynamic import — env.ts reads process.env at module load time via parseEnv();
// applyIntegrationEnv() must run first so NUTRITION_BACKUP_KEY_SECRET is set.
let uploadHandler: typeof import("../modules/nutrition/backup-upload.js").default;
let downloadHandler: typeof import("../modules/nutrition/backup-download.js").default;
let pool: pg.Pool | undefined;
let dockerAvailable = false;
let skipReason: string | null = null;

// 48 hex chars — long enough to be an authentic-looking secret in logs.
const TEST_SECRET = "integration-test-backup-key-secret-48hex-abcdef12";

// ── fakes ───────────────────────────────────────────────────────────────────

interface TestRes {
  statusCode: number;
  body: unknown;
  status(code: number): TestRes;
  json(payload: unknown): TestRes;
}

function makeRes(): TestRes & Response {
  const res: TestRes = {
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res as TestRes & Response;
}

function makeReq(userId: string, body: unknown = {}, xToken?: string): Request {
  return {
    user: { id: userId },
    headers: xToken ? { "x-token": xToken } : {},
    body,
  } as unknown as Request;
}

// ── lifecycle ────────────────────────────────────────────────────────────────

/**
 * Recognizes ONLY genuine Docker/Testcontainers-availability failures —
 * CodeRabbit PR #627 review flagged that the `beforeAll` catch below used
 * to swallow EVERY error as "testcontainers unavailable", including
 * migration failures, missing env, or a broken handler import. Those must
 * fail loudly (they are real regressions, not "no Docker locally"); only
 * the specific signatures Testcontainers/Docker itself produces when the
 * runtime genuinely isn't reachable get treated as a local skip.
 */
function isDockerUnavailableError(e: unknown): boolean {
  const message = e instanceof Error ? e.message : String(e);
  return (
    // Testcontainers' own top-level error (`container-runtime/clients/client.js`)
    // when it can't find ANY working container runtime strategy.
    /could not find a working container runtime strategy/i.test(message) ||
    /cannot connect to the docker daemon/i.test(message) ||
    /is the docker daemon running/i.test(message) ||
    /docker\.sock/i.test(message) ||
    (/ENOENT/.test(message) && /docker/i.test(message))
  );
}

beforeAll(async () => {
  try {
    // Set env BEFORE importing handlers so env.ts.parseEnv() sees the secret.
    applyIntegrationEnv({ NUTRITION_BACKUP_KEY_SECRET: TEST_SECRET });
    const harness = await bootIntegrationHarness({ app: false });
    pool = harness.pool;
    dockerAvailable = true;

    ({ default: uploadHandler } =
      await import("../modules/nutrition/backup-upload.js"));
    ({ default: downloadHandler } =
      await import("../modules/nutrition/backup-download.js"));
  } catch (e) {
    if (process.env["CI"] || !isDockerUnavailableError(e)) throw e;
    skipReason = e instanceof Error ? e.message : String(e);
    console.warn(
      `[nutrition-backup integration] Skipping: testcontainers unavailable — ${skipReason}`,
    );
  }
}, INTEGRATION_TIMEOUT_MS);

afterAll(async () => {
  await shutdownIntegrationHarness();
}, INTEGRATION_TIMEOUT_MS);

/**
 * Зашифрований конверт у форматі клієнта (`encryptJsonToBlob`). Сервер з
 * часу `NutritionBackupBlobSchema` приймає лише його: довільний JSON-blob
 * дає 400, через що ці кейси червоніли. `data_b64` розрізняє версії.
 */
function envelope(dataB64 = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo="): {
  v: 1;
  alg: string;
  salt_b64: string;
  iv_b64: string;
  data_b64: string;
} {
  return {
    v: 1,
    alg: "PBKDF2-SHA256/AES-256-GCM",
    salt_b64: "AAECAwQFBgcICQoLDA0ODw==",
    iv_b64: "AAECAwQFBgcICQoL",
    data_b64: dataB64,
  };
}

// ── tests ────────────────────────────────────────────────────────────────────

describe("nutrition backup upload → download (integration)", () => {
  it(
    "upload as user A then download as user A returns the original blob",
    async (ctx) => {
      if (!dockerAvailable || !pool) return ctx.skip();
      const userId = "backup-integ-user-a";
      await seedIntegrationUser(pool, userId);
      const blob = envelope();

      // 1. Upload.
      const uploadRes = makeRes();
      await uploadHandler(makeReq(userId, { blob }, "tok-a"), uploadRes);
      const uploadBody = uploadRes.body as { ok: boolean; savedAt: number };

      expect(uploadRes.statusCode).toBe(200);
      expect(uploadBody.ok).toBe(true);
      expect(typeof uploadBody.savedAt).toBe("number");

      // 2. Download with same userId + same x-token → same HMAC key → same row.
      const downloadRes = makeRes();
      await downloadHandler(makeReq(userId, {}, "tok-a"), downloadRes);
      const downloadBody = downloadRes.body as {
        ok: boolean;
        blob: Record<string, unknown>;
      };

      expect(downloadRes.statusCode).toBe(200);
      expect(downloadBody.ok).toBe(true);
      expect(downloadBody.blob).toEqual(blob);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "user B cannot download user A's backup — different HMAC key → NotFoundError",
    async (ctx) => {
      if (!dockerAvailable || !pool) return ctx.skip();
      const userA = "backup-integ-user-a2";
      const userB = "backup-integ-user-b2";
      await seedIntegrationUser(pool, userA);
      await seedIntegrationUser(pool, userB);
      const blob = envelope("T05MWV9GT1JfQV9PTkxZX0ZPUl9BX09OTFk=");

      // Upload as user A.
      const uploadRes = makeRes();
      await uploadHandler(makeReq(userA, { blob }, "tok-shared"), uploadRes);
      expect(uploadRes.statusCode).toBe(200);

      // Download as user B using the same x-token.
      // HMAC(userB, "tok-shared", secret) ≠ HMAC(userA, "tok-shared", secret)
      // → different `key` → row not found → NotFoundError thrown by handler.
      await expect(
        downloadHandler(makeReq(userB, {}, "tok-shared"), makeRes()),
      ).rejects.toMatchObject({ status: 404, name: "NotFoundError" });
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "re-upload with the same user/token upserts in place (one row, latest payload wins)",
    async (ctx) => {
      if (!dockerAvailable || !pool) return ctx.skip();
      const userId = "backup-integ-user-c";
      await seedIntegrationUser(pool, userId);
      const v2 = envelope("VkVSU0lPTl9UV09fVkVSU0lPTl9UV09fMg==");

      await uploadHandler(
        makeReq(
          userId,
          { blob: envelope("VkVSU0lPTl9PTkVfVkVSU0lPTl9PTkVfMQ==") },
          "tok-c",
        ),
        makeRes(),
      );
      await uploadHandler(makeReq(userId, { blob: v2 }, "tok-c"), makeRes());

      const { rows } = await pool.query<{ payload: unknown }>(
        `SELECT payload FROM nutrition_backups WHERE user_id = $1`,
        [userId],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]!.payload).toEqual(v2);

      const downloadRes = makeRes();
      await downloadHandler(makeReq(userId, {}, "tok-c"), downloadRes);
      expect((downloadRes.body as { blob: unknown }).blob).toEqual(v2);
    },
    INTEGRATION_TIMEOUT_MS,
  );
});
