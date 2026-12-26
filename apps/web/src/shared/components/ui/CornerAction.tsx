import { createPortal } from "react-dom";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useVisualKeyboardInset } from "@sergeant/shared";
import { cn } from "../../lib/ui/cn";
import { hapticTap } from "../../lib/adapters/haptic";
import {
  FAB_INSET_VAR,
  FAB_WIDTH_VAR,
  useBottomInsetVar,
} from "@shared/hooks/useBottomInsetVar";
import { messages } from "@shared/i18n/uk";
import { Icon } from "./Icon";
import { NavAddButton, useHasNavAction } from "./NavAction";
import { Sheet } from "./Sheet";

/**
 * Головна дія модуля (мова H, redesign v3, поправка власника 2026-10-10):
 * чорна кнопка в правому куті над tab bar, 16 px від краю колонки і 14 px
 * від навігації. Замінила смугу `AddActionBar` на всю ширину.
 *
 * Тінь дозволена, бо кнопка плаває над контентом, як аркуш. Смугу, яку
 * займає, публікує в `--sgt-fab-inset`, тож `page-tabbar-pad` дає
 * контенту запас і останній рядок не ховається під кнопкою, а трей тостів
 * стає над кнопкою, а не на неї (рішення власника 2026-11-18). Ширину
 * публікує в `--sgt-fab-width`: утиліта `fab-clear-row` дає останнім двом
 * рядкам списку в кінці сторінки правий відступ на неї. Під відкритою
 * клавіатурою кнопка зникає, як і нав.
 */
export interface CornerActionProps {
  /** Окрема смуга поза прокруткою SwipePages. */
  docked?: boolean;
  /** Місце для компактної дії, коли під плаваючою кнопкою є дані. */
  compactSlot?: HTMLElement | null;
  label: string;
  onClick: () => void;
  /** Іконка «+» перед підписом: лише для «Додати». */
  plus?: boolean;
  /**
   * Лише іконка «+» 56 px, підпис іде в accessible name. Для екранів, де
   * та сама дія вже стоїть у порожньому стані: повна кнопка перекривала
   * картки під собою (Їжа, Огляд, слоп-аудит 2026-12).
   */
  iconOnly?: boolean;
  className?: string;
}

/** Скільки пікселів прокрутки вважати рухом, а не тремтінням пальця. */
const SCROLL_JITTER_PX = 8;
/** Біля верху й низу сторінки кнопка завжди на місці. */
const SCROLL_EDGE_PX = 48;

/**
 * Кнопка ховається, поки сторінку гортають донизу, і повертається, щойно
 * гортають угору або доходять до кінця. Запас `page-tabbar-pad` рятує лише
 * останній рядок; посеред прокрутки кнопка лягала на суми, чипи води й
 * рядки журналу (слоп-аудит 2026-12, F19, F35, F55, F76). Слухаємо
 * `scroll` у фазі захоплення, бо прокручується не завжди вікно, а й
 * контейнер сторінки.
 */
function useHideOnScrollDown(enabled: boolean): boolean {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const last = new WeakMap<EventTarget, number>();
    const onScroll = (e: Event) => {
      const t = e.target;
      const el =
        t instanceof Element
          ? t
          : (document.scrollingElement ?? document.documentElement);
      if (!el || !t) return;
      // Вкладений список, `textarea` чи карусель гортаються самі по собі,
      // сторінка при цьому стоїть: рахуємо лише контейнери на пів екрана й
      // вище (ревю PR #1912).
      if (el.clientHeight < window.innerHeight / 2) return;
      const y = el.scrollTop;
      const nearEdge =
        y < SCROLL_EDGE_PX ||
        y + el.clientHeight >= el.scrollHeight - SCROLL_EDGE_PX;
      if (nearEdge) {
        last.set(t, y);
        setHidden(false);
        return;
      }
      // Базу зсуваємо лише на прийнятому русі: інакше повільна прокрутка
      // дрібними кроками ніколи не набрала б порогу (ревю PR #1912).
      const prev = last.get(t) ?? 0;
      const dy = y - prev;
      if (Math.abs(dy) < SCROLL_JITTER_PX) return;
      last.set(t, y);
      setHidden(dy > 0);
    };
    document.addEventListener("scroll", onScroll, {
      capture: true,
      passive: true,
    });
    return () =>
      document.removeEventListener("scroll", onScroll, { capture: true });
  }, [enabled]);
  return hidden;
}

/** Бічне поле колонки кнопки: збігається з `px-4` контейнера нижче. */
const FAB_EDGE_GAP_PX = 16;
/** Зазор між правою межею тексту рядка й кнопкою (довільний, оптичний). */
const FAB_ROW_GAP_PX = 12;

export function CornerAction({
  docked = false,
  compactSlot = null,
  label,
  onClick,
  plus = false,
  iconOnly = false,
  className,
}: CornerActionProps) {
  const ref = useRef<HTMLDivElement>(null);
  const kbOpen = useVisualKeyboardInset(true) > 0;
  const buttonRef = useRef<HTMLButtonElement>(null);
  // У шапці кнопка нічого не перекриває, тож ховати її нема від чого: на довгій
  // сторінці дія зникала аж до кінця списку (фідбек власника 2026-12-22).
  const floating = !docked && !compactSlot;
  const scrolledAway = useHideOnScrollDown(floating);
  const [focused, setFocused] = useState(false);
  const hidden = floating && scrolledAway && !focused;
  useBottomInsetVar(ref, FAB_INSET_VAR, !kbOpen);
  useBottomInsetVar(ref, "--sgt-add-inset", docked && !kbOpen);
  // Ширину міряємо, а не рахуємо: підпис змінний («Додати», «Запланувати»).
  // Під клавіатурою кнопки нема, тож і змінну знімаємо.
  useLayoutEffect(() => {
    const el = buttonRef.current;
    if (kbOpen || docked || !el) return;
    const root = document.documentElement;
    const publish = () => {
      const w =
        Math.ceil(el.getBoundingClientRect().width) +
        FAB_EDGE_GAP_PX +
        FAB_ROW_GAP_PX;
      root.style.setProperty(FAB_WIDTH_VAR, `${w}px`);
    };
    publish();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(publish);
    observer?.observe(el);
    return () => {
      observer?.disconnect();
      root.style.removeProperty(FAB_WIDTH_VAR);
    };
  }, [kbOpen, docked, label, plus, iconOnly, compactSlot]);
  useLayoutEffect(() => {
    if (focused) buttonRef.current?.focus({ preventScroll: true });
  }, [compactSlot, focused]);
  if (kbOpen) return null;

  const button = (
    <button
      ref={buttonRef}
      type="button"
      aria-label={iconOnly || compactSlot ? label : undefined}
      // Лише фокус із клавіатури тримає кнопку видимою: після тапу чи кліку
      // вона лишається у фокусі, і FAB більше не ховався б (ревю PR #1912).
      onFocus={(e) => setFocused(e.currentTarget.matches(":focus-visible"))}
      onBlur={() => setFocused(false)}
      className={cn(
        "inline-flex items-center rounded-lg bg-text text-style-body font-semibold text-bg shadow-[0_2px_8px_rgba(0,0,0,0.18)] hover:bg-text/90 active:bg-text/80 focus-ring",
        // Ховаємо саму кнопку, а не обгортку: обгортку міряє
        // `useBottomInsetVar`, і трансформ зсунув би запас для тостів.
        "motion-safe:transition-[transform,opacity,background-color] duration-base",
        hidden
          ? "pointer-events-none translate-y-4 opacity-0"
          : "pointer-events-auto",
        compactSlot
          ? "size-11 justify-center"
          : iconOnly
            ? "h-14 w-14 justify-center"
            : "h-11 gap-1.5 px-4",
      )}
      onClick={() => {
        hapticTap();
        onClick();
      }}
    >
      {(plus || iconOnly) && <Icon name="plus" size="lg" aria-hidden />}
      {!iconOnly && !compactSlot && label}
    </button>
  );
  return (
    <div
      ref={ref}
      data-testid="corner-action"
      className={cn(
        "pointer-events-none fixed inset-x-0 z-40 mx-auto flex max-w-lg justify-end px-4 pb-3.5",
        "bottom-[max(var(--sgt-bottom-nav-inset,0px),var(--sgt-consent-banner-inset,0px))]",
        // Висота плаваючої кнопки з тач-мінімумом не має змінюватись
        // при переході в шапку, інакше кінець списку стрибає.
        compactSlot && "before:h-11 before:min-h-[44px] before:content-['']",
        docked && "border-t border-line bg-bg py-1.5",
        className,
      )}
    >
      {compactSlot ? createPortal(button, compactSlot) : button}
    </div>
  );
}

export interface AddSource {
  id: string;
  gated?: boolean;
  label: string;
  hint: string;
  onSelect: () => void;
}

/**
 * «+ Додати» в куті і аркуш «Додати» зі списком джерел. Рядки текстові,
 * без іконок: назва 16 / 600 і підпис 14 другим сірим. Аркуш
 * закривається до виклику джерела, щоб наступний аркуш відкривався вже
 * без нього.
 *
 * `lead` — необовʼязковий блок над джерелами (Їжа: «Як учора» і
 * «Нещодавні», OD-27 Х-3). Отримує `close`, бо запис одним тапом теж
 * закриває аркуш.
 */
export function AddAction({
  sources,
  gatedHint,
  lead,
  docked = true,
  compactSlot = null,
  hidden = false,
  iconOnly = false,
  className,
}: {
  /** false — плаваюча кнопка з відступом лише наприкінці списку. */
  docked?: boolean;
  compactSlot?: HTMLElement | null;
  sources: readonly AddSource[];
  gatedHint?: string | undefined;
  lead?: ((close: () => void) => ReactNode) | undefined;
  /**
   * Сховати кнопку, поки на сторінці відкрита інлайн-форма з власними
   * «Додати» / «Скасувати»: друга «Додати» в куті лягала на них.
   */
  hidden?: boolean | undefined;
  /** Кнопка в куті лише з іконкою, див. `CornerActionProps.iconOnly`. */
  iconOnly?: boolean | undefined;
  /** Ширина колонки модуля (напр. `max-w-4xl`); без нього кнопка у `max-w-lg`. */
  className?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const hintId = useId();
  const gatedStart = sources.findIndex((s) => s.gated);
  const title = messages.actions.add;
  // Їжа вже має «+» у нижньому меню; Фінік переходить окремим PR.
  const inNav = useHasNavAction();

  return (
    <>
      {inNav && <NavAddButton onClick={() => setOpen(true)} />}
      {!inNav && !hidden && (
        <CornerAction
          docked={docked}
          compactSlot={compactSlot}
          label={title}
          plus
          iconOnly={iconOnly}
          onClick={() => setOpen(true)}
          {...(className ? { className } : {})}
        />
      )}
      {/* Тут усе тіло — список дій, а не звичайний контент аркуша. Тост має
          стояти над джерелами навіть без footer, щоб не перекривати вибір. */}
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        trayAbovePanel
      >
        {lead?.(() => setOpen(false))}
        <ul
          data-testid="add-sources"
          className="divide-y divide-line border-y border-line"
        >
          {sources.map((s, index) => (
            <li key={s.id}>
              {gatedHint && index === gatedStart && (
                <p
                  id={hintId}
                  className="pt-3 text-style-label font-semibold text-muted"
                >
                  {gatedHint}
                </p>
              )}
              <button
                type="button"
                aria-describedby={s.gated && gatedHint ? hintId : undefined}
                className="flex min-h-14 w-full flex-col justify-center py-2 text-left focus-ring"
                onClick={() => {
                  setOpen(false);
                  s.onSelect();
                }}
              >
                <span className="text-style-label-lg font-semibold text-text">
                  {s.label}
                </span>
                <span className="mt-0.5 text-style-label text-muted">
                  {s.hint}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </>
  );
}
