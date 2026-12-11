/**
 * Last validated: 2026-12-11
 * Status: Active
 *
 * Рівень 3 категоризації комори: ФОНОВЕ дозапитування рішень сервера
 * (`docs/work/specs/pantry-categorization-ai.md` § Фаза Б, «Стан виконання»).
 * Живе в лінивому чанку: хук завантажує його динамічним `import()` вже після
 * першого рендера, тож ні рендер, ні eager-бандл про нього не знають.
 *
 * Правила:
 *  - питаємо лише назви, де `basisNeedsModel(basis)` і немає локального
 *    рішення; пачками до 30;
 *  - перше питання про назву йде БЕЗ `poll` (це зустріч для лічильника
 *    промоції), після чого назва потрапляє в персистентну множину «вже
 *    питав»; усі наступні питання про неї, у цій сесії й у наступних,
 *    йдуть з `poll: true` і лічильник не крутять;
 *  - `pending` перепитується з експоненційним backoff і стелею спроб за
 *    сесію; є ще персистентна стеля на назву за всі сесії;
 *  - назви довші за `PANTRY_CATEGORY_NAME_MAX_LEN` не шлемо взагалі, а 4xx
 *    (крім 429) вважаємо остаточним: пачка відкидається до кінця сесії;
 *  - 429 і мережеві збої мовчки: без тосту, без повтору в циклі, назви
 *    лишаються на детермінованій категорії й питаються пізніше;
 *  - офлайн і анонім нічого не шлють (ендпоінт вимагає сесію).
 */
import {
  FOOD_CATALOG_VERSION,
  basisNeedsModel,
  categorizeFoodWithBasis,
  ALL_FOOD_CATEGORIES,
} from "@sergeant/nutrition-domain";
import { PANTRY_CATEGORY_NAME_MAX_LEN } from "@sergeant/shared";
import type { NutritionCategoryResolveResponse as PantryCategoryResolveResponse } from "@sergeant/api-client";
import {
  bumpPolls,
  decisionKey,
  markAsked,
  readAsked,
  readDecisions,
  recordDecisions,
} from "./pantryCategoryDecisions";

export const REFINER_BATCH_SIZE = 30;
/** Скільки разів за сесію перепитуємо `pending` (поза першим питанням). */
export const REFINER_MAX_POLLS_PER_SESSION = 5;
/** Персистентна стеля опитувань однієї назви за всі сесії. */
export const REFINER_MAX_POLLS_LIFETIME = 12;
export const REFINER_BACKOFF_BASE_MS = 2_000;
export const REFINER_BACKOFF_MAX_MS = 60_000;
/** Після стількох поспіль збоїв мережі до наступного `enqueue` мовчимо. */
export const REFINER_MAX_FAILURES = 3;
const DEFAULT_RATE_LIMIT_MS = 60_000;
const MAX_RATE_LIMIT_WAIT_MS = 10 * 60_000;

const KNOWN_CATEGORY_IDS: ReadonlySet<string> = new Set(
  ALL_FOOD_CATEGORIES.map((c) => c.id),
);

export interface RefinerDeps {
  resolve: (body: {
    names: string[];
    poll?: boolean;
  }) => Promise<PantryCategoryResolveResponse>;
  isOnline: () => boolean;
  hasSession: () => boolean;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface PantryCategoryRefiner {
  /** Ставить назви в роботу (ідемпотентно); сама мережа йде не синхронно. */
  enqueue(names: readonly string[]): void;
  /** Скасовує таймери (розмонтування). */
  dispose(): void;
}

/** 4xx крім 429: повтор того самого тіла дасть ту саму відповідь. */
function isPermanentClientError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const status = (err as { status?: unknown }).status;
  return (
    typeof status === "number" &&
    status >= 400 &&
    status < 500 &&
    status !== 429
  );
}

function rateLimitWaitMs(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const e = err as { status?: unknown; retryAfterMs?: unknown };
  if (e.status !== 429) return null;
  const ms =
    typeof e.retryAfterMs === "number" && e.retryAfterMs > 0
      ? e.retryAfterMs
      : DEFAULT_RATE_LIMIT_MS;
  return Math.min(ms, MAX_RATE_LIMIT_WAIT_MS);
}

export function createPantryCategoryRefiner(
  deps: RefinerDeps,
): PantryCategoryRefiner {
  const now = deps.now ?? (() => Date.now());
  const setTimer =
    deps.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms) as unknown);
  const clearTimer =
    deps.clearTimer ??
    ((h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>));

  /** nameNorm → оригінальна назва для запиту, що ще не отримала рішення. */
  const fresh = new Map<string, string>();
  const polling = new Map<string, string>();
  /** Назви з остаточною відмовою сервера (4xx): до кінця сесії не шлемо. */
  const rejected = new Set<string>();
  /** Опитування `pending` у цій сесії. */
  const sessionPolls = new Map<string, number>();
  /**
   * Ключі першого питання, що зараз у запиті. До `markAsked` вони не в
   * `fresh` і не в журналі питань, тож без цього `enqueue` під час запиту
   * поставив би їх у чергу вдруге.
   */
  const inFlight = new Set<string>();
  let timer: unknown = null;
  let running = false;
  let failures = 0;
  let blockedUntil = 0;
  let disposed = false;
  let pollReadyAt = 0;
  let rerun = false;

  function schedule(ms: number): void {
    if (disposed || timer !== null) return;
    timer = setTimer(() => {
      timer = null;
      void run();
    }, ms);
  }

  function backoffMs(attempt: number): number {
    return Math.min(
      REFINER_BACKOFF_BASE_MS * 2 ** attempt,
      REFINER_BACKOFF_MAX_MS,
    );
  }

  function applyResponse(
    res: PantryCategoryResolveResponse,
    isPoll: boolean,
    batchKeys: readonly string[],
  ): void {
    if (disposed || !deps.hasSession()) return;
    if (res.catalogVersion !== FOOD_CATALOG_VERSION) return;
    // Сервер повертає записи в порядку запиту: зіставляємо з клієнтським
    // ключем за індексом, а не за серверним `nameNorm`.
    const sameOrder = res.entries.length === batchKeys.length;
    const keyOf = (i: number, name: string): string =>
      (sameOrder ? batchKeys[i] : undefined) ?? decisionKey(name);
    const decided: Array<{ nameNorm: string; categoryId: string }> = [];
    const pendingNorms: string[] = [];
    const doneNorms: string[] = [];
    res.entries.forEach((e, i) => {
      const key = keyOf(i, e.name);
      if (!key) return;
      if (e.status === "resolved") {
        if (KNOWN_CATEGORY_IDS.has(e.categoryId)) {
          decided.push({ nameNorm: key, categoryId: e.categoryId });
        }
        doneNorms.push(key);
      } else if (e.status === "pending") {
        pendingNorms.push(key);
        if (!polling.has(key)) polling.set(key, e.name);
      } else {
        // skipped: повторювати немає сенсу
        doneNorms.push(key);
      }
    });
    recordDecisions(decided);
    if (!isPoll) markAsked([...pendingNorms, ...doneNorms], now());
    if (isPoll) bumpPolls(pendingNorms);
    for (const n of doneNorms) polling.delete(n);
  }

  async function sendBatch(
    entries: Array<[string, string]>,
    isPoll: boolean,
  ): Promise<void> {
    const res = await deps.resolve({
      names: entries.map(([, name]) => name),
      ...(isPoll ? { poll: true } : {}),
    });
    applyResponse(
      res,
      isPoll,
      entries.map(([k]) => k),
    );
  }

  /** Перевіряється перед КОЖНИМ запитом: за час очікування відповіді могли
   * вийти з акаунта, втратити мережу або розмонтувати комору. */
  function canSend(): boolean {
    return !disposed && deps.isOnline() && deps.hasSession();
  }

  async function run(): Promise<void> {
    if (disposed) return;
    if (running) {
      // Пробудження під час роботи не губимо: після виходу запустимось знову.
      rerun = true;
      return;
    }
    if (!deps.isOnline() || !deps.hasSession()) return;
    const wait = blockedUntil - now();
    if (wait > 0) {
      schedule(wait);
      return;
    }
    running = true;
    try {
      // 1. Перше питання (без poll): назви, яких ми ще не питали.
      let sentFresh = false;
      while (fresh.size > 0) {
        // Невідіслане лишається у `fresh`: після повернення мережі чи сесії
        // `enqueue` або таймер запустять `run` знову.
        if (!canSend()) return;
        const batch = [...fresh.entries()].slice(0, REFINER_BATCH_SIZE);
        for (const [k] of batch) {
          fresh.delete(k);
          inFlight.add(k);
        }
        try {
          await sendBatch(batch, false);
          sentFresh = true;
          failures = 0;
        } catch (err) {
          if (isPermanentClientError(err)) {
            for (const [k] of batch) rejected.add(k);
            continue;
          }
          for (const [k, v] of batch) fresh.set(k, v);
          handleFailure(err);
          return;
        } finally {
          for (const [k] of batch) inFlight.delete(k);
        }
      }
      // 2. Опитування pending з backoff: перший опит не раніше за паузу
      // після першого питання (сервер ще питає модель у фоні).
      const askedNow = readAsked();
      const due = [...polling.entries()].filter(
        ([k]) =>
          !rejected.has(k) &&
          (sessionPolls.get(k) ?? 0) < REFINER_MAX_POLLS_PER_SESSION &&
          (askedNow[k]?.p ?? 0) < REFINER_MAX_POLLS_LIFETIME,
      );
      if (due.length === 0) {
        polling.clear();
        return;
      }
      const attempt = Math.max(...due.map(([k]) => sessionPolls.get(k) ?? 0));
      if (sentFresh) pollReadyAt = now() + backoffMs(attempt);
      const untilPoll = pollReadyAt - now();
      if (untilPoll > 0) {
        schedule(untilPoll);
        return;
      }
      for (let i = 0; i < due.length; i += REFINER_BATCH_SIZE) {
        if (!canSend()) return;
        const batch = due.slice(i, i + REFINER_BATCH_SIZE);
        for (const [k] of batch) {
          sessionPolls.set(k, (sessionPolls.get(k) ?? 0) + 1);
        }
        try {
          await sendBatch(batch, true);
          failures = 0;
        } catch (err) {
          if (isPermanentClientError(err)) {
            for (const [k] of batch) {
              rejected.add(k);
              polling.delete(k);
            }
            continue;
          }
          handleFailure(err);
          return;
        }
      }
      if (polling.size > 0) {
        pollReadyAt = now() + backoffMs(attempt + 1);
        schedule(backoffMs(attempt + 1));
      }
    } finally {
      running = false;
      if (rerun) {
        rerun = false;
        schedule(0);
      }
    }
  }

  function handleFailure(err: unknown): void {
    const limited = rateLimitWaitMs(err);
    if (limited !== null) {
      blockedUntil = now() + limited;
      schedule(limited);
      return;
    }
    failures += 1;
    if (failures >= REFINER_MAX_FAILURES) return;
    schedule(backoffMs(failures));
  }

  return {
    enqueue(names) {
      if (disposed) return;
      const decisions = readDecisions();
      const asked = readAsked();
      let added = false;
      for (const name of names) {
        if (typeof name !== "string") continue;
        const key = decisionKey(name);
        if (!key || !/\p{L}/u.test(key)) continue;
        if (name.trim().length > PANTRY_CATEGORY_NAME_MAX_LEN) continue;
        if (rejected.has(key) || inFlight.has(key)) continue;
        if (decisions[key]) continue;
        if (!basisNeedsModel(categorizeFoodWithBasis(name).basis)) continue;
        const prior = asked[key];
        if (!prior) {
          if (!fresh.has(key)) {
            fresh.set(key, name);
            added = true;
          }
        } else if (
          prior.p < REFINER_MAX_POLLS_LIFETIME &&
          !polling.has(key) &&
          !fresh.has(key) &&
          (sessionPolls.get(key) ?? 0) < REFINER_MAX_POLLS_PER_SESSION
        ) {
          // Питали в минулій сесії, рішення немає: тепер лише poll.
          polling.set(key, name);
          added = true;
        }
      }
      failures = 0;
      if (added || fresh.size > 0 || polling.size > 0) {
        // Пізніший таймер (backoff, 429) не блокує нову роботу: `run` сам
        // перевірить `blockedUntil` і `pollReadyAt` і відкладе, якщо рано.
        if (timer !== null) {
          clearTimer(timer);
          timer = null;
        }
        schedule(0);
      }
    },
    dispose() {
      disposed = true;
      if (timer !== null) clearTimer(timer);
      timer = null;
    },
  };
}
