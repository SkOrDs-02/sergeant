/** @status Active */
import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useVisualKeyboardInset } from "@sergeant/shared";
import { hapticTap } from "../../lib/adapters/haptic";
import { messages } from "@shared/i18n/uk";
import { Icon } from "./Icon";

/**
 * «+» праворуч у нижньому меню Фініка, Їжі й Рутини (рішення власника
 * 2026-12-26): одне місце на всіх вкладках, нічого не закриває і не ховається
 * під час гортання. Замінив кутову «Додати», яка у Фініку перестрибувала між
 * шапкою і кутом.
 *
 * Місце малює `ModuleBottomNav`, а дію знає сторінка (у «Плані» й «Активах»
 * свої джерела), тому кнопка приходить порталом через `NavActionLayout`.
 */
const NavActionContext = createContext<{
  slot: HTMLElement | null;
  setSlot: (slot: HTMLElement | null) => void;
} | null>(null);

export function NavActionLayout({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const value = useMemo(() => ({ slot, setSlot }), [slot]);
  return (
    <NavActionContext.Provider value={value}>
      {children}
    </NavActionContext.Provider>
  );
}

/** Чи несе нижнє меню цього екрана «+». */
export function useHasNavAction(): boolean {
  return useContext(NavActionContext) !== null;
}

/** Місце під «+»; поза `NavActionLayout` (Фізрук) меню лишається без нього. */
export function NavActionSlot() {
  const setSlot = useContext(NavActionContext)?.setSlot;
  if (!setSlot) return null;
  return (
    <div
      ref={setSlot}
      data-testid="nav-action"
      // Ширина стала й без кнопки: поки сторінка вантажиться, вкладки не
      // мають посуватись.
      className="my-2 flex w-[58px] shrink-0 items-center justify-center border-l border-line"
    />
  );
}

export function NavAddButton({ onClick }: { onClick: () => void }) {
  const layout = useContext(NavActionContext);
  // Під клавіатурою нав зʼїжджає за екран, тож фокусна кнопка в ньому зайва.
  const kbOpen = useVisualKeyboardInset(true) > 0;
  if (kbOpen) return null;

  const button = (
    <button
      type="button"
      aria-label={messages.actions.add}
      className="inline-flex size-[46px] items-center justify-center rounded-lg bg-text text-bg hover:bg-text/90 active:bg-text/80 focus-ring"
      onClick={() => {
        hapticTap();
        onClick();
      }}
    >
      <Icon name="plus" size={22} aria-hidden />
    </button>
  );
  if (!layout) return button;
  return layout.slot ? createPortal(button, layout.slot) : null;
}
