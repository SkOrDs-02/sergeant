/**
 * Асинхронний резолвер спільного кешу категорій мерчантів (етап 2 спеки
 * `docs/work/specs/finyk-smart-categorization.md`). Копія підходу комори
 * (`modules/nutrition/pantryCategoryResolver.ts`).
 *
 * Модель ніколи не стоїть на шляху відповіді: `schedule()` ставить мерчанта
 * в чергу й повертається одразу.
 *
 *  - Один ключ дає один виклик моделі: паралельні запити зливаються
 *    (`inFlight`), запис іде з `ON CONFLICT DO NOTHING`.
 *  - Застаріла слабка відповідь («Інше» або < 0,5, старша за 14 днів)
 *    перепитується з `refresh: true`: перевірки «рядок уже є» немає, а запис
 *    іде умовним `UPDATE` (рішення власника 2026-12-16).
 *  - Збій, ліміт чи відповідь поза переліком у кеш не пишуться; ключ іде на
 *    охолодження, щоб клієнт, який перепитує, не довбав мертвий шлюз.
 *  - AI-квоту користувача не списує (модель доступна на Free, рішення
 *    власника 2026-12-14). Проти витрат: денний стоп Anthropic-бюджету,
 *    глобальна годинна стеля викликів (спільна для реплік) і мала
 *    паралельність.
 *
 * AI-DANGER: описи мерчантів у логи не пишемо (Hard Rule #21): лише причини.
 */
import { MERCHANT_MODEL_CATALOG_VERSION } from "@sergeant/finyk-domain/lib";
import { getPerTargetRateLimit } from "../../../http/rateLimit.js";
import { isAnthropicBudgetHardExceeded } from "../../../obs/anthropicBudgetGuard.js";
import { logger } from "../../../obs/logger.js";
import {
  merchantCategoryExists,
  refreshMerchantAiResolution,
  storeMerchantAiResolution,
} from "./cache.js";
import {
  askModelForMerchantCategory,
  type MerchantModelAnswer,
} from "./model.js";

export interface MerchantResolverLimits {
  concurrency: number;
  maxQueue: number;
  maxCallsPerHour: number;
  unavailableCooldownMs: number;
  rejectedCooldownMs: number;
  maxCooldownEntries: number;
}

export const DEFAULT_MERCHANT_RESOLVER_LIMITS: MerchantResolverLimits = {
  concurrency: 3,
  maxQueue: 300,
  maxCallsPerHour: 600,
  unavailableCooldownMs: 5 * 60_000,
  rejectedCooldownMs: 60 * 60_000,
  maxCooldownEntries: 5_000,
};

export interface MerchantResolverDeps {
  ask: (merchantKey: string) => Promise<MerchantModelAnswer>;
  store: typeof storeMerchantAiResolution;
  refresh: typeof refreshMerchantAiResolution;
  exists: (merchantKey: string, catalogVersion: number) => Promise<boolean>;
  consumeHourlyCall: (limit: number) => Promise<boolean>;
  budgetBreached: () => boolean;
  now: () => number;
  catalogVersion: number;
  limits: MerchantResolverLimits;
}

export type MerchantScheduleOutcome = "scheduled" | "in_flight" | "deferred";

export interface MerchantScheduleOptions {
  /** Перепитати застарілу слабку відповідь, а не заповнити порожнє місце. */
  refresh?: boolean;
}

export interface MerchantCategoryResolver {
  schedule: (
    merchantKey: string,
    options?: MerchantScheduleOptions,
  ) => MerchantScheduleOutcome;
  idle: () => Promise<void>;
  stats: () => { running: number; queued: number };
}

export function createMerchantCategoryResolver(
  deps: MerchantResolverDeps,
): MerchantCategoryResolver {
  const { limits } = deps;
  const inFlight = new Set<string>();
  const queue: Array<{ key: string; refresh: boolean }> = [];
  const cooldownUntil = new Map<string, number>();
  let running = 0;
  let idleWaiters: Array<() => void> = [];

  function inCooldown(key: string): boolean {
    const until = cooldownUntil.get(key);
    if (until === undefined) return false;
    if (until > deps.now()) return true;
    cooldownUntil.delete(key);
    return false;
  }

  function startCooldown(key: string, ms: number): void {
    if (cooldownUntil.size >= limits.maxCooldownEntries) {
      const oldest = cooldownUntil.keys().next().value;
      if (oldest !== undefined) cooldownUntil.delete(oldest);
    }
    cooldownUntil.set(key, deps.now() + ms);
  }

  function notifyIdle(): void {
    if (running === 0 && queue.length === 0) {
      const waiters = idleWaiters;
      idleWaiters = [];
      for (const w of waiters) w();
    }
  }

  async function resolveOne(key: string, refresh: boolean): Promise<void> {
    if (deps.budgetBreached()) {
      startCooldown(key, limits.unavailableCooldownMs);
      logger.warn({
        msg: "finyk_merchant_category.deferred",
        reason: "budget",
      });
      return;
    }
    try {
      if (!refresh && (await deps.exists(key, deps.catalogVersion))) return;
    } catch {
      startCooldown(key, limits.unavailableCooldownMs);
      logger.warn({
        msg: "finyk_merchant_category.deferred",
        reason: "exists_failed",
      });
      return;
    }
    if (!(await deps.consumeHourlyCall(limits.maxCallsPerHour))) {
      startCooldown(key, limits.unavailableCooldownMs);
      logger.warn({
        msg: "finyk_merchant_category.deferred",
        reason: "hourly_cap",
      });
      return;
    }
    let answer: MerchantModelAnswer;
    try {
      answer = await deps.ask(key);
    } catch {
      answer = { ok: false, failure: "unavailable" };
    }
    if (!answer.ok) {
      startCooldown(
        key,
        answer.failure === "unavailable"
          ? limits.unavailableCooldownMs
          : limits.rejectedCooldownMs,
      );
      logger.warn({
        msg: "finyk_merchant_category.not_cached",
        reason: answer.failure,
      });
      return;
    }
    try {
      await (refresh ? deps.refresh : deps.store)({
        merchantKey: key,
        catalogVersion: deps.catalogVersion,
        categoryId: answer.categoryId,
        confidence: answer.confidence,
        modelResponse: answer.audit,
      });
    } catch {
      startCooldown(key, limits.unavailableCooldownMs);
      logger.warn({ msg: "finyk_merchant_category.store_failed" });
    }
  }

  function pump(): void {
    while (running < limits.concurrency) {
      const next = queue.shift();
      if (next === undefined) break;
      running += 1;
      void resolveOne(next.key, next.refresh).finally(() => {
        running -= 1;
        inFlight.delete(next.key);
        pump();
        notifyIdle();
      });
    }
  }

  return {
    schedule(key, options) {
      if (inFlight.has(key)) return "in_flight";
      if (inCooldown(key) || queue.length >= limits.maxQueue) return "deferred";
      if (deps.budgetBreached()) return "deferred";
      inFlight.add(key);
      queue.push({ key, refresh: options?.refresh === true });
      pump();
      return "scheduled";
    },
    idle() {
      if (running === 0 && queue.length === 0) return Promise.resolve();
      return new Promise<void>((resolve) => idleWaiters.push(resolve));
    },
    stats: () => ({ running, queued: queue.length }),
  };
}

const HOUR_MS = 3_600_000;

/** Глобальна годинна стеля викликів моделі (Redis, далі Postgres, далі памʼять). */
export async function consumeMerchantHourlyCall(
  limit: number,
): Promise<boolean> {
  const windowIndex = Math.floor(Date.now() / HOUR_MS);
  const rl = await getPerTargetRateLimit(
    "finyk-merchant-category:model-calls:hour",
    `global:${windowIndex}`,
    { limit, windowMs: HOUR_MS },
  );
  return rl.ok;
}

let singleton: MerchantCategoryResolver | null = null;

export function getMerchantCategoryResolver(): MerchantCategoryResolver {
  singleton ??= createMerchantCategoryResolver({
    ask: askModelForMerchantCategory,
    store: storeMerchantAiResolution,
    refresh: refreshMerchantAiResolution,
    exists: merchantCategoryExists,
    consumeHourlyCall: consumeMerchantHourlyCall,
    budgetBreached: isAnthropicBudgetHardExceeded,
    now: Date.now,
    catalogVersion: MERCHANT_MODEL_CATALOG_VERSION,
    limits: DEFAULT_MERCHANT_RESOLVER_LIMITS,
  });
  return singleton;
}
