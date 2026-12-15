import { vi } from "vitest";
import type { NextFunction, Request, Response } from "express";
import { errorHandler } from "../../http/errorHandler.js";

/**
 * Спільний каркас стрес-тестів фото-ендпоінтів: Postgres замінено лічильниками
 * в памʼяті, які емулюють SQL квоти (`ai_usage_daily`) і грантів refine
 * (`ai_photo_refine_grants`). Фабрику db-мока викликають через динамічний
 * `import()` у `vi.mock`, тож стан модуля один і той самий для мока й тесту.
 */

export const fake = {
  user: "u-free",
  usage: new Map<string, number>(),
  grants: new Map<string, { at: Date; used: number }>(),
  grantQueries: [] as string[],
};

export function resetFake(): void {
  fake.user = "u-free";
  fake.usage.clear();
  fake.grants.clear();
  fake.grantQueries.length = 0;
}

export function createFakeDbModule() {
  const query = vi.fn(async (text: string, values: unknown[]) => {
    if (/INSERT INTO ai_usage_daily/i.test(text)) {
      const [subject, day, bucket, endpoint, cost, limit] = values as [
        string,
        string,
        string,
        string,
        number,
        number,
      ];
      const key = `${subject}|${day}|${bucket}|${endpoint}`;
      const next = (fake.usage.get(key) ?? 0) + cost;
      if (next > limit) return { rows: [], rowCount: 0 };
      fake.usage.set(key, next);
      return { rows: [{ request_count: next }], rowCount: 1 };
    }
    if (/UPDATE ai_usage_daily/i.test(text)) {
      const [subject, day, bucket, cost, endpoint] = values as [
        string,
        string,
        string,
        number,
        string,
      ];
      const key = `${subject}|${day}|${bucket}|${endpoint}`;
      fake.usage.set(key, Math.max(0, (fake.usage.get(key) ?? 0) - cost));
      return { rows: [], rowCount: 1 };
    }
    if (/ai_photo_refine_grants/i.test(text)) fake.grantQueries.push(text);
    if (/INSERT INTO ai_photo_refine_grants/i.test(text)) {
      const [user, sha, at] = values as [string, string, Date];
      fake.grants.set(`${user}|${sha}`, { at, used: 0 });
      return { rows: [], rowCount: 1 };
    }
    if (/UPDATE ai_photo_refine_grants[\s\S]*refines_used \+ 1/i.test(text)) {
      const [user, sha, freshAfter, max] = values as [
        string,
        string,
        Date,
        number,
      ];
      const g = fake.grants.get(`${user}|${sha}`);
      if (!g || g.at.getTime() <= freshAfter.getTime() || g.used >= max) {
        return { rows: [], rowCount: 0 };
      }
      g.used += 1;
      return { rows: [{ refines_used: g.used }], rowCount: 1 };
    }
    if (/UPDATE ai_photo_refine_grants[\s\S]*GREATEST/i.test(text)) {
      const [user, sha] = values as [string, string];
      const g = fake.grants.get(`${user}|${sha}`);
      if (g) g.used = Math.max(0, g.used - 1);
      return { rows: [], rowCount: g ? 1 : 0 };
    }
    if (/DELETE FROM ai_photo_refine_grants/i.test(text)) {
      const isGlobal = /ctid/i.test(text);
      const cutoff = (isGlobal ? values[0] : values[1]) as Date;
      for (const [k, g] of [...fake.grants]) {
        const mine = isGlobal || k.startsWith(`${String(values[0])}|`);
        if (mine && g.at.getTime() < cutoff.getTime()) fake.grants.delete(k);
      }
      return { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 0 };
  });
  const pool = { connect: vi.fn(), query };
  const passthrough = (_id: string, fn: (db: unknown) => unknown) => fn(pool);
  return {
    default: pool,
    pool,
    withUserContext: passthrough,
    withBypassContext: (fn: (db: unknown) => unknown) => fn(pool),
    withSubjectContext: passthrough,
  };
}

/** Заголовок PNG (12 байт), далі нулі до 200 байт: проходить magic-byte перевірку. */
export const PNG_HEADER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
export const JPEG_HEADER = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);

export function imageB64(header: Buffer, salt = 0, size = 200): string {
  const body = Buffer.alloc(size - header.length);
  body.writeUInt8(salt & 0xff, 0);
  return Buffer.concat([header, body]).toString("base64");
}
export const png = (salt: number): string => imageB64(PNG_HEADER, salt);

export interface TestRes {
  headers: Record<string, string>;
  statusCode: number;
  body: unknown;
  locals: Record<string, unknown>;
  status(code: number): TestRes;
  json(payload: unknown): TestRes;
  setHeader(name: string, value: string): void;
  once(event: string, cb: () => void): TestRes;
  on(event: string, cb: () => void): TestRes;
  /** Відіграти `finish` з потрібним статусом (спрацьовують refund-слухачі). */
  finishWith(status: number): void;
  /** Клієнт обірвав зʼєднання: `close` без `finish`. */
  closeUnfinished(): void;
}

export function makeRes(): TestRes & Response {
  const finish: Array<() => void> = [];
  const close: Array<() => void> = [];
  const res: TestRes = {
    headers: {},
    statusCode: 200,
    body: undefined,
    locals: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
    once(event, cb) {
      if (event === "finish") finish.push(cb);
      return this;
    },
    on(event, cb) {
      if (event === "close") close.push(cb);
      return this;
    },
    finishWith(status) {
      this.statusCode = status;
      for (const cb of finish) cb();
    },
    closeUnfinished() {
      for (const cb of close) cb();
    },
  };
  return res as TestRes & Response;
}

export function makeReq(body: unknown): Request {
  const req: Partial<Request> & { anthropicKey: string; user: { id: string } } =
    {
      headers: {},
      method: "POST",
      originalUrl: "/api/nutrition/photo",
      body,
      anthropicKey: "sk-test",
      user: { id: fake.user },
      socket: { remoteAddress: "1.2.3.4" } as Request["socket"],
    };
  return req as Request;
}

export type Gate = (req: Request, res: Response, next: NextFunction) => unknown;

export interface ChainOutcome {
  /** Запит пройшов гейт (квота/грант) і дійшов до хендлера. */
  passed: boolean;
  status: number;
  code?: string;
  res: TestRes & Response;
}

/**
 * Ланцюжок як на проді: гейт -> СПРАВЖНІЙ хендлер. Помилку хендлера (яку на
 * проді перетворив би `errorHandler`) переводимо у статус відповіді й
 * відіграємо `finish`, щоб спрацювали refund-слухачі (потрібні фейкові таймери).
 */
export async function runChain(
  gate: Gate,
  handler: (req: Request, res: Response) => Promise<void>,
  body: unknown,
  opts: { finish?: boolean } = {},
): Promise<ChainOutcome> {
  const req = makeReq(body);
  const res = makeRes();
  let passed = false;
  await gate(req, res, (() => {
    passed = true;
  }) as NextFunction);
  if (!passed) return { passed, status: res.statusCode, res };
  try {
    await handler(req, res);
  } catch (e) {
    // Той самий термінальний обробник, що й на проді: клієнт бачить рівно
    // його тіло, тож і витоки перевіряються по ньому.
    errorHandler(e as Error, req, res, () => undefined);
  }
  if (opts.finish !== false) {
    res.finishWith(res.statusCode);
    await vi.advanceTimersByTimeAsync(0);
  }
  const code = (res.body as { code?: string } | undefined)?.code;
  return { passed, status: res.statusCode, ...(code ? { code } : {}), res };
}

export const WEEK_KEY = (user: string): string =>
  `u:${user}|2026-06-08|week:photo|quota`;
export const usedQuota = (user = "u-free"): number =>
  fake.usage.get(WEEK_KEY(user)) ?? 0;
