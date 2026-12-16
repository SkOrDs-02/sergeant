import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MERCHANT_RESOLVER_LIMITS,
  createMerchantCategoryResolver,
  type MerchantResolverDeps,
} from "./resolver.js";
import type { MerchantModelAnswer } from "./model.js";

/**
 * Резолвер мерчантів під навантаженням: стеля паралельності, злиття
 * паралельних запитів одного ключа, стеля черги, годинна стеля і бюджет.
 * Модель тут керований фейк: кожен виклик чекає, доки тест його відпустить,
 * тож «скільки викликів одночасно» видно напряму, без таймерів.
 */

const OK: MerchantModelAnswer = {
  ok: true,
  categoryId: "cafe",
  confidence: 0.9,
  audit: { model: "m" },
};

function harness(over: Partial<MerchantResolverDeps> = {}) {
  let running = 0;
  let peak = 0;
  const asked: string[] = [];
  const pending: Array<() => void> = [];
  const stored = new Set<string>();
  let hourly = 0;
  const deps: MerchantResolverDeps = {
    ask: vi.fn(async (key: string) => {
      asked.push(key);
      running += 1;
      peak = Math.max(peak, running);
      await new Promise<void>((resolve) => pending.push(resolve));
      running -= 1;
      return OK;
    }),
    store: vi.fn(async (r) => {
      stored.add(r.merchantKey);
      return true;
    }),
    refresh: vi.fn(async () => true),
    exists: vi.fn(async (key: string) => stored.has(key)),
    consumeHourlyCall: vi.fn(async (limit: number) => ++hourly <= limit),
    budgetBreached: () => false,
    now: () => 0,
    catalogVersion: 1,
    limits: { ...DEFAULT_MERCHANT_RESOLVER_LIMITS },
    ...over,
  };
  const resolver = createMerchantCategoryResolver(deps);
  /** Відпускає всі виклики моделі, що чекають, доки резолвер не стихне. */
  async function drain(): Promise<void> {
    for (let guard = 0; guard < 10_000; guard++) {
      await new Promise((r) => setImmediate(r));
      const batch = pending.splice(0);
      if (batch.length === 0 && resolver.stats().running === 0) break;
      for (const release of batch) release();
    }
    await resolver.idle();
  }
  return {
    resolver,
    deps,
    asked,
    stored,
    drain,
    peak: () => peak,
  };
}

describe("резолвер мерчантів: навантаження", () => {
  it("cache stampede: 100 паралельних schedule одного мерчанта дають один виклик моделі", async () => {
    const h = harness();
    const outcomes = Array.from({ length: 100 }, () =>
      h.resolver.schedule("сільпо"),
    );
    expect(outcomes.filter((o) => o === "scheduled")).toHaveLength(1);
    await h.drain();
    expect(h.asked).toEqual(["сільпо"]);
    // Після запису в кеш повторний schedule моделі не коштує.
    h.resolver.schedule("сільпо");
    await h.drain();
    expect(h.asked).toHaveLength(1);
  });

  it("стеля паралельності тримається для будь-якої послідовності ключів", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom(..."abcdefghijklmnop".split("")), {
          minLength: 1,
          maxLength: 120,
        }),
        fc.integer({ min: 1, max: 6 }),
        async (keys, concurrency) => {
          const h = harness({
            limits: { ...DEFAULT_MERCHANT_RESOLVER_LIMITS, concurrency },
          });
          for (const k of keys) h.resolver.schedule(k);
          await h.drain();
          expect(h.peak()).toBeLessThanOrEqual(concurrency);
          // Кожен ключ спитано рівно раз: дубль або злився в польоті, або
          // зупинився на `exists` після запису.
          expect(new Set(h.asked).size).toBe(h.asked.length);
          expect(new Set(h.asked)).toEqual(new Set(keys));
        },
      ),
      { numRuns: 100 },
    );
  });

  it("стеля черги: 1000 різних мерчантів не роздувають чергу і не кличуть модель понад неї", async () => {
    const h = harness();
    const outcomes = Array.from({ length: 1000 }, (_, i) =>
      h.resolver.schedule(`m${i}`),
    );
    const { concurrency, maxQueue } = DEFAULT_MERCHANT_RESOLVER_LIMITS;
    expect(outcomes.filter((o) => o === "scheduled")).toHaveLength(
      concurrency + maxQueue,
    );
    expect(h.resolver.stats().queued).toBe(maxQueue);
    await h.drain();
    expect(h.asked).toHaveLength(concurrency + maxQueue);
  });

  it("годинна стеля обмежує виклики моделі незалежно від кількості мерчантів", async () => {
    const h = harness({
      limits: { ...DEFAULT_MERCHANT_RESOLVER_LIMITS, maxCallsPerHour: 25 },
    });
    for (let i = 0; i < 200; i++) h.resolver.schedule(`m${i}`);
    await h.drain();
    expect(h.asked).toHaveLength(25);
    // Відкладені через стелю ключі стоять на охолодженні, а не в черзі.
    expect(h.resolver.schedule("m199")).toBe("deferred");
  });

  it("бюджет, вичерпаний посеред черги, зупиняє решту викликів", async () => {
    let breached = false;
    const h = harness({ budgetBreached: () => breached });
    for (let i = 0; i < 50; i++) h.resolver.schedule(`m${i}`);
    breached = true;
    await h.drain();
    // Перші `concurrency` уже стартували до перемикання.
    expect(h.asked.length).toBeLessThanOrEqual(
      DEFAULT_MERCHANT_RESOLVER_LIMITS.concurrency,
    );
    expect(h.resolver.schedule("new")).toBe("deferred");
  });

  it("охолодження не росте без межі: 10 тис. збоїв тримають мапу в стелі", async () => {
    const h = harness({
      ask: vi.fn(async () => ({ ok: false, failure: "unavailable" }) as const),
      limits: {
        ...DEFAULT_MERCHANT_RESOLVER_LIMITS,
        maxQueue: 20_000,
        maxCallsPerHour: 1_000_000,
        maxCooldownEntries: 100,
      },
    });
    for (let i = 0; i < 10_000; i++) h.resolver.schedule(`m${i}`);
    await h.drain();
    // Найстаріші записи витіснено: ключ m0 знову можна планувати.
    expect(h.resolver.schedule("m0")).toBe("scheduled");
    expect(h.resolver.schedule("m9999")).toBe("deferred");
  });
});
