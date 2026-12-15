import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import type { Request, Response } from "express";

/**
 * Стрес бекапу nutrition: ворожі тіла, межі розміру, ключі, відсутній секрет.
 * Хендлери справжні, `query` замоканий. Те, що залежить від справжнього
 * Postgres (паралельні upload), лежить в `photoGrantBackup.integration.test.ts`.
 */

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }));
vi.mock("../../db.js", () => ({
  default: { query: queryMock },
  pool: { query: queryMock },
  query: queryMock,
}));

import { env } from "../../env/env.js";
import upload from "./backup-upload.js";
import download from "./backup-download.js";
import { safeBackupKeyFromToken } from "../../lib/backupKey.js";

const SECRET = "stress-secret-for-backup-tests-0123456789";
const SEED = 20261215;
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const chars = (alphabet: string, minLength: number, maxLength: number) =>
  fc
    .array(fc.constantFrom(...alphabet), { minLength, maxLength })
    .map((a) => a.join(""));
const ORIGINAL_SECRET = env.NUTRITION_BACKUP_KEY_SECRET;
const MAX_BYTES = 2_500_000;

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
function makeReq(
  userId: string | undefined,
  body: unknown,
  xToken?: string | string[],
): Request {
  return {
    user: userId === undefined ? undefined : { id: userId },
    headers: xToken === undefined ? {} : { "x-token": xToken },
    body,
  } as unknown as Request;
}
const envelope = (data = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=") => ({
  v: 1,
  alg: "PBKDF2-SHA256/AES-256-GCM",
  salt_b64: "AAECAwQFBgcICQoLDA0ODw==",
  iv_b64: "AAECAwQFBgcICQoL",
  data_b64: data,
});
const setSecret = (v: string | undefined) => {
  (env as Record<string, unknown>)["NUTRITION_BACKUP_KEY_SECRET"] = v;
};
const status = async (p: Promise<unknown>) =>
  p.then(
    () => 200,
    (e: { status?: number }) => e.status ?? 500,
  );

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockResolvedValue({ rows: [], rowCount: 1 });
  setSecret(SECRET);
});
afterEach(() => setSecret(ORIGINAL_SECRET));

describe("секрет ключів не заданий: 503 до будь-якої валідації й БД", () => {
  it.each([undefined, ""])("секрет %j, довільне тіло", async (secret) => {
    setSecret(secret);
    await fc.assert(
      fc.asyncProperty(fc.anything(), async (body) => {
        expect(await status(upload(makeReq("u1", body), makeRes()))).toBe(503);
        expect(await status(download(makeReq("u1", body), makeRes()))).toBe(
          503,
        );
      }),
      { seed: SEED, numRuns: 60 },
    );
    expect(queryMock).not.toHaveBeenCalled();
  });
});

describe("upload: ворожі тіла", () => {
  it("будь-яке тіло, що не є шифрованим конвертом, -> 400/413 без звернення до БД", async () => {
    const hostile = fc.oneof(
      fc.constantFrom(undefined, null, [], "", "blob", 0, true),
      fc.record({ blob: fc.anything() }),
      fc.record({
        blob: fc.record({ data_b64: fc.anything() }, { requiredKeys: [] }),
      }),
      fc.dictionary(
        fc.constantFrom("blob", "__proto__", "constructor"),
        fc.anything(),
      ),
    );
    await fc.assert(
      fc.asyncProperty(hostile, async (body) => {
        const code = await status(upload(makeReq("u1", body), makeRes()));
        expect([400, 413]).toContain(code);
      }),
      { seed: SEED, numRuns: 200 },
    );
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("точність шифротексту: збережене байт-у-байт те, що надіслано (сервер не нормалізує)", async () => {
    const b64 = chars(B64, 1, 64);
    await fc.assert(
      fc.asyncProperty(b64, b64, chars(B64, 24, 64), async (salt, iv, data) => {
        queryMock.mockClear();
        const blob = { ...envelope(data), salt_b64: salt, iv_b64: iv };
        const res = makeRes();
        const code = await status(upload(makeReq("u1", { blob }), res));
        if (code === 200) {
          // Підміна IV чи тега, що лишається валідним base64, сервер виявити не може:
          // він зберігає непрозорий конверт і не розшифровує його.
          expect(JSON.parse(queryMock.mock.calls[0]![1][2] as string)).toEqual(
            blob,
          );
        } else {
          expect(code).toBe(400);
          expect(queryMock).not.toHaveBeenCalled();
        }
      }),
      { seed: SEED, numRuns: 150 },
    );
  });

  it.each([
    ["url-safe алфавіт", { data_b64: "A".repeat(30) + "-_" }],
    ["пробіл усередині", { data_b64: "A".repeat(30) + " " + "B".repeat(10) }],
    ["перенос рядка", { data_b64: "A".repeat(30) + "\n" }],
    ["= посередині", { data_b64: "A".repeat(30) + "=" + "B".repeat(10) }],
    ["три =", { data_b64: "A".repeat(30) + "===" }],
    ["порожня сіль", { salt_b64: "" }],
    ["порожній iv", { iv_b64: "" }],
    ["unicode у iv", { iv_b64: "ЖЖЖЖ" }],
    ["NUL у data", { data_b64: "A".repeat(30) + "\u0000" }],
    ["v як рядок", { v: "1" }],
    ["v = 2", { v: 2 }],
    ["alg у іншому регістрі", { alg: "pbkdf2-sha256/aes-256-gcm" }],
    ["зайве поле __proto__", JSON.parse('{"__proto__":{"x":1}}') as object],
  ])("битий шифротекст: %s -> 400", async (_l, patch) => {
    const blob = { ...envelope(), ...patch };
    expect(await status(upload(makeReq("u1", { blob }), makeRes()))).toBe(400);
    expect(queryMock).not.toHaveBeenCalled();
  });

  // Схема лише обмежує зверху iv/salt, хоча коментар до неї каже «12-байтовий
  // iv, 16-байтова сіль». Клієнтський бекап видалено, тож це рішення власника,
  // а не тест, що має впасти.
  it("документує: укорочені iv і сіль схема приймає", async () => {
    const blob = { ...envelope(), iv_b64: "AA==", salt_b64: "AA==" };
    expect(await status(upload(makeReq("u1", { blob }), makeRes()))).toBe(200);
  });

  it("межа 2 500 000 байт серіалізованого конверта: рівно проходить, на байт більше 413", async () => {
    const overhead = JSON.stringify(envelope("")).length;
    const fits = "A".repeat(MAX_BYTES - overhead);
    const ok = makeRes();
    await upload(makeReq("u1", { blob: envelope(fits) }), ok);
    expect(ok.statusCode).toBe(200);
    expect(queryMock).toHaveBeenCalledTimes(1);

    queryMock.mockClear();
    for (const n of [fits.length + 1, MAX_BYTES, MAX_BYTES + 1]) {
      const c = await status(
        upload(makeReq("u1", { blob: envelope("A".repeat(n)) }), makeRes()),
      );
      // 413 від байтового порогу хендлера; схема в `MAX_BYTES + 1` до нього не доходить.
      expect(c).toBe(413);
    }
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("відповідь: лише { ok, savedAt }, savedAt безпечне ціле (не рядок з bigint)", async () => {
    const res = makeRes();
    await upload(makeReq("u1", { blob: envelope() }), res);
    expect(Object.keys(res.body as object).sort()).toEqual(["ok", "savedAt"]);
    const { savedAt } = res.body as { savedAt: unknown };
    expect(Number.isSafeInteger(savedAt)).toBe(true);
  });

  it("весь запис і підчищення старих бекапів іде ОДНІЄЮ інструкцією (немає напівзаписаного стану)", async () => {
    await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        upload(makeReq("u1", { blob: envelope() }, `tok-${i}`), makeRes()),
      ),
    );
    expect(queryMock).toHaveBeenCalledTimes(6);
    for (const [sql] of queryMock.mock.calls) {
      expect(sql).toMatch(
        /^\s*WITH up AS \(\s*INSERT INTO nutrition_backups[\s\S]*DELETE FROM nutrition_backups/,
      );
    }
  });
});

describe("ключі: ізоляція між користувачами", () => {
  const user = chars(B64.slice(0, 62), 1, 32);
  const token = fc.oneof(
    fc.constant(undefined),
    fc.string({ maxLength: 40 }),
    fc.array(fc.string({ maxLength: 10 }), { minLength: 1, maxLength: 3 }),
  );

  it("upload і download однієї пари (user, token) б'ють в один ключ, чужий user чи token у інший", async () => {
    await fc.assert(
      fc.asyncProperty(user, user, token, token, async (a, b, t1, t2) => {
        queryMock.mockReset();
        queryMock.mockResolvedValue({
          rows: [{ payload: { ok: 1 } }],
          rowCount: 1,
        });
        await upload(makeReq(a, { blob: envelope() }, t1), makeRes());
        await download(makeReq(a, undefined, t1), makeRes());
        const [up, down] = queryMock.mock.calls;
        const keyUp = up![1][1] as string;
        expect(keyUp).toMatch(/^[0-9a-f]{32}$/);
        // Читання завжди прив'язане до сесійного user_id, а не до чогось із запиту.
        expect(up![1][0]).toBe(a);
        expect(down![1]).toEqual([a, keyUp]);
        if (a !== b) {
          expect(safeBackupKeyFromToken(b, t1, SECRET)).not.toBe(keyUp);
        }
        const same =
          (t1 ? String(t1) : "public") === (t2 ? String(t2) : "public");
        expect(safeBackupKeyFromToken(a, t2, SECRET) === keyUp).toBe(same);
      }),
      { seed: SEED, numRuns: 120 },
    );
  });
});

describe("download", () => {
  it("віддає payload як є для будь-якого JSON і не змінює його", async () => {
    await fc.assert(
      fc.asyncProperty(fc.jsonValue(), async (payload) => {
        queryMock.mockResolvedValueOnce({ rows: [{ payload }], rowCount: 1 });
        const res = makeRes();
        await download(makeReq("u1", undefined, "t"), res);
        expect(res.body).toEqual({ ok: true, blob: payload });
      }),
      { seed: SEED, numRuns: 100 },
    );
  });
});
