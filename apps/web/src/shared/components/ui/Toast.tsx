import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type TouchEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  useToast,
  MAX_VISIBLE_TOASTS,
  type ToastItem,
  type ToastType,
} from "@shared/hooks/useToast";
import {
  BOTTOM_NAV_INSET_VAR,
  CONSENT_BANNER_INSET_VAR,
  FAB_INSET_VAR,
  QUICK_ACTIONS_INSET_VAR,
  SESSION_DOCK_INSET_VAR,
  SHEET_FOOTER_INSET_VAR,
  TOAST_INSET_VAR,
  useBottomInsetVar,
  WORKOUT_BANNER_INSET_VAR,
} from "@shared/hooks/useBottomInsetVar";
import { cn } from "@shared/lib/ui/cn";
import { Icon } from "./Icon";
import { useAnnounce } from "./ScreenReaderAnnouncer";
import { coreMessages as messages } from "@shared/i18n/uk.core";

// Мова H (redesign v3): один рядок факту на плаваючій поверхні. Без
// кольорової смужки ліворуч і без іконки; тип читається з тексту, помилку
// додатково тримає бордер `danger`.
const BASE = "bg-panelHi text-ink";

const BORDER: Record<ToastType, string> = {
  success: "border border-line/8",
  error: "border border-danger/35",
  warning: "border border-line/8",
  info: "border border-line/8",
};

// Semantic accent — light uses the AA `-strong` tier, dark the
// luminescent tier-400 shade (spec eталон: success #34d399, error
// #f87171 — Tailwind's own emerald-400/red-400, so no new token needed).
const ACCENT_TEXT: Record<ToastType, string> = {
  success: "text-success-strong dark:text-emerald-400",
  error: "text-danger-strong dark:text-red-400",
  warning: "text-warning-strong dark:text-amber-400",
  info: "text-info-strong dark:text-sky-400",
};

/**
 * Auto-dismiss progress bar. Tints with the same semantic accent as the
 * stripe/icon, at low opacity, so it reads as part of the same colour signal
 * rather than a fifth arbitrary tone.
 */
const COUNTDOWN_BAR_TINT: Record<ToastType, string> = {
  success: "bg-success-strong/45 dark:bg-emerald-400/45",
  error: "bg-danger-strong/45 dark:bg-red-400/45",
  warning: "bg-warning-strong/45 dark:bg-amber-400/45",
  info: "bg-info-strong/45 dark:bg-sky-400/45",
};

/**
 * Horizontal-swipe threshold for touch-dismiss. 64 px is large enough that
 * users won't trigger it on a vertical scroll-start (where the X-component
 * of the gesture is small), and small enough that a casual flick clears the
 * toast without forcing a full-width drag. Velocity threshold catches fast
 * flicks that don't travel the full 64 px before lift-off — but only when
 * the gesture covered at least half the distance threshold, so micro-jitter
 * (a 5-px movement in 10 ms produces a 0.5 px/ms velocity that would
 * otherwise look like a flick) cannot trigger a phantom dismiss.
 */
const SWIPE_DISMISS_DISTANCE_PX = 64;
const SWIPE_DISMISS_MIN_DISTANCE_FOR_VELOCITY_PX = 32;
const SWIPE_DISMISS_VELOCITY_PX_PER_MS = 0.4;

interface ToastRowProps {
  toast: ToastItem;
  dismiss: (id: number) => void;
  pause: (id: number) => void;
  resume: (id: number) => void;
}

function ToastRow({ toast, dismiss, pause, resume }: ToastRowProps) {
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  // `paused` is `true` whenever the auto-dismiss timer is currently halted
  // (hover, focus, or active touch-drag). Surfaced as state — rather than a
  // ref — because the CSS countdown animation reads it via
  // `[animation-play-state:paused]` and so needs a re-render when it flips.
  const [paused, setPaused] = useState(false);
  const touchStartXRef = useRef<number | null>(null);
  const touchStartTimeRef = useRef(0);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const { announce } = useAnnounce();

  const hasAction = !!toast.action?.onClick;
  // Error and action-bearing toasts use `assertive` politeness so the
  // screen-reader announces the available choice immediately. Timed undo
  // actions especially cannot wait for the polite queue to drain.
  const assertive = toast.type === "error" || hasAction;

  // Polite-тост не є live-регіоном сам: регіон, що монтується одразу з
  // текстом, частина скрінрідерів (VoiceOver iOS, NVDA+Firefox) пропускає.
  // Озвучує постійний регіон ScreenReaderAnnouncer; repeat перезапускає
  // оголошення, коли той самий тост повторився.
  useEffect(() => {
    if (assertive) return;
    const text = rowRef.current?.textContent;
    if (text) announce(text);
  }, [assertive, announce, toast.id, toast.repeat]);

  const isLeaving = !!toast.leaving;

  const [prevIsLeaving, setPrevIsLeaving] = useState(isLeaving);
  if (isLeaving && !prevIsLeaving) {
    setPrevIsLeaving(true);
    setDragX(0);
    setDragging(false);
  } else if (!isLeaving && prevIsLeaving) {
    setPrevIsLeaving(false);
  }

  const onMouseEnter = useCallback(() => {
    setPaused(true);
    pause(toast.id);
  }, [pause, toast.id]);

  const onMouseLeave = useCallback(() => {
    setPaused(false);
    resume(toast.id);
  }, [resume, toast.id]);

  const onFocus = useCallback(() => {
    setPaused(true);
    pause(toast.id);
  }, [pause, toast.id]);

  const onBlur = useCallback(
    (event: FocusEvent<HTMLDivElement>) => {
      const next = event.relatedTarget as Node | null;
      if (event.currentTarget.contains(next)) return;
      setPaused(false);
      resume(toast.id);
    },
    [resume, toast.id],
  );

  const onTouchStart = useCallback(
    (event: TouchEvent<HTMLDivElement>) => {
      if (event.touches.length !== 1) return;
      const touch = event.touches[0];
      if (!touch) return;
      touchStartXRef.current = touch.clientX;
      touchStartTimeRef.current = Date.now();
      setDragging(true);
      setPaused(true);
      pause(toast.id);
    },
    [pause, toast.id],
  );

  const onTouchMove = useCallback((event: TouchEvent<HTMLDivElement>) => {
    if (touchStartXRef.current == null) return;
    const touch = event.touches[0];
    if (!touch) return;
    setDragX(touch.clientX - touchStartXRef.current);
  }, []);

  const onTouchEnd = useCallback(() => {
    if (touchStartXRef.current == null) return;
    const dx = dragX;
    const dt = Math.max(1, Date.now() - touchStartTimeRef.current);
    const velocity = Math.abs(dx) / dt;
    touchStartXRef.current = null;
    setDragging(false);
    // Аркуш із дією коштує дорожче за звичайний: змахнувши його, людина
    // мовчки спалює вікно undo — а свайп у неї в голові означає «прибери
    // це з очей», а не «підтверджую видалення». Тому для action-тостів
    // приймаємо лише повний, свідомий свайп: flick-скорочення (32 px на
    // швидкості) вимкнене, а поріг подвоєний. Випадковий рух пальцем під
    // час скролу більше не забирає можливість повернути запис.
    const requiredDistance = hasAction
      ? SWIPE_DISMISS_DISTANCE_PX * 2
      : SWIPE_DISMISS_DISTANCE_PX;
    const flick =
      !hasAction &&
      Math.abs(dx) >= SWIPE_DISMISS_MIN_DISTANCE_FOR_VELOCITY_PX &&
      velocity >= SWIPE_DISMISS_VELOCITY_PX_PER_MS;
    if (Math.abs(dx) >= requiredDistance || flick) {
      // Treat horizontal swipe-dismiss as a deliberate "I've read this"
      // gesture. For undo-toasts this is equivalent to letting the 5 s
      // timer expire — the snapshot is dropped and `onUndo` never runs.
      dismiss(toast.id);
      return;
    }
    setDragX(0);
    setPaused(false);
    resume(toast.id);
  }, [dismiss, dragX, hasAction, resume, toast.id]);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== "Escape") return;
      // Only swallow Esc when the focus is inside this toast — leaves the
      // global `Esc` handler (modals, dialogs) untouched for other UIs.
      event.stopPropagation();
      dismiss(toast.id);
    },
    [dismiss, toast.id],
  );

  // Inline styles: drag translate (no transition while dragging so it
  // tracks the finger 1:1) and countdown animation duration.
  const style: CSSProperties = {};
  if (dragX !== 0 || dragging) {
    style.transform = `translateX(${dragX}px)`;
    style.transition = "none";
    // Fade out as the swipe approaches the dismiss threshold so the user
    // gets a clear visual confirmation that release will dismiss.
    const progress = Math.min(
      1,
      Math.abs(dragX) /
        (hasAction ? SWIPE_DISMISS_DISTANCE_PX * 2 : SWIPE_DISMISS_DISTANCE_PX),
    );
    style.opacity = 1 - progress * 0.5;
  }

  return (
    <div
      className={cn(
        // Elevation e5 — toast tier. Toasts are the top-most
        // ephemeral surface; the tray sits on `z-toast` (300), above
        // modals/sheets (200) even when both stacks are visible.
        "text-style-label pointer-events-auto w-full px-4 py-3 rounded-lg shadow-e5 relative overflow-hidden",
        "flex items-center gap-2.5 outline-none",
        toast.action && "flex-wrap",
        "focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-offset-2 focus-visible:ring-offset-bg",
        "touch-pan-y", // allow vertical scroll, capture horizontal swipe
        isLeaving
          ? "motion-safe:animate-toast-exit"
          : "motion-safe:animate-toast-enter",
        BASE,
        BORDER[toast.type],
      )}
      ref={rowRef}
      role={assertive ? "alert" : "group"}
      aria-live={assertive ? "assertive" : undefined}
      aria-atomic={assertive ? "true" : undefined}
      tabIndex={0}
      style={style}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onFocus={onFocus}
      onBlur={onBlur}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchEnd}
      onKeyDown={onKeyDown}
      data-toast-id={toast.id}
      data-toast-type={toast.type}
    >
      <span className="min-w-0 flex-auto leading-snug [overflow-wrap:anywhere]">
        {toast.msg}
        {toast.repeat > 1 && (
          // Та сама подія повторилась, поки тост ще на екрані. Показуємо
          // лічильник замість другого аркуша — інакше серія однакових дій
          // (три свайпи, чотири помилки з `Promise.allSettled`) будувала
          // вежу з ідентичних тостів.
          <span
            className={cn(
              "ml-1.5 inline-block align-middle rounded-md px-1.5 py-px",
              "text-style-caption font-semibold bg-line/15",
              ACCENT_TEXT[toast.type],
            )}
            data-toast-repeat={toast.repeat}
          >
            ×{toast.repeat}
          </span>
        )}
      </span>
      <div className="ml-auto flex max-w-full shrink-0 items-center gap-2.5">
        {toast.action?.onClick && (
          <button
            type="button"
            onClick={() => {
              try {
                toast.action?.onClick();
              } finally {
                dismiss(toast.id);
              }
            }}
            className={cn(
              "min-w-0 min-h-11 whitespace-normal [overflow-wrap:anywhere] px-2.5 py-1 rounded-lg bg-line/10 hover:bg-line/20 transition-colors font-semibold",
              ACCENT_TEXT[toast.type],
              "outline-none focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-offset-1 focus-visible:ring-offset-transparent",
            )}
          >
            {toast.action.label || "Дія"}
          </button>
        )}
        {toast.action?.dismissLabel ? (
          <button
            type="button"
            onClick={() => dismiss(toast.id)}
            className={cn(
              "min-w-0 min-h-11 whitespace-normal [overflow-wrap:anywhere] px-2.5 py-1 rounded-lg text-muted hover:text-text hover:bg-line/10 transition-colors font-semibold",
              "outline-none focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-offset-1 focus-visible:ring-offset-transparent",
            )}
          >
            {toast.action.dismissLabel}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => dismiss(toast.id)}
            className={cn(
              "shrink-0 opacity-70 hover:opacity-100 transition-opacity touch-target",
              "outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-offset-1 focus-visible:ring-offset-transparent rounded-md",
            )}
            aria-label={messages.actions.close}
          >
            <Icon name="close" size="sm" strokeWidth={2.5} aria-hidden />
          </button>
        )}
      </div>
      {!isLeaving && toast.duration !== null && (
        <span
          // A repeated actionless toast resets its provider timer. Remount the
          // compositor animation at the same time so the visual countdown and
          // the real deadline cannot drift apart.
          key={`${toast.id}-${toast.repeat}`}
          aria-hidden
          className={cn(
            "absolute left-0 bottom-0 h-0.5 w-full origin-left",
            COUNTDOWN_BAR_TINT[toast.type],
            // This animation is a custom class from animations.css, not a
            // Tailwind utility. A `motion-safe:` prefix therefore has no CSS
            // rule and leaves the line full-width and static. Apply the real
            // class directly; the reduced-motion transform below still hides
            // it for users who requested less motion.
            "animate-toast-countdown motion-reduce:scale-x-0",
            paused ? "motion-safe:[animation-play-state:paused]" : "",
          )}
          data-toast-countdown
          data-toast-paused={paused ? "true" : "false"}
          style={{ animationDuration: `${toast.duration}ms` }}
        />
      )}
    </div>
  );
}

/**
 * Bottom-anchored toast tray. Positioned above the bottom-nav, optional
 * `ActiveWorkoutBanner`, and iOS safe-area inset; never overlaps with
 * those layers even when several toasts stack up on a 375 px viewport.
 * While a `Sheet` with a `footer` is open the tray lifts above that footer
 * (`--sgt-sheet-footer-inset`, published by the sheet itself) instead of
 * sitting on its CTA — see the AI-CONTEXT inside the component.
 *
 * Тримає щонайбільше `MAX_VISIBLE_TOASTS` аркушів; решта чекає у черзі
 * провайдера й піднімається, щойно звільниться слот. Порожній трей
 * лишається змонтованим навмисно (як і постійний регіон анонсера).
 *
 * Per-toast politeness — error and undo-bearing toasts get
 * `role="alert" aria-live="assertive"` (the 5 s undo-window can't wait
 * for the polite queue to drain); info/success/warning are announced
 * politely through the persistent `ScreenReaderAnnouncerProvider` region.
 *
 * Swipe-to-dismiss is touch-only — on desktop the close button is the
 * canonical dismiss affordance (Esc also works when the toast has
 * focus). For undo-toasts the swipe-dismiss intentionally drops the
 * snapshot (no `onUndo` call), matching the timer-expiry semantics.
 *
 * Auto-dismiss is paused while the user is hovering with the mouse,
 * keyboard-focused on the row, or actively dragging — resumes on leave.
 * Implements the WAI-ARIA Authoring Practices recommendation for
 * time-limited messages.
 */
export function ToastContainer() {
  const { toasts, dismiss, pause, resume } = useToast();
  // AI-CONTEXT: трей завжди внизу, але над футером відкритого аркуша.
  // Внизу він стояв рівно там, де футер bottom-sheet-а з його CTA, а
  // наведення ставить авто-закриття на паузу — тож на десктопі тост під
  // курсором, що завмер після кліку по «Почати», не зникав ніколи, і
  // «Пропустити» в аркуші готовності лишалось недосяжним (E2E
  // fizruk-active-workout, PR #64). #73 лікував це переносом трею вгору
  // на час будь-якого модального діалогу; власник 2026-09-16 обрав інше:
  // трей лишається внизу (звичне місце, «Повернути» під великим пальцем)
  // і піднімається на висоту футера, яку `Sheet` публікує у
  // `--sgt-sheet-footer-inset` тим самим `useBottomInsetVar`, що й
  // навігація. Аркуш без футера змінну не ставить — CTA має жити у
  // слоті `footer`, це і є контракт аркуша.
  //
  // Так само над кутовою кнопкою дії (`CornerAction`, рішення власника
  // 2026-11-18): тост на кілька секунд накривав «Додати» на Операціях
  // Фініка й у Харчуванні. Кнопка публікує свою виміряну смугу
  // (нав + відступ + власна висота) у `--sgt-fab-inset`, поки видима.
  //
  // І над банером згоди на аналітику (`--sgt-consent-banner-inset`): на
  // першому запуску з телефона тост «Застосунок готовий до роботи офлайн»
  // лягав рівно на «Дозволити / Ні, дякую» і кілька секунд забирав тапи
  // (browser-QA 2026-12-08).

  // Показуємо лише видиме вікно — решта чекає у черзі в провайдері й
  // навіть не має запущеного таймера (див. `MAX_VISIBLE_TOASTS`).
  // `leaving`-аркуш тримає свій слот до кінця exit-анімації: коли слот
  // звільнявся одразу, наступний із черги вʼїжджав поруч, і трей на
  // 200 мс ставав чотирирядковим, а потім знову трирядковим — четвертий
  // тост блимав.
  const visible = toasts.slice(0, MAX_VISIBLE_TOASTS);
  const trayRef = useRef<HTMLDivElement | null>(null);
  useBottomInsetVar(trayRef, TOAST_INSET_VAR, visible.length > 0);

  const tray = (
    <div
      ref={trayRef}
      // Bottom-anchored above the bottom-nav, the optional
      // `ActiveWorkoutBanner`, the footer of an open `Sheet`, the corner
      // action button and the iOS home-indicator safe-area.
      //
      // AI-DANGER: усі `--sgt-*` змінні ставляться на `<html>` хуком
      // `useBottomInsetVar` і НЕ мають локальних аналогів у цій гілці
      // дерева. Попередня версія читала `--bottom-nav-height`, яку
      // виставляє утиліта `bottom-nav-height-var` на корені модуля —
      // тобто всередині `children` у `Providers`, тоді як цей трей —
      // їхня СЕСТРА. CSS-змінні успадковуються лише вниз, тож там завжди
      // спрацьовував fallback `0px`, і тости лягали просто поверх нижньої
      // навігації. Не повертай `var(--bottom-nav-height)` сюди.
      //
      // Усі inset-и міряються від низу вʼюпорта і вже включають safe-area
      // (вона всередині `padding-bottom` навігації), а смуга кутової кнопки
      // ще й сам нав, бо кнопка стоїть на ньому. Тому `max()`, а не сума:
      // додавати нав чи `env(safe-area-inset-bottom)` зверху означало б
      // порахувати їх двічі; над відкритим аркушем із футером виграє
      // вищий із двох, а не їх сума. Fallback-гілка `max()` тримає
      // safe-area для екранів без навігації (auth, onboarding).
      //
      // The tray is portalled to <body> below, so this tier is global rather
      // than trapped inside an app-shell stacking context. `z-toast` (300)
      // is the canonical top ephemeral tier — Sheet/Modal live on 200.
      className={cn(
        "fixed left-1/2 -translate-x-1/2 z-toast",
        "flex flex-col items-center gap-2 pointer-events-none",
        "w-[min(92vw,24rem)]",
      )}
      style={{
        bottom: `calc(max(env(safe-area-inset-bottom, 0px), var(${BOTTOM_NAV_INSET_VAR}, 0px), var(${WORKOUT_BANNER_INSET_VAR}, 0px), var(${SHEET_FOOTER_INSET_VAR}, 0px), var(${SESSION_DOCK_INSET_VAR}, 0px), var(${FAB_INSET_VAR}, 0px), var(${QUICK_ACTIONS_INSET_VAR}, 0px), var(${CONSENT_BANNER_INSET_VAR}, 0px)) + 0.75rem)`,
      }}
      data-testid="toast-tray"
      data-anchor="bottom"
      // Modal focus-management makes the rest of the page inert. A toast is
      // a live, top-most status surface and may contain an Undo action, so it
      // must remain hit-testable while a dialog is open.
      data-dialog-inert-exempt
    >
      {visible.map((t) => (
        <ToastRow
          key={t.id}
          toast={t}
          dismiss={dismiss}
          pause={pause}
          resume={resume}
        />
      ))}
    </div>
  );

  // Sheets and modals are portalled to <body>. Keeping the global toast tray
  // there too makes its z-index comparable and, together with the explicit
  // inert exemption above, prevents visible actions from becoming inert.
  return typeof document === "undefined"
    ? tray
    : createPortal(tray, document.body);
}
