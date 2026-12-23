/**
 * Status: Active
 *
 * Дія сторінки в шапці Фізрука («+ Новий», «+ Своя», кількість записів).
 * Шапку малює оболонка, а стан дії живе в сторінці, тож сторінка портує
 * кнопку в слот. Без шапки (тест, вбудований вигляд) дія лишається на місці.
 */
import { useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();

function register(el: HTMLElement | null) {
  slot = el;
  for (const notify of listeners) notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function FizrukHeaderActionSlot() {
  return <div ref={register} className="flex shrink-0 items-center" />;
}

export function FizrukHeaderAction({ children }: { children: ReactNode }) {
  const target = useSyncExternalStore(
    subscribe,
    () => slot,
    () => null,
  );
  return target ? createPortal(children, target) : children;
}
