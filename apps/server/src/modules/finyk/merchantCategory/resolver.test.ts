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

function setup(over: Partial<MerchantResolverDeps> = {}) {
  const clock = { t: 1_000_000 };
  let calls = 0;
  const deps: MerchantResolverDeps = {
    ask: vi.fn(async () => OK_BEAUTY),
    store: vi.fn(async () => true),
    refresh: vi.fn(async () => true),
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
    refresh: deps.refresh as Mock<MerchantResolverDeps["refresh"]>,
    exists: deps.exists as Mock<MerchantResolverDeps["exists"]>,
    clock,
  };
}

describe("резолвер мерчантів", () => {
  it("питає модель і пише відповідь із впевненістю й версією", async () => {
    const { resolver, ask, store } = setup();
    expect(resolver.schedule("фоп ковальчук")).toBe("scheduled");
    await resolver.idle();
    expect(ask).toHaveBeenCalledWith("фоп ковальчук");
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
    resolver.schedule("k");
    expect(resolver.schedule("k")).toBe("in_flight");
    await resolver.idle();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("рішення, що вже є в кеші, моделі не коштує", async () => {
    const { resolver, ask } = setup({ exists: vi.fn(async () => true) });
    resolver.schedule("k");
    await resolver.idle();
    expect(ask).not.toHaveBeenCalled();
  });

  it("збій моделі не пишеться в кеш і ставить охолодження", async () => {
    const { resolver, store, clock } = setup({
      ask: vi.fn(async () => ({ ok: false, failure: "unavailable" }) as const),
    });
    resolver.schedule("k");
    await resolver.idle();
    expect(store).not.toHaveBeenCalled();
    expect(resolver.schedule("k")).toBe("deferred");
    clock.t += DEFAULT_MERCHANT_RESOLVER_LIMITS.unavailableCooldownMs + 1;
    expect(resolver.schedule("k")).toBe("scheduled");
  });

  it("годинна стеля зупиняє виклики", async () => {
    const { resolver, ask } = setup({
      limits: { ...DEFAULT_MERCHANT_RESOLVER_LIMITS, maxCallsPerHour: 1 },
    });
    resolver.schedule("a");
    resolver.schedule("b");
    await resolver.idle();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("вичерпаний бюджет: не ставить у чергу", () => {
    const { resolver } = setup({ budgetBreached: () => true });
    expect(resolver.schedule("k")).toBe("deferred");
  });

  it("refresh: перепитує наявний рядок без перевірки exists і пише через refresh", async () => {
    const { resolver, ask, store, refresh, exists } = setup({
      exists: vi.fn(async () => true),
    });
    expect(resolver.schedule("нова пошта", { refresh: true })).toBe(
      "scheduled",
    );
    await resolver.idle();
    expect(exists).not.toHaveBeenCalled();
    expect(ask).toHaveBeenCalledWith("нова пошта");
    expect(store).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledWith(
      expect.objectContaining({
        merchantKey: "нова пошта",
        categoryId: "beauty",
      }),
    );
  });
});
