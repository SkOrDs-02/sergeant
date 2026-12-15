import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import fc from "fast-check";
import {
  anthropicResponses,
  createAnthropicMockHandle,
} from "../../test/__mocks__/anthropic.js";

/**
 * Стрес грантів refine-photo (ADR-0100): модельна перевірка склейки гейта з
 * квотою, межі TTL, refund під паралельними збоями. Тут Postgres у памʼяті
 * (`photoStressKit`), тож сам SQL і його атомарність доводить лише
 * `photoGrantBackup.integration.test.ts`.
 */

vi.mock("../../auth.js", () => ({
  getSessionUser: vi.fn(async () => ({
    id: (await import("./photoStressKit.testkit.js")).fake.user,
  })),
}));
vi.mock("../../lib/anthropic.js", () => createAnthropicMockHandle());
vi.mock("../../db.js", async () =>
  (await import("./photoStressKit.testkit.js")).createFakeDbModule(),
);

import { requireAiQuota } from "../../http/index.js";
import { logger } from "../../obs/logger.js";
import { anthropicMessages as _anthropicMessages } from "../../lib/anthropic.js";
import { aiQuotaCircuitBreaker } from "../chat/aiQuotaCircuitBreaker.js";
import analyzePhoto from "./analyze-photo.js";
import refinePhoto from "./refine-photo.js";
import {
  REFINE_GRANT_MAX_FREE_REFINES,
  REFINE_GRANT_TTL_MS,
  __photoRefineGrantTestHooks,
  requireRefineGrantOrQuota,
} from "./photoRefineGrant.js";
import {
  fake,
  png,
  resetFake,
  runChain,
  usedQuota,
} from "./photoStressKit.testkit.js";

const anthropicMessages = _anthropicMessages as unknown as Mock;
const FREE_QUOTA = 3;

const analyze = (image: string) =>
  runChain(requireAiQuota("photo"), analyzePhoto, { image_base64: image });
const refine = (image: string) =>
  runChain(requireRefineGrantOrQuota(), refinePhoto, {
    image_base64: image,
    prior_result: {},
  });

beforeEach(() => {
  vi.spyOn(logger, "warn").mockImplementation(() => undefined);
  vi.spyOn(logger, "error").mockImplementation(() => undefined);
  resetFake();
  process.env["DATABASE_URL"] = "postgres://ignored";
  delete process.env["AI_QUOTA_DISABLED"];
  delete process.env["AI_QUOTA_FOUNDER_IDS"];
  aiQuotaCircuitBreaker.reset();
  __photoRefineGrantTestHooks.resetSweepClock();
  anthropicMessages.mockReset();
  anthropicMessages.mockResolvedValue(
    anthropicResponses.text(
      JSON.stringify({ dishName: "Борщ", macros: { kcal: 180 } }),
    ),
  );
  vi.useFakeTimers();
  // Понеділок 03:30 за Києвом: до кінця тижня квоти майже 7 діб запасу.
  vi.setSystemTime(new Date("2026-06-08T00:30:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("модель гейта: analyze/refine/час для двох користувачів і трьох кадрів", () => {
  type Op =
    | { kind: "analyze" | "refine"; user: 0 | 1; photo: 0 | 1 | 2 }
    | { kind: "wait"; ms: number };
  const ops = fc.array(
    fc.oneof(
      fc.record({
        kind: fc.constantFrom("analyze", "refine"),
        user: fc.constantFrom(0, 1),
        photo: fc.constantFrom(0, 1, 2),
      }),
      fc.record({
        kind: fc.constant("wait"),
        ms: fc.constantFrom(
          0,
          1,
          60_000,
          3_600_000,
          REFINE_GRANT_TTL_MS - 1,
          REFINE_GRANT_TTL_MS,
          REFINE_GRANT_TTL_MS + 1,
        ),
      }),
    ) as fc.Arbitrary<Op>,
    { minLength: 1, maxLength: 30 },
  );
  const USERS = ["u-a", "u-b"];
  const PHOTOS = [png(101), png(102), png(103)];

  it("квота й безкоштовні refine збігаються з еталоном на довільних послідовностях", async () => {
    await fc.assert(
      fc.asyncProperty(ops, async (seq) => {
        resetFake();
        vi.setSystemTime(new Date("2026-06-08T00:30:00Z"));
        __photoRefineGrantTestHooks.resetSweepClock();
        const quota = [0, 0];
        const grants = new Map<string, { at: number; used: number }>();
        let elapsed = 0;
        const week = 5 * 24 * 3_600_000;

        for (const op of seq) {
          if (op.kind === "wait") {
            if (elapsed + op.ms > week) continue;
            elapsed += op.ms;
            vi.setSystemTime(Date.now() + op.ms);
            continue;
          }
          fake.user = USERS[op.user]!;
          const key = `${op.user}|${op.photo}`;
          const photo = PHOTOS[op.photo]!;
          const q = quota[op.user]!;
          if (op.kind === "analyze") {
            const out = await analyze(photo);
            if (q >= FREE_QUOTA) {
              expect(out.status).toBe(429);
            } else {
              expect(out.status).toBe(200);
              quota[op.user] = q + 1;
              grants.set(key, { at: Date.now(), used: 0 });
            }
            continue;
          }
          const out = await refine(photo);
          const g = grants.get(key);
          const free =
            g !== undefined &&
            Date.now() - g.at < REFINE_GRANT_TTL_MS &&
            g.used < REFINE_GRANT_MAX_FREE_REFINES;
          if (free) {
            g.used += 1;
            expect(out.status).toBe(200);
          } else if (q >= FREE_QUOTA) {
            expect(out.status).toBe(429);
          } else {
            expect(out.status).toBe(200);
            quota[op.user] = q + 1;
          }
        }
        expect(usedQuota("u-a")).toBe(quota[0]);
        expect(usedQuota("u-b")).toBe(quota[1]);
      }),
      { seed: 20261215, numRuns: 120 },
    );
  });
});

describe("межі гранту", () => {
  it("рівно TTL: ще безкоштовно за мілісекунду до, платно рівно на межі", async () => {
    await analyze(png(1));
    vi.setSystemTime(Date.now() + REFINE_GRANT_TTL_MS - 1);
    expect((await refine(png(1))).status).toBe(200);
    expect(usedQuota()).toBe(1);

    vi.setSystemTime(Date.now() + 1);
    expect((await refine(png(1))).status).toBe(200);
    expect(usedQuota()).toBe(2);
  });

  it("порожній prior_result не дає безкоштовного аналізу довільного фото: платить кожне нове", async () => {
    for (const salt of [10, 11, 12]) {
      expect((await refine(png(salt))).status).toBe(200);
    }
    expect(usedQuota()).toBe(3);
    const fourth = await refine(png(13));
    expect(fourth.status).toBe(429);
    expect(fake.grants.size).toBe(0);
  });

  it("грант іншого користувача не діє, навіть коли кадр той самий", async () => {
    fake.user = "u-a";
    await analyze(png(1));
    fake.user = "u-b";
    expect((await refine(png(1))).status).toBe(200);
    expect(usedQuota("u-b")).toBe(1);
    expect([...fake.grants.values()].map((g) => g.used)).toEqual([0]);
  });
});

describe("списання гранту", () => {
  // Мок виконує UPDATE синхронно, тож він атомарний за побудовою і НЕ може
  // довести атомарність справжнього SQL. Тут перевіряється лише форма: одна
  // умовна інструкція без попереднього SELECT. Неатомарний
  // SELECT-потім-UPDATE дав би перестрибування стелі, і це показує лише
  // інтеграційний тест на справжньому Postgres (там є контроль).
  it("безкоштовний refine = один UPDATE з умовою refines_used < ліміт і RETURNING, без SELECT", async () => {
    await analyze(png(1));
    fake.grantQueries.length = 0;
    await refine(png(1));
    expect(fake.grantQueries).toHaveLength(1);
    expect(fake.grantQueries[0]).toMatch(
      /UPDATE ai_photo_refine_grants[\s\S]*refines_used = refines_used \+ 1[\s\S]*created_at > \$3[\s\S]*refines_used < \$4[\s\S]*RETURNING/,
    );
    expect(fake.grantQueries[0]).not.toMatch(/SELECT/i);
  });

  it("паралельні refine зі збоєм апстріму: спроби гранту й квота повертаються, лічильник не йде в мінус", async () => {
    await analyze(png(1));
    anthropicMessages.mockResolvedValue({
      response: { ok: false, status: 500 },
      data: { error: { message: "boom" } },
    });
    const results = await Promise.all(
      Array.from({ length: 8 }, () => refine(png(1))),
    );
    expect(results.every((r) => r.status === 502 || r.status === 429)).toBe(
      true,
    );
    expect(
      results.filter((r) => r.status === 502).length,
    ).toBeGreaterThanOrEqual(REFINE_GRANT_MAX_FREE_REFINES);
    const [grant] = [...fake.grants.values()];
    expect(grant?.used).toBe(0);
    expect(usedQuota()).toBe(1);
  });

  it("успішні паралельні refine: рівно ліміт безкоштовних, решта списує квоту один раз кожен", async () => {
    await analyze(png(1));
    const results = await Promise.all(
      Array.from({ length: 10 }, () => refine(png(1))),
    );
    const ok = results.filter((r) => r.status === 200).length;
    const denied = results.filter((r) => r.status === 429).length;
    // 5 безкоштовних + 2 платні (відро Free = 3, analyze уже взяв 1).
    expect(ok).toBe(REFINE_GRANT_MAX_FREE_REFINES + (FREE_QUOTA - 1));
    expect(denied).toBe(10 - ok);
    expect(usedQuota()).toBe(FREE_QUOTA);
    expect([...fake.grants.values()][0]?.used).toBe(
      REFINE_GRANT_MAX_FREE_REFINES,
    );
  });
});
