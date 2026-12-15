/**
 * Sergeant Design System — View Transitions helper (R2-V-1 / R2-V-2)
 *
 * Хаб ↔ модуль крос-фейдиться нативним
 * [View Transitions API](https://developer.mozilla.org/docs/Web/API/View_Transitions_API),
 * а сам перехід запускає React Router: `navigate(to, { viewTransition })`.
 * Цей модуль лише вирішує, чи його вмикати.
 *
 * AI-DANGER: не обгортай `navigate()` у власний `document.startViewTransition`.
 * Data-роутер (`createBrowserRouter`) комітить навігацію асинхронно: спершу
 * резолвить `lazy()` маршруту, потім рендерить у `startTransition`, і
 * `flushSync` цього не прискорює. Браузер знімав «новий» кадр зі старим
 * модулем, анімував модуль у нього ж, а хаб підмінявся вже під накладкою
 * переходу: секунда тиші, «перезавантаження» того самого екрана, і тапи по
 * навбару модуля доїжджали до кнопок хаба (репорт власника 2026-12-15).
 * Роутер стартує перехід, коли маршрут готовий, і чекає коміту.
 *
 * Хореографія (крос-фейд, морф плитки в шапку) живе в CSS через
 * `::view-transition-*` і `view-transition-name`, див. `styles/animations.css`.
 */
import { prefersReducedMotion } from "./motion";

/** Whether the current environment can run a native view transition. */
export function supportsViewTransitions(): boolean {
  if (typeof document === "undefined") return false;
  return (
    typeof (document as Document & { startViewTransition?: unknown })
      .startViewTransition === "function"
  );
}

/**
 * Значення для `navigate(to, { viewTransition })`: `true`, коли API є і
 * користувач не просив менше руху. Без API роутер і сам пропускає перехід,
 * тут перевірка лише робить намір явним.
 */
export function routeViewTransition(): boolean {
  return supportsViewTransitions() && !prefersReducedMotion();
}
