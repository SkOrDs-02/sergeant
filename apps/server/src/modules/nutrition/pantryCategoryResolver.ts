/**
 * Асинхронний резолвер спільного кешу категорій комори (фаза Б спеки
 * `docs/work/specs/pantry-categorization-ai.md`, рівень 3 з §1).
 *
 * Рівень 3 НІКОЛИ не стоїть на шляху відповіді: `schedule()` лише ставить
 * назву в чергу й повертається одразу, а модель питається у фоні.
 *
 * Що тут гарантовано:
 *  - Гейт 3 (§ Верифікація): одна назва дає рівно один виклик моделі. Паралельні
 *    запити тієї самої назви зливаються в одну задачу (`inFlight`); результат
 *    пишеться з `ON CONFLICT DO NOTHING`, тож і другий процес не перепише.
 *  - §6, межа деградації: недоступність, ліміт, таймаут, відповідь поза
 *    переліком чи не JSON НЕ пишуть у кеш. Назва йде на охолодження, щоб клієнт,
 *    який перепитує щоразу, не довбав мертвий шлюз.
 *  - Фонова категоризація НЕ списує AI-дії користувача (рішення виконавця,
 *    «Стан виконання» спеки): користувач її не запускав і не бачить. Замість
 *    квоти діють три запобіжники проти витрат: денний стоп Anthropic-бюджету,
 *    годинна стеля викликів на процес і мала паралельність.
 *
 * AI-DANGER: назви товарів у логи не пишемо ніколи (Hard Rule #21, §7): лише
 * лічильники й причини.
 */
import { PANTRY_CATALOG_VERSION } from "@sergeant/shared/data/pantryCategories";
import { isAnthropicBudgetHardExceeded } from "../../obs/anthropicBudgetGuard.js";
import { logger } from "../../obs/logger.js";
import { storeAiResolution } from "./pantryCategoryCache.js";
import {
  askModelForCategory,
  type ModelAnswer,
} from "./pantryCategoryModel.js";

export interface ResolverLimits {
  /** Скільки викликів моделі паралельно. */
  concurrency: number;
  /** Скільки назв чекає в черзі; решта відкидається (клієнт перепитає). */
  maxQueue: number;
  /** Стеля викликів моделі за годину на процес. */
  maxCallsPerHour: number;
  /** Охолодження після збою доступності. */
  unavailableCooldownMs: number;
  /** Охолодження після відповіді, яку відкинули (модель при t=0 повториться). */
  rejectedCooldownMs: number;
  /** Скільки назв тримати в мапі охолодження. */
  maxCooldownEntries: number;
}

export const DEFAULT_RESOLVER_LIMITS: ResolverLimits = {
  concurrency: 3,
  maxQueue: 200,
  maxCallsPerHour: 600,
  unavailableCooldownMs: 5 * 60_000,
  rejectedCooldownMs: 60 * 60_000,
  maxCooldownEntries: 5_000,
};

export interface ResolverDeps {
  ask: (nameNorm: string) => Promise<ModelAnswer>;
  store: typeof storeAiResolution;
  budgetBreached: () => boolean;
  now: () => number;
  catalogVersion: number;
  limits: ResolverLimits;
}

export type ScheduleOutcome =
  /** Поставлено в роботу або вже в роботі: рішення з'явиться в кеші. */
  | "scheduled"
  /** Задача вже летить: нового виклику моделі не буде. */
  | "in_flight"
  /** Охолодження, стеля чи бюджет: зараз не питаємо. */
  | "deferred";

export interface PantryCategoryResolver {
  schedule: (nameNorm: string) => ScheduleOutcome;
  /** Чекає завершення всіх задач у роботі й черзі (тести, вимкнення). */
  idle: () => Promise<void>;
  /** Скільки задач у роботі і в черзі зараз. */
  stats: () => { running: number; queued: number };
}

export function createPantryCategoryResolver(
  deps: ResolverDeps,
): PantryCategoryResolver {
  const { limits } = deps;
  const inFlight = new Map<string, Promise<void>>();
  const queue: string[] = [];
  const cooldownUntil = new Map<string, number>();
  const callTimes: number[] = [];
  let running = 0;
  let idleWaiters: Array<() => void> = [];

  function inCooldown(nameNorm: string): boolean {
    const until = cooldownUntil.get(nameNorm);
    if (until === undefined) return false;
    if (until > deps.now()) return true;
    cooldownUntil.delete(nameNorm);
    return false;
  }

  function startCooldown(nameNorm: string, ms: number): void {
    if (cooldownUntil.size >= limits.maxCooldownEntries) {
      // Map тримає порядок вставки: викидаємо найстаріший запис.
      const oldest = cooldownUntil.keys().next().value;
      if (oldest !== undefined) cooldownUntil.delete(oldest);
    }
    cooldownUntil.set(nameNorm, deps.now() + ms);
  }

  function hourlyCapReached(): boolean {
    const cutoff = deps.now() - 3_600_000;
    while (callTimes.length > 0 && (callTimes[0] ?? 0) <= cutoff) {
      callTimes.shift();
    }
    return callTimes.length >= limits.maxCallsPerHour;
  }

  function notifyIdle(): void {
    if (running === 0 && queue.length === 0) {
      const waiters = idleWaiters;
      idleWaiters = [];
      for (const w of waiters) w();
    }
  }

  async function resolveOne(nameNorm: string): Promise<void> {
    // Стеля й бюджет перевіряються в момент виклику, не лише при постановці:
    // назва могла простояти в черзі.
    if (deps.budgetBreached() || hourlyCapReached()) {
      startCooldown(nameNorm, limits.unavailableCooldownMs);
      logger.warn({ msg: "pantry_category.deferred", reason: "budget_or_cap" });
      return;
    }
    callTimes.push(deps.now());
    let answer: ModelAnswer;
    try {
      answer = await deps.ask(nameNorm);
    } catch {
      answer = { ok: false, failure: "unavailable" };
    }
    if (!answer.ok) {
      startCooldown(
        nameNorm,
        answer.failure === "unavailable"
          ? limits.unavailableCooldownMs
          : limits.rejectedCooldownMs,
      );
      logger.warn({
        msg: "pantry_category.not_cached",
        reason: answer.failure,
      });
      return;
    }
    try {
      await deps.store({
        nameNorm,
        catalogVersion: deps.catalogVersion,
        categoryId: answer.categoryId,
        modelResponse: answer.audit,
      });
    } catch {
      // Запис не вдався: рішення не збережено, назва спробує пізніше.
      startCooldown(nameNorm, limits.unavailableCooldownMs);
      logger.warn({ msg: "pantry_category.store_failed" });
    }
  }

  function pump(): void {
    while (running < limits.concurrency) {
      const next = queue.shift();
      if (next === undefined) break;
      running += 1;
      const task = resolveOne(next).finally(() => {
        running -= 1;
        inFlight.delete(next);
        pump();
        notifyIdle();
      });
      inFlight.set(next, task);
    }
  }

  return {
    schedule(nameNorm) {
      if (inFlight.has(nameNorm) || queue.includes(nameNorm)) {
        return "in_flight";
      }
      if (inCooldown(nameNorm) || queue.length >= limits.maxQueue) {
        return "deferred";
      }
      if (deps.budgetBreached() || hourlyCapReached()) return "deferred";
      queue.push(nameNorm);
      // Посів `inFlight` до `pump`, щоб повторний `schedule` у тому ж тіку
      // бачив назву; `pump` замінить запис справжнім промісом.
      inFlight.set(nameNorm, Promise.resolve());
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

let singleton: PantryCategoryResolver | null = null;

/** Продовий резолвер: реальна модель, реальна БД, дефолтні ліміти. */
export function getPantryCategoryResolver(): PantryCategoryResolver {
  singleton ??= createPantryCategoryResolver({
    ask: askModelForCategory,
    store: storeAiResolution,
    budgetBreached: isAnthropicBudgetHardExceeded,
    now: Date.now,
    catalogVersion: PANTRY_CATALOG_VERSION,
    limits: DEFAULT_RESOLVER_LIMITS,
  });
  return singleton;
}
