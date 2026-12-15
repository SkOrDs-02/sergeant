/**
 * Гонки на справжньому Postgres (Testcontainers; без Docker локально
 * скіпається, як решта `*.integration.test.ts`): ліміт безкоштовних refine на
 * грант (ADR-0100, міграції 153/179) і паралельні upload бекапу (міграція 114).
 * Юніт-тести з мокованим пулом цього довести не можуть: їхній UPDATE
 * атомарний за побудовою.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";
import type pg from "pg";
import {
  applyIntegrationEnv,
  bootIntegrationHarness,
  seedIntegrationUser,
  shutdownIntegrationHarness,
  INTEGRATION_TIMEOUT_MS,
} from "../../test/createIntegrationApp.js";

const hook = vi.hoisted(() => ({
  /** Перехоплювач upsert-інструкції бекапу (для детермінованого перетину транзакцій). */
  upsert: null as
    null | ((text: string, values: unknown[]) => Promise<unknown>),
}));

vi.mock("../../auth.js", () => ({
  getSessionUser: vi.fn(
    async (req: { user?: { id: string } }) => req.user ?? null,
  ),
}));
vi.mock("../../db.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../db.js")>();
  return {
    ...actual,
    query: (async (text: string, values?: unknown[], meta?: { op?: string }) =>
      hook.upsert && meta?.op === "nutrition_backup_upsert"
        ? hook.upsert(text, values ?? [])
        : actual.query(text, values, meta as never)) as typeof actual.query,
  };
});

let grantMod: typeof import("./photoRefineGrant.js");
let uploadHandler: typeof import("./backup-upload.js").default;
let downloadHandler: typeof import("./backup-download.js").default;
let pool: pg.Pool | undefined;
let dockerAvailable = false;

function isDockerUnavailableError(e: unknown): boolean {
  const message = e instanceof Error ? e.message : String(e);
  return (
    /could not find a working container runtime strategy/i.test(message) ||
    /cannot connect to the docker daemon/i.test(message) ||
    /is the docker daemon running/i.test(message) ||
    /docker\.sock/i.test(message) ||
    (/ENOENT/.test(message) && /docker/i.test(message))
  );
}

beforeAll(async () => {
  try {
    applyIntegrationEnv({
      NUTRITION_BACKUP_KEY_SECRET:
        "integration-stress-backup-secret-0123456789",
      AI_QUOTA_DISABLED: undefined,
    });
    const harness = await bootIntegrationHarness({ app: false });
    pool = harness.pool;
    dockerAvailable = true;
    grantMod = await import("./photoRefineGrant.js");
    ({ default: uploadHandler } = await import("./backup-upload.js"));
    ({ default: downloadHandler } = await import("./backup-download.js"));
  } catch (e) {
    if (process.env["CI"] || !isDockerUnavailableError(e)) throw e;
    console.warn(
      `[nutrition race integration] Skipping: testcontainers unavailable - ${
        e instanceof Error ? e.message : String(e)
      }`,
    );
  }
}, INTEGRATION_TIMEOUT_MS);

afterAll(async () => {
  await shutdownIntegrationHarness();
}, INTEGRATION_TIMEOUT_MS);

function pngB64(salt: number): string {
  const head = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d,
  ]);
  const body = Buffer.alloc(188);
  body.writeUInt16BE(salt, 0);
  return Buffer.concat([head, body]).toString("base64");
}

/** Проганяє гейт refine як на проді: `"next"` (безкоштовно чи списано) або код відмови. */
async function gate(userId: string, image: string): Promise<"next" | number> {
  const req = {
    headers: {},
    body: { image_base64: image },
    user: { id: userId },
    socket: { remoteAddress: "1.2.3.4" },
  } as unknown as Request;
  let statusCode = 200;
  const res = {
    status(c: number) {
      statusCode = c;
      return res;
    },
    json: () => res,
    setHeader() {},
    once: () => res,
  } as unknown as Response;
  let passed = false;
  await grantMod.requireRefineGrantOrQuota()(req, res, (() => {
    passed = true;
  }) as NextFunction);
  return passed ? "next" : statusCode;
}

async function grantRow(userId: string, image: string) {
  const { rows } = await pool!.query<{ refines_used: number }>(
    `SELECT refines_used FROM ai_photo_refine_grants WHERE user_id = $1 AND image_sha256 = $2`,
    [userId, grantMod.photoSha256(image)],
  );
  return rows[0];
}

async function paidPhotos(userId: string): Promise<number> {
  const { rows } = await pool!.query<{ n: string }>(
    `SELECT COALESCE(SUM(request_count), 0) AS n FROM ai_usage_daily
      WHERE subject_key = $1 AND bucket = 'week:photo'`,
    [`u:${userId}`],
  );
  return Number(rows[0]!.n);
}

describe("refine-photo: ліміт безкоштовних refine на справжньому Postgres", () => {
  const MAX = 5;

  it(
    "паралельні refine одного кадру: рівно ліміт безкоштовних, решта платить квоту один раз",
    async (ctx) => {
      if (!dockerAvailable || !pool) return ctx.skip();
      const user = "race-grant-user";
      const image = pngB64(1);
      await seedIntegrationUser(pool, user);
      await grantMod.recordPhotoRefineGrant(user, image);

      const outs = await Promise.all(
        Array.from({ length: 12 }, () => gate(user, image)),
      );

      // 5 безкоштовних + 3 платні (відро Free = 3); решта 4 отримують 429.
      expect(outs.filter((o) => o === "next")).toHaveLength(MAX + 3);
      expect(outs.filter((o) => o === 429)).toHaveLength(4);
      expect((await grantRow(user, image))?.refines_used).toBe(MAX);
      expect(await paidPhotos(user)).toBe(3);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  // Контроль: неатомарний SELECT-потім-UPDATE, у якому всі читачі встигають
  // прочитати лічильник до першого запису (бар'єр робить це детермінованим).
  // Він перестрибує стелю, тож тест вище справді ловить такий варіант, а не
  // проходить тому, що вузьке місце пулу випадково серіалізувало запити.
  it(
    "контроль: неатомарний варіант перестрибує стелю при тому самому навантаженні",
    async (ctx) => {
      if (!dockerAvailable || !pool) return ctx.skip();
      const user = "race-grant-control";
      const image = pngB64(2);
      await seedIntegrationUser(pool, user);
      await grantMod.recordPhotoRefineGrant(user, image);
      const sha = grantMod.photoSha256(image);

      const readers = 8;
      let arrived = 0;
      let release!: () => void;
      const allRead = new Promise<void>((r) => (release = r));
      let granted = 0;
      await Promise.all(
        Array.from({ length: readers }, async () => {
          const { rows } = await pool!.query<{ refines_used: number }>(
            `SELECT refines_used FROM ai_photo_refine_grants WHERE user_id = $1 AND image_sha256 = $2`,
            [user, sha],
          );
          if (++arrived === readers) release();
          await allRead;
          const used = rows[0]!.refines_used;
          if (used < MAX) {
            await pool!.query(
              `UPDATE ai_photo_refine_grants SET refines_used = $3 WHERE user_id = $1 AND image_sha256 = $2`,
              [user, sha, used + 1],
            );
            granted++;
          }
        }),
      );
      expect(granted).toBeGreaterThan(MAX);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "TTL і власник у справжньому SQL: свіжий грант безкоштовний, старший за 24 год і чужий платні",
    async (ctx) => {
      if (!dockerAvailable || !pool) return ctx.skip();
      const [owner, other] = ["ttl-owner", "ttl-other"];
      const image = pngB64(3);
      await seedIntegrationUser(pool, owner!);
      await seedIntegrationUser(pool, other!);
      await grantMod.recordPhotoRefineGrant(owner!, image);
      const age = (interval: string) =>
        pool!.query(
          `UPDATE ai_photo_refine_grants SET created_at = NOW() - $2::interval WHERE user_id = $1`,
          [owner, interval],
        );

      await age("23 hours 59 minutes");
      expect(await gate(owner!, image)).toBe("next");
      expect((await grantRow(owner!, image))?.refines_used).toBe(1);
      expect(await paidPhotos(owner!)).toBe(0);

      await age("24 hours 1 second");
      expect(await gate(owner!, image)).toBe("next");
      expect((await grantRow(owner!, image))?.refines_used).toBe(1);
      expect(await paidPhotos(owner!)).toBe(1);

      await age("1 minute");
      expect(await gate(other!, image)).toBe("next");
      expect(await paidPhotos(other!)).toBe(1);
      expect(await grantRow(other!, image)).toBeUndefined();
    },
    INTEGRATION_TIMEOUT_MS,
  );
});

describe("backup-upload: паралельні запити одного користувача", () => {
  const MAX_BACKUPS = 3;
  const env = (i: number) => ({
    v: 1,
    alg: "PBKDF2-SHA256/AES-256-GCM",
    salt_b64: "AAECAwQFBgcICQoLDA0ODw==",
    iv_b64: "AAECAwQFBgcICQoL",
    data_b64: Buffer.from(`payload-${String(i).padStart(20, "0")}`).toString(
      "base64",
    ),
  });
  const req = (user: string, body: unknown, token?: string) =>
    ({
      user: { id: user },
      headers: token ? { "x-token": token } : {},
      body,
    }) as unknown as Request;
  const res = () => {
    const r = {
      statusCode: 200,
      body: undefined as unknown,
      status(c: number) {
        this.statusCode = c;
        return this;
      },
      json(p: unknown) {
        this.body = p;
        return this;
      },
    };
    return r as typeof r & Response;
  };
  const rowCount = async (user: string) =>
    Number(
      (
        await pool!.query<{ n: string }>(
          `SELECT COUNT(*) AS n FROM nutrition_backups WHERE user_id = $1`,
          [user],
        )
      ).rows[0]!.n,
    );

  it(
    "той самий ключ: усі 200, один рядок, у ньому цілий конверт одного з переможців",
    async (ctx) => {
      if (!dockerAvailable || !pool) return ctx.skip();
      const user = "backup-same-key";
      await seedIntegrationUser(pool, user);
      const blobs = Array.from({ length: 8 }, (_, i) => env(i));
      const outs = blobs.map(() => res());
      await Promise.all(
        blobs.map((blob, i) =>
          uploadHandler(req(user, { blob }, "tok"), outs[i]!),
        ),
      );
      expect(outs.every((o) => o.statusCode === 200)).toBe(true);
      expect(await rowCount(user)).toBe(1);
      const down = res();
      await downloadHandler(req(user, {}, "tok"), down);
      expect(blobs).toContainEqual((down.body as { blob: unknown }).blob);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "пачка різних токенів: наступний upload підчищає до 3 рядків",
    async (ctx) => {
      if (!dockerAvailable || !pool) return ctx.skip();
      const user = "backup-burst";
      await seedIntegrationUser(pool, user);
      await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          uploadHandler(req(user, { blob: env(i) }, `t${i}`), res()),
        ),
      );
      expect(await rowCount(user)).toBeGreaterThanOrEqual(MAX_BACKUPS);
      await uploadHandler(req(user, { blob: env(99) }, "t-final"), res());
      expect(await rowCount(user)).toBe(MAX_BACKUPS);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  // Стеля 3 рахується DELETE-ом за знімком ДО власного INSERT. Запити, які
  // стартують, поки жоден ще не закомітився, не бачать один одного, і жоден
  // нічого не видаляє. Тут це доведено детерміновано: кожен upsert виконується
  // у відкритій транзакції, і коміт іде лише після того, як усі виконались.
  // Advisory-лок на користувача свідомо не додано: надлишок живе до наступного
  // upload, який сам обрізає до стелі.
  it(
    "upload-и, що перетинаються в часі, перевищують стелю лише до наступного upload",
    async (ctx) => {
      if (!dockerAvailable || !pool) return ctx.skip();
      const user = "backup-overlap";
      await seedIntegrationUser(pool, user);
      const overlapping = 6;
      let arrived = 0;
      let release!: () => void;
      const allExecuted = new Promise<void>((r) => (release = r));
      hook.upsert = async (text, values) => {
        const client = await pool!.connect();
        try {
          await client.query("BEGIN");
          const out = await client.query(text, values);
          if (++arrived === overlapping) release();
          await allExecuted;
          await client.query("COMMIT");
          return out;
        } finally {
          client.release();
        }
      };
      try {
        await Promise.all(
          Array.from({ length: overlapping }, (_, i) =>
            uploadHandler(req(user, { blob: env(i) }, `o${i}`), res()),
          ),
        );
      } finally {
        hook.upsert = null;
      }
      expect(await rowCount(user)).toBe(overlapping);
      await uploadHandler(req(user, { blob: env(99) }, "o-final"), res());
      expect(await rowCount(user)).toBe(MAX_BACKUPS);
    },
    INTEGRATION_TIMEOUT_MS,
  );
});
