import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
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

/** Бічне поле колонки кнопки: збігається з `px-4` контейнера нижче. */
const FAB_EDGE_GAP_PX = 16;
/** Зазор між правою межею тексту рядка й кнопкою (довільний, оптичний). */
const FAB_ROW_GAP_PX = 12;

export function CornerAction({
  label,
  onClick,
  plus = false,
  iconOnly = false,
  className,
}: CornerActionProps) {
  const ref = useRef<HTMLDivElement>(null);
  const kbOpen = useVisualKeyboardInset(true) > 0;
  const buttonRef = useRef<HTMLButtonElement>(null);
  useBottomInsetVar(ref, FAB_INSET_VAR, !kbOpen);
  // Ширину міряємо, а не рахуємо: підпис змінний («Додати», «Запланувати»).
  // Під клавіатурою кнопки нема, тож і змінну знімаємо.
  useLayoutEffect(() => {
    const el = buttonRef.current;
    if (kbOpen || !el) return;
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
  }, [kbOpen, label, plus, iconOnly]);
  if (kbOpen) return null;

  return (
    <div
      ref={ref}
      data-testid="corner-action"
      className={cn(
        "pointer-events-none fixed inset-x-0 z-40 mx-auto flex max-w-lg justify-end px-4 pb-3.5",
        "bottom-[max(var(--sgt-bottom-nav-inset,0px),var(--sgt-consent-banner-inset,0px))]",
        className,
      )}
    >
      {/* Свій `<button>`, а не `Button`: плаваюча кнопка має тінь і 16 / 600
          підпис, яких шкала `Button` не дає. */}
      <button
        ref={buttonRef}
        type="button"
        aria-label={iconOnly ? label : undefined}
        className={cn(
          "pointer-events-auto inline-flex items-center rounded-lg bg-text text-style-body font-semibold text-bg shadow-[0_2px_8px_rgba(0,0,0,0.18)] hover:bg-text/90 active:bg-text/80 focus-ring motion-safe:transition-colors",
          iconOnly ? "h-14 w-14 justify-center" : "h-11 gap-1.5 px-4",
        )}
        onClick={() => {
          hapticTap();
          onClick();
        }}
      >
        {(plus || iconOnly) && <Icon name="plus" size="lg" aria-hidden />}
        {!iconOnly && label}
      </button>
    </div>
  );
}

export interface AddSource {
  id: string;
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
  lead,
  hidden = false,
  iconOnly = false,
  className,
}: {
  sources: readonly AddSource[];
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
  const title = messages.actions.add;

  return (
    <>
      {!hidden && (
        <CornerAction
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
          {sources.map((s) => (
            <li key={s.id}>
              <button
                type="button"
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
