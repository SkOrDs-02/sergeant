/**
 * Last validated: 2026-12-14
 * Status: Active
 *
 * Слот під рядком `ModuleHeader` для системних банерів оболонки модуля
 * (сховище лише в памʼяті, деградація сховища).
 *
 * AI-CONTEXT: `ModuleShell` рендерив ці банери ПЕРЕД своїми `children`,
 * тобто над шапкою модуля. Відступ під статус-бар iOS (`safe-area-pt`) має
 * лише сама шапка, тож банер лягав під годинник і виріз, а під ним ще
 * стояв порожній інсет шапки (фідбек власника 2026-12-14, iPhone PWA).
 * Шапка живе всередині сторінки модуля, тому оболонка не може просто
 * поставити банер після неї: шапка реєструє свій слот тут, а оболонка
 * портує банери в нього.
 */
import { useSyncExternalStore } from "react";

const slots: HTMLElement[] = [];
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function read(): HTMLElement | null {
  return slots[slots.length - 1] ?? null;
}

/** Реєструє слот шапки модуля; повертає зняття для cleanup ефекту. */
export function registerModuleNoticeSlot(el: HTMLElement): () => void {
  slots.push(el);
  emit();
  return () => {
    const i = slots.lastIndexOf(el);
    if (i === -1) return;
    slots.splice(i, 1);
    emit();
  };
}

/** Поточний слот під шапкою модуля або `null`, якщо шапки немає. */
export function useModuleNoticeSlot(): HTMLElement | null {
  return useSyncExternalStore(subscribe, read, () => null);
}
