import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

const { queryMock } = vi.hoisted(() => ({ queryMock: vi.fn() }));

vi.mock("../../db.js", () => ({
  default: { query: queryMock },
  pool: { query: queryMock },
  query: queryMock,
}));

import { env } from "../../env/env.js";
import handler from "./backup-upload.js";

// ── helpers ──────────────────────────────────────────────────────────────────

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
  body: unknown = {},
  xToken?: string,
): Request {
  return {
    user: userId !== undefined ? { id: userId } : undefined,
    headers: { "x-token": xToken ?? "tok-abc" },
    body,
  } as unknown as Request;
}

function asRecord(value: unknown): Record<string, unknown> {
  expect(value).toBeTruthy();
  expect(typeof value).toBe("object");
  expect(Array.isArray(value)).toBe(false);
  return value as Record<string, unknown>;
}

// ── fixtures ──────────────────────────────────────────────────────────────────

/** Зашифрований конверт у форматі клієнта (`encryptJsonToBlob`). */
function envelope(dataB64 = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo="): object {
  return {
    v: 1,
    alg: "PBKDF2-SHA256/AES-256-GCM",
    salt_b64: "AAECAwQFBgcICQoLDA0ODw==",
    iv_b64: "AAECAwQFBgcICQoL",
    data_b64: dataB64,
  };
}

const ORIGINAL_SECRET = env.NUTRITION_BACKUP_KEY_SECRET;
const TEST_SECRET = "test-secret-for-backup-upload-unit-tests-32bytes!";

// ── tests ─────────────────────────────────────────────────────────────────────

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockResolvedValue({ rows: [], rowCount: 1 });
  (env as Record<string, unknown>)["NUTRITION_BACKUP_KEY_SECRET"] = TEST_SECRET;
});

afterEach(() => {
  (env as Record<string, unknown>)["NUTRITION_BACKUP_KEY_SECRET"] =
    ORIGINAL_SECRET;
});

describe("nutrition backup-upload handler", () => {
  it("happy path: upsert-ить blob у nutrition_backups і повертає { ok: true, savedAt }", async () => {
    const blob = envelope();
    const nowBefore = Date.now();

    const res = makeRes();
    await handler(makeReq("user_99", { blob }, "tok-xyz"), res);

    expect(res.statusCode).toBe(200);
    const body = asRecord(res.body);
    expect(body["ok"]).toBe(true);
    expect(typeof body["savedAt"]).toBe("number");
    expect(body["savedAt"] as number).toBeGreaterThanOrEqual(nowBefore);

    expect(queryMock).toHaveBeenCalledTimes(1);
    const [sql, params] = queryMock.mock.calls[0]!;
    expect(sql).toMatch(/INSERT INTO nutrition_backups/);
    expect(sql).toMatch(/ON CONFLICT \(user_id, key\) DO UPDATE/);
    expect(params[0]).toBe("user_99");
    expect(typeof params[1]).toBe("string"); // HMAC key
    expect(JSON.parse(params[2] as string)).toEqual(blob);
  });

  it("тим самим запитом лишає не більше 3 бекапів на користувача", async () => {
    await handler(makeReq("user_99", { blob: envelope() }, "tok-1"), makeRes());

    expect(queryMock).toHaveBeenCalledTimes(1);
    const [sql, params] = queryMock.mock.calls[0]!;
    expect(sql).toMatch(/DELETE FROM nutrition_backups/);
    expect(sql).toMatch(/ORDER BY updated_at DESC\s+LIMIT \$4/);
    expect(params[3]).toBe(2);
  });

  it("кидає UnauthorizedError коли user відсутній у запиті", async () => {
    await expect(
      handler(makeReq(undefined, { blob: envelope() }), makeRes()),
    ).rejects.toMatchObject({
      name: "UnauthorizedError",
      status: 401,
    });
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("кидає AppError(503) коли NUTRITION_BACKUP_KEY_SECRET не задано", async () => {
    (env as Record<string, unknown>)["NUTRITION_BACKUP_KEY_SECRET"] = undefined;

    await expect(
      handler(makeReq("user_1", { blob: envelope() }), makeRes()),
    ).rejects.toMatchObject({
      name: "AppError",
      status: 503,
      code: "BACKUP_DISABLED",
    });
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("кидає ValidationError коли blob відсутній у body (schema fail)", async () => {
    await expect(
      // Передаємо body без поля blob — BackupUploadSchema.safeParse провалиться.
      handler(makeReq("user_1", {}), makeRes()),
    ).rejects.toMatchObject({
      name: "ValidationError",
      message: "Некоректні дані запиту",
    });
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("кидає AppError(413) коли data_b64 перевищує 2.5 МБ", async () => {
    await expect(
      handler(
        makeReq("user_1", { blob: envelope("A".repeat(2_500_004)) }),
        makeRes(),
      ),
    ).rejects.toMatchObject({
      name: "AppError",
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
    });
    expect(queryMock).not.toHaveBeenCalled();
  });

  it.each([
    ["plaintext-обʼєкт", { version: 2, entries: [{ id: "e1", kcal: 500 }] }],
    ["порожній обʼєкт", {}],
    ["рядок", "plain text"],
    ["інша версія", { ...envelope(), v: 2 }],
    ["інший алгоритм", { ...envelope(), alg: "none" }],
    ["зайве поле поруч із шифротекстом", { ...envelope(), note: "секрет" }],
    ["data_b64 не base64", envelope("це не base64!!")],
    ["data_b64 коротший за тег GCM", envelope("QUJD")],
    ["завелика сіль", { ...envelope(), salt_b64: "A".repeat(65) }],
  ])("відхиляє blob, що не є шифрованим конвертом: %s", async (_l, blob) => {
    await expect(
      handler(makeReq("user_1", { blob }), makeRes()),
    ).rejects.toMatchObject({ name: "ValidationError", status: 400 });
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("розмір рахується в байтах: кирилиця в зайвому полі не обходить ліміт", async () => {
    // 1 300 000 кириличних символів = 2 600 000 байт у UTF-8, але лише
    // 1 300 000 UTF-16 одиниць. Зайве поле відсікає `.strict()`, а байтовий
    // поріг у хендлері лишається страховкою для самого конверта.
    await expect(
      handler(
        makeReq("user_1", {
          blob: { ...envelope(), note: "ж".repeat(1_300_000) },
        }),
        makeRes(),
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("пробрасує DB-помилки без перехоплення", async () => {
    const ioErr = Object.assign(new Error("ECONNRESET"), {
      code: "ECONNRESET",
    });
    queryMock.mockRejectedValueOnce(ioErr);

    await expect(
      handler(makeReq("user_1", { blob: envelope() }), makeRes()),
    ).rejects.toThrow("ECONNRESET");
  });

  it("різні userId дають різні HMAC-ключі (ізоляція між юзерами)", async () => {
    const blob = envelope();

    await handler(makeReq("alice", { blob }, "same-token"), makeRes());
    await handler(makeReq("bob", { blob }, "same-token"), makeRes());

    expect(queryMock).toHaveBeenCalledTimes(2);
    const keyAlice = queryMock.mock.calls[0]![1][1] as string;
    const keyBob = queryMock.mock.calls[1]![1][1] as string;
    // HMAC різного userId дає різний ключ.
    expect(keyAlice).not.toBe(keyBob);
  });
});
