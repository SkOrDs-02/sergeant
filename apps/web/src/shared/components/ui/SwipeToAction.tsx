import {
  memo,
  useRef,
  useState,
  useCallback,
  useEffect,
  type ReactNode,
  type KeyboardEvent,
  type TouchEvent,
} from "react";
import { cn } from "@shared/lib/ui/cn";
import { Icon } from "./Icon";
import { safeReadLS, safeWriteLS } from "@shared/lib/storage/storage";
import {
  HINT_AUTO_HIDE_MS,
  HINT_REVEAL_DELAY_MS,
} from "@shared/lib/ui/timeouts";

const SWIPE_THRESHOLD = 60;
const MAX_SWIPE = 100;
const SWIPE_HINT_STORAGE_KEY = "sergeant:swipe_hint_shown";

export interface SwipeToActionProps {
  children?: ReactNode | undefined;
  onSwipeLeft?: (() => void) | undefined;
  onSwipeRight?: (() => void) | undefined;
  leftLabel?: ReactNode | undefined;
  rightLabel?: ReactNode | undefined;
  leftColor?: string | undefined;
  rightColor?: string | undefined;
  disabled?: boolean | undefined;
  /** Show swipe hint for first-time users */
  showHint?: boolean | undefined;
  /** Custom hint text */
  hintText?: string | undefined;
  /**
   * Доступна назва кнопки дії (desktop, без свайпу) для `onSwipeLeft` /
   * `onSwipeRight`. За замовчуванням береться з `rightLabel` / `leftLabel`,
   * якщо це рядок; інакше кнопка не показується.
   */
  rightActionLabel?: string | undefined;
  /** Вимкни дубль, якщо рядок уже має власну кнопку дії. */
  showDesktopActions?: boolean | undefined;
  /** У вузькому рядку з сумою віддати всю ширину вмісту, дії показати під ним. */
  wrapDesktopActions?: boolean | undefined;
  leftActionLabel?: string | undefined;
}

/**
 * Дії без свайпу потрібні там, де свайпу немає: миша, клавіатура. Під
 * `pointer: coarse` (палець) кнопки сховані, а підказка про свайп показується
 * лише там. Без `matchMedia` (SSR, jsdom) вважаємо пристрій дотиковим.
 */
function isCoarsePointer(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function")
    return true;
  return window.matchMedia("(pointer: coarse)").matches;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)
  );
}

function SwipeToActionImpl({
  children,
  onSwipeLeft,
  onSwipeRight,
  leftLabel = <Icon name="check" size={18} aria-hidden />,
  rightLabel = <Icon name="trash" size={18} aria-hidden />,
  leftColor = "bg-success-strong",
  rightColor = "bg-danger-strong",
  disabled = false,
  showHint = false,
  hintText,
  showDesktopActions = true,
  wrapDesktopActions = false,
  rightActionLabel,
  leftActionLabel,
}: SwipeToActionProps) {
  const [offset, setOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [committed, setCommitted] = useState(false);
  const [hintVisible, setHintVisible] = useState(false);
  const startX = useRef<number | null>(null);
  const startY = useRef<number | null>(null);
  const isHorizontal = useRef<boolean | null>(null);
  // Synchronous guard against a second touchStart landing inside the 200ms
  // commit animation — setCommitted() is async, so we cannot read the state
  // back in onTouchStart to ignore the duplicate.
  const committingRef = useRef<boolean>(false);

  // Show hint for first-time users
  useEffect(() => {
    // На desktop (fine pointer) свайпу немає: підказка там збиває з пантелику.
    if (!showHint || disabled || !isCoarsePointer()) return undefined;
    const shown = safeReadLS(SWIPE_HINT_STORAGE_KEY);
    if (!shown) {
      // Show hint after a short delay
      const timer = setTimeout(() => {
        setHintVisible(true);
        setTimeout(() => setHintVisible(false), HINT_AUTO_HIDE_MS);
      }, HINT_REVEAL_DELAY_MS);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [showHint, disabled]);

  // Mark hint as shown after first successful swipe
  const markHintShown = useCallback(() => {
    safeWriteLS(SWIPE_HINT_STORAGE_KEY, "true");
    setHintVisible(false);
  }, []);

  const reset = useCallback(() => {
    setOffset(0);
    setIsDragging(false);
    isHorizontal.current = null;
    startX.current = null;
    startY.current = null;
  }, []);

  const onTouchStart = useCallback(
    (e: TouchEvent<HTMLDivElement>) => {
      if (disabled) return;
      // A previous swipe is still inside its 200ms commit animation. If we
      // accept a new touch now the commit timeout will fire twice (same
      // action, same row) — a real regression reported by users on fast
      // double-swipes of list items.
      if (committingRef.current) return;
      // Multi-touch (pinch-zoom, two-finger scroll) should never be
      // interpreted as a horizontal swipe — ignore entirely.
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      if (!touch) return;
      setCommitted(false);
      startX.current = touch.clientX;
      startY.current = touch.clientY;
      isHorizontal.current = null;
      setIsDragging(true);
    },
    [disabled],
  );

  const onTouchMove = useCallback(
    (e: TouchEvent<HTMLDivElement>) => {
      if (!isDragging || startX.current === null || startY.current === null)
        return;
      if (e.touches.length !== 1) {
        reset();
        return;
      }
      const touch = e.touches[0];
      if (!touch) {
        reset();
        return;
      }
      const dx = touch.clientX - startX.current;
      const dy = touch.clientY - startY.current;

      if (isHorizontal.current === null) {
        if (Math.abs(dx) < 5 && Math.abs(dy) < 5) return;
        isHorizontal.current = Math.abs(dx) > Math.abs(dy);
      }

      if (!isHorizontal.current) {
        setIsDragging(false);
        return;
      }

      // Горизонтальний жест визначає touch-action. React слухає touchmove пасивно.
      const clamped = Math.max(-MAX_SWIPE, Math.min(MAX_SWIPE, dx));
      if (clamped < 0 && !onSwipeLeft) return;
      if (clamped > 0 && !onSwipeRight) return;
      setOffset(clamped);
    },
    [isDragging, onSwipeLeft, onSwipeRight, reset],
  );

  const onTouchEnd = useCallback(() => {
    if (!isDragging) return;
    if (offset < -SWIPE_THRESHOLD && onSwipeLeft) {
      setCommitted(true);
      committingRef.current = true;
      markHintShown();
      setTimeout(() => {
        onSwipeLeft();
        reset();
        setCommitted(false);
        committingRef.current = false;
      }, 200);
    } else if (offset > SWIPE_THRESHOLD && onSwipeRight) {
      setCommitted(true);
      committingRef.current = true;
      markHintShown();
      setTimeout(() => {
        onSwipeRight();
        reset();
        setCommitted(false);
        committingRef.current = false;
      }, 200);
    } else {
      reset();
    }
    setIsDragging(false);
  }, [isDragging, offset, onSwipeLeft, onSwipeRight, reset, markHintShown]);

  const onTouchCancel = useCallback(() => {
    // System cancel (iOS bounce / app switcher / pinch) — abandon the drag
    // without firing the action. Without this handler the row would stay
    // translated until the next touch.
    if (committingRef.current) return;
    reset();
  }, [reset]);

  // Клавіатурний шлях: Delete на рядку виконує ліву (деструктивну) дію.
  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (disabled || e.key !== "Delete" || !onSwipeLeft) return;
      if (isEditableTarget(e.target) || e.defaultPrevented) return;
      e.preventDefault();
      onSwipeLeft();
    },
    [disabled, onSwipeLeft],
  );

  const rightName =
    rightActionLabel ?? (typeof rightLabel === "string" ? rightLabel : null);
  const leftName =
    leftActionLabel ?? (typeof leftLabel === "string" ? leftLabel : null);

  const showLeft = offset < 0 && onSwipeLeft;
  const showRight = offset > 0 && onSwipeRight;

  const defaultHintText = onSwipeLeft
    ? "Проведи вліво для дії"
    : onSwipeRight
      ? "Проведи вправо для дії"
      : "Проведи для дії";

  return (
    <>
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- слухач лише перехоплює Delete від сфокусованих нащадків; сам контейнер не інтерактивний */}
      <div
        className={cn(
          "group/swipe relative flex overflow-hidden rounded-panel",
          wrapDesktopActions && "flex-wrap",
          // Рамка фокуса малюється назовні рядка, у спокої її не зрізаємо.
          offset === 0 && "has-[:focus-visible]:overflow-visible",
        )}
        onKeyDown={onKeyDown}
      >
        {showLeft && (
          <div
            className={cn(
              "text-style-label absolute inset-y-0 right-0 flex items-center justify-center px-5 text-white",
              rightColor,
            )}
            style={{ width: Math.abs(offset) }}
            aria-hidden
          >
            <span
              className={cn(
                "transition-opacity",
                Math.abs(offset) > SWIPE_THRESHOLD
                  ? "opacity-100"
                  : "opacity-60",
              )}
            >
              {rightLabel}
            </span>
          </div>
        )}
        {showRight && (
          <div
            className={cn(
              "text-style-label absolute inset-y-0 left-0 flex items-center justify-center px-5 text-white",
              leftColor,
            )}
            style={{ width: Math.abs(offset) }}
            aria-hidden
          >
            <span
              className={cn(
                "transition-opacity",
                Math.abs(offset) > SWIPE_THRESHOLD
                  ? "opacity-100"
                  : "opacity-60",
              )}
            >
              {leftLabel}
            </span>
          </div>
        )}
        <div
          data-no-swipe
          className={cn(
            "min-w-0 flex-1",
            wrapDesktopActions && "basis-[12rem]",
          )}
          style={{
            transform: `translateX(${committed ? (offset < 0 ? -MAX_SWIPE * 2 : MAX_SWIPE * 2) : offset}px)`,
            transition:
              isDragging && !committed
                ? "none"
                : "transform var(--motion-duration-base) var(--motion-ease-standard)",
            willChange: "transform",
            touchAction:
              !disabled && (onSwipeLeft || onSwipeRight)
                ? "pan-y pinch-zoom"
                : undefined,
          }}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          onTouchCancel={onTouchCancel}
        >
          {children}
        </div>
        {/* Дії для миші й клавіатури (де свайпу немає): з'являються на
          наведення/фокус рядка, на дотикових пристроях сховані. */}
        {showDesktopActions && !disabled && (onSwipeLeft || onSwipeRight) && (
          <div
            className={cn(
              // Кнопкам своє місце. Навіть прозорий шар поверх числа ловив клік.
              "flex shrink-0 items-center gap-1 px-2 pointer-coarse:hidden",
              wrapDesktopActions && "ml-auto",
              "pointer-events-none opacity-0 transition-opacity",
              "group-hover/swipe:pointer-events-auto group-focus-within/swipe:pointer-events-auto",
              "group-hover/swipe:opacity-100 group-focus-within/swipe:opacity-100",
            )}
          >
            {onSwipeRight && leftName && (
              <button
                type="button"
                aria-label={leftName}
                title={leftName}
                onClick={onSwipeRight}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-panel text-text shadow-e1 hover:bg-line/10 focus-ring"
              >
                <Icon name="check" size="md" aria-hidden />
              </button>
            )}
            {onSwipeLeft && rightName && (
              <button
                type="button"
                aria-label={rightName}
                title={rightName}
                onClick={onSwipeLeft}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-panel text-text shadow-e1 hover:bg-line/10 focus-ring"
              >
                <Icon
                  name={/прихов/i.test(rightName) ? "eye-off" : "trash"}
                  size="md"
                  aria-hidden
                />
              </button>
            )}
          </div>
        )}
      </div>
      {/* First-time swipe hint: окремим рядком під рядком у потоці. Поверх
          нижнього краю рядка (`absolute bottom-0`) напівпрозора смуга
          лягала на категорію й суму, і обидва тексти читались одночасно. */}
      {/* Без `showHint` підказку, що вже зʼявилась, теж прибираємо. */}
      {showHint && hintVisible && (
        <div
          role="status"
          className={cn(
            "pointer-events-none flex items-center justify-center gap-1.5 py-1",
            "text-style-caption text-muted",
            "motion-safe:animate-fade-in",
          )}
        >
          <Icon
            name="arrow-left"
            size="xs"
            className="motion-safe:animate-pulse"
            aria-hidden
          />
          <span>{hintText || defaultHintText}</span>
        </div>
      )}
    </>
  );
}

export const SwipeToAction = memo(SwipeToActionImpl);
