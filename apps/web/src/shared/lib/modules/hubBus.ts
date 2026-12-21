/**
 * Typed in-process pub/sub for hub-level UI signals.
 *
 * Replaces `window.dispatchEvent(new CustomEvent("hub:openChat", …))` and
 * the matching `window.addEventListener("hub:openChat", …)` pair. Two
 * problems with the legacy `window` channel:
 *
 *  1. **Untyped detail.** Each emit-site hand-rolled its own payload
 *     shape — some sent a bare string, some sent `{ message, autoSend }`,
 *     and the listener had to runtime-narrow with `typeof detail === ...`.
 *     Drifts go unnoticed until they hit production.
 *  2. **Implicit global surface.** Anything on the page (extensions,
 *     embedded iframes, third-party scripts) can dispatch a `hub:openChat`
 *     and force the chat open. The typed bus is a module-scoped Map, not
 *     a `window` event, so only first-party code can publish.
 *
 * Mobile shell deep-links still go through `HUB_OPEN_MODULE_EVENT` on
 * `window` — that's a deliberate cross-realm bridge between the WebView
 * and the React app. This bus only replaces the in-app `hub:openChat`
 * signalling.

 * Канал `openSearch` знято 2026-09-15 (знахідка PR-M3): він був оголошений,
 * мав слухача в `useAppEffects`, і НУЛЬ продуктових емітерів — `emitHubBus`
 * для нього викликався лише з тестів. Коментар над слухачем при цьому
 * стверджував «used by hint toasts», тобто описував споживача, якого не
 * існувало. Глобальний пошук лишається на Cmd/Ctrl+K і тач-опенері в Хабі.
 *
 * The implementation is intentionally tiny (~30 LOC of hot path) and
 * dependency-free.
 */

import type { ChatPreset } from "@sergeant/shared";

export interface HubBusEvents {
  /**
   * Open the assistant chat panel.
   *
   * - `message`: prompt to seed the chat input. `null` ⇒ open with empty
   *   composer (e.g. user clicked the floating chat button).
   * - `autoSend`: if `true`, the assistant immediately sends the message
   *   without waiting for the user to confirm. Defaults to `false` for
   *   safety (user retains the chance to edit).
   */
  openChat: {
    message: string | null;
    autoSend?: boolean;
    /**
     * Сценарний режим розмови (`CHAT_PRESETS` у `@sergeant/shared`).
     * Клієнт передає лише ідентифікатор — інструкція живе на сервері, тож
     * `message` лишається короткою людською фразою, а не стіною правил.
     */
    preset?: ChatPreset;
  };
  /**
   * A module (Routine, Fizruk, Nutrition, Finyk) persisted new data to its
   * storage layer in the **same tab**. Hub consumers that aggregate
   * cross-module data subscribe to this event alongside the native
   * `window "storage"` event (which only fires for cross-tab writes) so
   * their read memos re-run without waiting for a full page reload.
   *
   * Payload is `void` — the signal carries no data; consumers re-read
   * from their own storage path on receipt. Emitted from each module's
   * canonical save function (one emit per module, not scattered across
   * call-sites) to keep the storm bounded.
   */
  storageUpdated: void;
  /**
   * Показати «Звіт тижня» на головній: розгорнути блок «Порада й тиждень»
   * і підвести людину до рядків «Тиждень у цифрах». Шлють тижнева картка про
   * темп витрат (замість переходу в огляд Фініка за місяць) і понеділкова
   * картка «Підсумок минулого тижня» (замість мертвої дії `"reports"`) —
   * рішення власника 2026-10-01. Слухач — `HubInsightsBlock`; коли блоку на
   * екрані немає (налаштування `showInsights`), подію не слухає ніхто, тож
   * емітер сам перевіряє це й іде запасним шляхом (`useNowItems` →
   * `withoutWeekReportTarget`).
   */
  openWeekReport: void;
  /**
   * Подія іншого модуля, що може сама відмітити звичку Рутини (Р-1 (в),
   * рішення founder-а 2026-11-18): завершене повноцінне тренування,
   * досягнута денна ціль води, витрата, записана вручну. Шле модуль-власник
   * події в ТІЙ САМІЙ вкладці, коли подія сталась на цьому пристрої (не на
   * sync-pull), з днем пристрою події (ADR-0078). Слухач —
   * `useRoutineAutoMark` у `RoutineBootCluster`; він відмічає лише за
   * сьогодні й лише звички, привʼязані до цього джерела.
   */
  routineAutoMark: {
    source: "fizruk_workout" | "nutrition_water_goal" | "finyk_expense";
    dayKey: string;
  };
  /**
   * Чек Фініка (фото або QR) щойно збережено: Їжа може запропонувати
   * «додати продукти в комору» (рішення 2026-12-04). Шле Фінік, слухає
   * `ReceiptPantryOfferHost` у `NutritionBootCluster`; Фінік про комору
   * нічого не знає, а Їжа сама перевіряє, чи модуль увімкнений і чи чек
   * уже застосовано.
   */
  receiptPantryOffer: {
    /** Відкрити результат або продовжити попередній вибір із чека. */
    review?: boolean;
    receipt: {
      id: number;
      store: string;
      purchasedAt: string;
      /** Серверна позначка «вже в коморі» (міграція 183). */
      pantryAppliedAt?: string | null | undefined;
      items: ReadonlyArray<{
        id: number;
        name: string;
        qty: number;
        priceKopiykas: number;
      }>;
    };
  };
}

type Handler<K extends keyof HubBusEvents> = (detail: HubBusEvents[K]) => void;

// Single map of event-name → Set<handler>. The handler types differ per
// key, but in storage we erase to `Handler<keyof HubBusEvents>`; the
// per-key `getSet`/`emitHubBus`/`onHubBus` boundaries restore the
// invariant that each set only contains handlers for its own key.
type AnyHandler = Handler<keyof HubBusEvents>;

const subscribers = new Map<keyof HubBusEvents, Set<AnyHandler>>();

function getSet<K extends keyof HubBusEvents>(event: K): Set<Handler<K>> {
  let set = subscribers.get(event);
  if (!set) {
    set = new Set();
    subscribers.set(event, set);
  }
  return set as Set<Handler<K>>;
}

/**
 * Publish a typed event to all current subscribers. Synchronous — the
 * call returns only after every handler has run. Errors thrown by one
 * subscriber don't prevent the rest from receiving the event; they are
 * re-thrown asynchronously via `setTimeout(0)` so a single buggy
 * listener can't break the publishing site.
 */
export function emitHubBus<K extends keyof HubBusEvents>(
  event: K,
  detail: HubBusEvents[K],
): void {
  const set = subscribers.get(event) as Set<Handler<K>> | undefined;
  if (!set || set.size === 0) return;
  set.forEach((handler) => {
    try {
      handler(detail);
    } catch (err) {
      setTimeout(() => {
        throw err;
      }, 0);
    }
  });
}

/**
 * Imperatively subscribe to a typed event. Returns an unsubscribe
 * function.
 */
export function onHubBus<K extends keyof HubBusEvents>(
  event: K,
  handler: Handler<K>,
): () => void {
  const set = getSet(event);
  set.add(handler);
  return () => {
    set.delete(handler);
  };
}

/** Test-only: drop every subscriber. Do not call from production code. */
export function __resetHubBusForTests(): void {
  subscribers.clear();
}
