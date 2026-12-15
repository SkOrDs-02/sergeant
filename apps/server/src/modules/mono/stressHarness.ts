/**
 * Спільні хелпери стрес-тестів Monobank (вебхук, бекфіл, читання) на
 * справжньому Postgres. Не тест сам по собі: його імпортують
 * `*.stress.integration.test.ts` цієї теки.
 */
import type { Request, Response } from "express";
import type pg from "pg";
import { webhookSecretHash } from "./crypto.js";

export interface CapturedRes {
  statusCode: number;
  body: unknown;
  status(code: number): CapturedRes;
  json(payload: unknown): CapturedRes;
}

export function makeRes(): CapturedRes & Response {
  const res: CapturedRes = {
    statusCode: 200,
    body: undefined,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res as CapturedRes & Response;
}

/**
 * Статус, який побачив би клієнт: `AppError` обробник помилок Express віддає
 * з його `status`, будь-який інший виняток стає 500.
 */
export async function statusOf(
  handler: (req: Request, res: Response) => Promise<void>,
  req: Request,
): Promise<{ status: number; body: unknown; error?: unknown }> {
  const res = makeRes();
  try {
    await handler(req, res);
    return { status: res.statusCode, body: res.body };
  } catch (error) {
    const status = (error as { status?: unknown } | null)?.status;
    return {
      status: typeof status === "number" ? status : 500,
      body: undefined,
      error,
    };
  }
}

/** Лише ті поля Express-запиту, які читають обробники Monobank. */
function fakeReq(fields: Partial<Request> & Record<string, unknown>): Request {
  return fields as Request;
}

export function webhookReq(secret: string, body: unknown): Request {
  return fakeReq({ params: { secret }, headers: {}, body });
}

export function userReq(userId: string, query: Record<string, string> = {}) {
  return fakeReq({ method: "GET", query, user: { id: userId } });
}

export interface ItemOverrides {
  id: string;
  time: number;
  [key: string]: unknown;
}

export function statementEvent(account: string, item: ItemOverrides) {
  return {
    type: "StatementItem",
    data: {
      account,
      statementItem: {
        description: "Кава",
        mcc: 5814,
        amount: -6500,
        operationAmount: -6500,
        currencyCode: 980,
        balance: 1_000_000,
        ...item,
      },
    },
  };
}

export async function seedMonoUser(
  pool: pg.Pool,
  userId: string,
  secret: string,
): Promise<void> {
  await pool.query(
    `INSERT INTO "user" (id, email, name, "emailVerified", "createdAt", "updatedAt")
     VALUES ($1, $2, $1, true, NOW(), NOW())
     ON CONFLICT (id) DO NOTHING`,
    [userId, `${userId}@stress.local`],
  );
  await pool.query(
    `INSERT INTO mono_connection
       (user_id, token_ciphertext, token_iv, token_tag, token_fingerprint,
        webhook_secret_hash, status)
     VALUES ($1, $2, $3, $4, 'fp', $5, 'active')
     ON CONFLICT (user_id) DO NOTHING`,
    [
      userId,
      Buffer.from("ct"),
      Buffer.from("iv"),
      Buffer.from("tag"),
      webhookSecretHash(secret),
    ],
  );
}

export async function seedMonoAccount(
  pool: pg.Pool,
  userId: string,
  accountId: string,
  currencyCode = 980,
): Promise<void> {
  await pool.query(
    `INSERT INTO mono_account (user_id, mono_account_id, currency_code, balance)
     VALUES ($1, $2, $3, 0)
     ON CONFLICT (user_id, mono_account_id) DO NOTHING`,
    [userId, accountId, currencyCode],
  );
}

/** Детермінований ГПВЧ для перемішувань (повторюваність падінь). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: readonly T[], rnd: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
