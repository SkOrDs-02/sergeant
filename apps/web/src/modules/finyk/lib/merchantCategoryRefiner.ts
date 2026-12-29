/**
 * Last validated: 2026-12-14
 * Status: Active
 *
 * Фонове дозапитування рішень моделі про мерчантів (крок 5 каскаду, спека
 * `docs/work/specs/finyk-smart-categorization.md`, етап 2). Лінивий чанк:
 * хук вантажить його після першого рендера.
 *
 * Правила:
 *  - питаємо ключі без рішення і зі слабким рішенням, старшим за 14 днів
 *    (`isMerchantModelDecisionDue`), яких не питали останні `ASK_AGAIN_MS`;
 *    пачками до 30;
 *  - `pending` перепитується з експоненційним backoff і стелею за сесію;
 *  - 4xx (крім 429) остаточне до кінця сесії; 429 і мережа мовчки;
 *  - офлайн і анонім нічого не шлють.
 */
import {
  isIncomeMerchantModelKey,
  isMerchantModelDecisionDue,
  isMerchantModelIncomeCategoryId,
  MERCHANT_MODEL_CATALOG_VERSION,
} from "@sergeant/finyk-domain/lib/merchantModelCategory";
import { MERCHANT_CATEGORY_DESCRIPTION_MAX_LEN } from "@sergeant/shared";
import type {
  MerchantCategoryResolveBody,
  MerchantCategoryResolveResponse,
} from "@sergeant/shared";
import {
  ASK_AGAIN_MS,
  markMerchantsAsked,
  readAskedAt,
  readMerchantModelDecisions,
  recordMerchantModelDecisions,
} from "./merchantCategoryDecisions";

export const MERCHANT_REFINER_BATCH_SIZE = 30;
export const MERCHANT_REFINER_MAX_POLLS = 5;
export const MERCHANT_REFINER_BACKOFF_BASE_MS = 3_000;
export const MERCHANT_REFINER_BACKOFF_MAX_MS = 60_000;
const DEFAULT_RATE_LIMIT_MS = 60_000;
const MAX_RATE_LIMIT_WAIT_MS = 10 * 60_000;
const MAX_FAILURES = 3;

export interface MerchantAskItem {
  merchantKey: string;
  description: string;
  mcc: number | null;
  /** Надходження від компанії (ключ `in:…`); без поля це витрата. */
  kind?: "income";
}

export interface MerchantRefinerDeps {
  resolve: (
    body: MerchantCategoryResolveBody,
  ) => Promise<MerchantCategoryResolveResponse>;
  isOnline: () => boolean;
  hasSession: () => boolean;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface MerchantCategoryRefiner {
  enqueue(items: readonly MerchantAskItem[]): void;
  dispose(): void;
}

function statusOf(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const s = (err as { status?: unknown }).status;
  return typeof s === "number" ? s : null;
}

export function createMerchantCategoryRefiner(
  deps: MerchantRefinerDeps,
): MerchantCategoryRefiner {
  const now = deps.now ?? (() => Date.now());
  const setTimer =
    deps.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms) as unknown);
  const clearTimer =
    deps.clearTimer ??
    ((h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>));

  const fresh = new Map<string, MerchantAskItem>();
  const polling = new Map<string, MerchantAskItem>();
  const polls = new Map<string, number>();
  const rejected = new Set<string>();
  const inFlight = new Set<string>();
  let timer: unknown = null;
  let running = false;
  let rerun = false;
  let disposed = false;
  let networkPaused = false;
  let failures = 0;
  let blockedUntil = 0;
  let pollAttempt = 0;

  function schedule(ms: number): void {
    if (disposed || timer !== null) return;
    timer = setTimer(() => {
      timer = null;
      void run();
    }, ms);
  }

  function backoff(attempt: number): number {
    return Math.min(
      MERCHANT_REFINER_BACKOFF_BASE_MS * 2 ** attempt,
      MERCHANT_REFINER_BACKOFF_MAX_MS,
    );
  }

  function canSend(): boolean {
    if (disposed || !deps.hasSession()) {
      networkPaused = false;
      return false;
    }
    networkPaused = !deps.isOnline();
    return !networkPaused;
  }

  function apply(
    res: MerchantCategoryResolveResponse,
    batch: readonly MerchantAskItem[],
  ): void {
    if (disposed || !deps.hasSession()) return;
    if (res.catalogVersion !== MERCHANT_MODEL_CATALOG_VERSION) return;
    const decided: Array<{
      merchantKey: string;
      categoryId: string;
      confidence: number;
    }> = [];
    res.entries.forEach((e, i) => {
      // Записи в порядку запиту: ключ клієнта за індексом.
      const item = batch[i];
      const key = item?.merchantKey ?? e.merchantKey;
      if (!key) return;
      // Сервер до 2026-12-16 поле `kind` ігнорує і відповідає про витрату
      // під своїм ключем. Таку відповідь під ключем надходження не пишемо:
      // впевнена категорія витрат закріпилась би й не перепитувалась.
      if (isIncomeMerchantModelKey(key)) {
        if (e.merchantKey !== key) return;
        if (
          e.status === "resolved" &&
          e.categoryId !== "other" &&
          !isMerchantModelIncomeCategoryId(e.categoryId)
        )
          return;
      }
      if (e.status === "resolved") {
        decided.push({
          merchantKey: key,
          categoryId: e.categoryId,
          confidence: e.confidence,
        });
        polling.delete(key);
      } else if (e.status === "pending") {
        if (item && !polling.has(key)) polling.set(key, item);
      } else {
        polling.delete(key);
      }
    });
    recordMerchantModelDecisions(decided, now());
    markMerchantsAsked(
      batch.map((b) => b.merchantKey),
      now(),
    );
  }

  async function send(batch: MerchantAskItem[]): Promise<void> {
    const res = await deps.resolve({
      merchants: batch.map((b) => ({
        description: b.description,
        mcc: b.mcc,
        ...(b.kind ? { kind: b.kind } : {}),
      })),
    });
    apply(res, batch);
  }

  function onFailure(err: unknown): void {
    if (statusOf(err) === 429) {
      const ra = (err as { retryAfterMs?: unknown }).retryAfterMs;
      const wait = Math.min(
        typeof ra === "number" && ra > 0 ? ra : DEFAULT_RATE_LIMIT_MS,
        MAX_RATE_LIMIT_WAIT_MS,
      );
      blockedUntil = now() + wait;
      schedule(wait);
      return;
    }
    failures += 1;
    if (failures < MAX_FAILURES) schedule(backoff(failures));
  }

  function isPermanent(err: unknown): boolean {
    const s = statusOf(err);
    return s !== null && s >= 400 && s < 500 && s !== 429;
  }

  async function run(): Promise<void> {
    if (disposed) return;
    if (running) {
      rerun = true;
      return;
    }
    if (!canSend()) return;
    const wait = blockedUntil - now();
    if (wait > 0) {
      schedule(wait);
      return;
    }
    running = true;
    try {
      let sentFresh = false;
      while (fresh.size > 0) {
        if (!canSend()) return;
        const batch = [...fresh.values()].slice(0, MERCHANT_REFINER_BATCH_SIZE);
        for (const b of batch) {
          fresh.delete(b.merchantKey);
          inFlight.add(b.merchantKey);
        }
        try {
          await send(batch);
          sentFresh = true;
          failures = 0;
        } catch (err) {
          if (isPermanent(err)) {
            for (const b of batch) rejected.add(b.merchantKey);
            continue;
          }
          for (const b of batch) fresh.set(b.merchantKey, b);
          onFailure(err);
          return;
        } finally {
          for (const b of batch) inFlight.delete(b.merchantKey);
        }
      }
      const due = [...polling.values()].filter(
        (b) =>
          !rejected.has(b.merchantKey) &&
          (polls.get(b.merchantKey) ?? 0) < MERCHANT_REFINER_MAX_POLLS,
      );
      if (due.length === 0) {
        polling.clear();
        return;
      }
      if (sentFresh) {
        // Модель відповідає у фоні: перший опит після паузи.
        schedule(backoff(pollAttempt));
        return;
      }
      for (let i = 0; i < due.length; i += MERCHANT_REFINER_BATCH_SIZE) {
        if (!canSend()) return;
        const batch = due.slice(i, i + MERCHANT_REFINER_BATCH_SIZE);
        for (const b of batch) {
          polls.set(b.merchantKey, (polls.get(b.merchantKey) ?? 0) + 1);
        }
        try {
          await send(batch);
          failures = 0;
        } catch (err) {
          if (isPermanent(err)) {
            for (const b of batch) {
              rejected.add(b.merchantKey);
              polling.delete(b.merchantKey);
            }
            continue;
          }
          onFailure(err);
          return;
        }
      }
      if (polling.size > 0) {
        pollAttempt += 1;
        schedule(backoff(pollAttempt));
      }
    } finally {
      running = false;
      if (rerun) {
        rerun = false;
        schedule(0);
      }
    }
  }

  return {
    enqueue(items) {
      if (disposed) return;
      const decisions = readMerchantModelDecisions();
      const askedAt = readAskedAt();
      const t = now();
      let added = false;
      for (const item of items) {
        const key = item.merchantKey;
        if (!key || rejected.has(key) || inFlight.has(key)) continue;
        const decision = decisions[key];
        if (decision && !isMerchantModelDecisionDue(decision, t)) continue;
        if (fresh.has(key) || polling.has(key)) continue;
        const at = askedAt[key];
        if (at !== undefined && t - at < ASK_AGAIN_MS) continue;
        fresh.set(key, {
          merchantKey: key,
          description: item.description
            .trim()
            .slice(0, MERCHANT_CATEGORY_DESCRIPTION_MAX_LEN),
          mcc: item.mcc,
          ...(item.kind ? { kind: item.kind } : {}),
        });
        added = true;
      }
      if (!added) {
        // Хук передає ті самі ключі після повернення мережі. Їх уже має
        // черга, але таймер міг спливти офлайн, залишивши її без запуску.
        if (networkPaused && deps.isOnline() && deps.hasSession()) schedule(0);
        return;
      }
      failures = 0;
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
      schedule(0);
    },
    dispose() {
      disposed = true;
      if (timer !== null) clearTimer(timer);
      timer = null;
    },
  };
}
