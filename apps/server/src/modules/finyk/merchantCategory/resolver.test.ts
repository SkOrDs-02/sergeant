// Резолвер кроку 5 каскаду: модель і БД підставлені залежностями.
import { describe, expect, it, vi, type Mock } from "vitest";
import {
  DEFAULT_MERCHANT_RESOLVER_LIMITS,
  createMerchantCategoryResolver,
  type MerchantResolverDeps,
} from "./resolver.js";
import type { MerchantModelAnswer } from "./model.js";

const OK_BEAUTY: MerchantModelAnswer = {
  ok: true,
  categoryId: "beauty",
  confidence: 0.85,
  audit: { model: "m", category: "beauty" },
};

const Q = { description: "ФОП Ковальчук", mcc: null };

function setup(over: Partial<MerchantResolverDeps> = {}) {
  const clock = { t: 1_000_000 };
  let calls = 0;
  const deps: MerchantResolverDeps = {
    ask: vi.fn(async () => OK_BEAUTY),
    store: vi.fn(async () => true),
    exists: vi.fn(async () => false),
    consumeHourlyCall: vi.fn(async (limit: number) => ++calls <= limit),
    budgetBreached: () => false,
    now: () => clock.t,
    catalogVersion: 3,
    limits: { ...DEFAULT_MERCHANT_RESOLVER_LIMITS },
    ...over,
  };
  return {
    resolver: createMerchantCategoryResolver(deps),
    ask: deps.ask as Mock<MerchantResolverDeps["ask"]>,
    store: deps.store as Mock<MerchantResolverDeps["store"]>,
    clock,
  };
}

describe("резолвер мерчантів", () => {
  it("питає модель і пише відповідь із впевненістю й версією", async () => {
    const { resolver, ask, store } = setup();
    expect(resolver.schedule("фоп ковальчук", Q)).toBe("scheduled");
    await resolver.idle();
    expect(ask).toHaveBeenCalledWith(Q);
    expect(store).toHaveBeenCalledWith({
      merchantKey: "фоп ковальчук",
      catalogVersion: 3,
      categoryId: "beauty",
      confidence: 0.85,
      modelResponse: OK_BEAUTY.audit,
    });
  });

  it("один ключ дає один виклик, навіть якщо його ставлять двічі", async () => {
    const { resolver, ask } = setup();
    resolver.schedule("k", Q);
    expect(resolver.schedule("k", Q)).toBe("in_flight");
    await resolver.idle();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("рішення, що вже є в кеші, моделі не коштує", async () => {
    const { resolver, ask } = setup({ exists: vi.fn(async () => true) });
    resolver.schedule("k", Q);
    await resolver.idle();
    expect(ask).not.toHaveBeenCalled();
  });

  it("збій моделі не пишеться в кеш і ставить охолодження", async () => {
    const { resolver, store, clock } = setup({
      ask: vi.fn(async () => ({ ok: false, failure: "unavailable" }) as const),
    });
    resolver.schedule("k", Q);
    await resolver.idle();
    expect(store).not.toHaveBeenCalled();
    expect(resolver.schedule("k", Q)).toBe("deferred");
    clock.t += DEFAULT_MERCHANT_RESOLVER_LIMITS.unavailableCooldownMs + 1;
    expect(resolver.schedule("k", Q)).toBe("scheduled");
  });

  it("годинна стеля зупиняє виклики", async () => {
    const { resolver, ask } = setup({
      limits: { ...DEFAULT_MERCHANT_RESOLVER_LIMITS, maxCallsPerHour: 1 },
    });
    resolver.schedule("a", Q);
    resolver.schedule("b", Q);
    await resolver.idle();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("вичерпаний бюджет: не ставить у чергу", () => {
    const { resolver } = setup({ budgetBreached: () => true });
    expect(resolver.schedule("k", Q)).toBe("deferred");
  });
});
