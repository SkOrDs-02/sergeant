/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Чи живий саме цей тип AI-запиту. Спільний `busy` модуля ставить і розбір
 * комори, тож рядок «Генерую рецепти…» мусить читати власний стан мутації.
 * Хук запитів публікує стан, картка підписується.
 */
import { useSyncExternalStore } from "react";

import type { AiRequestKind } from "./aiRequestControl";

const active = new Set<AiRequestKind>();
const listeners = new Set<() => void>();

export function setAiRequestActive(kind: AiRequestKind, on: boolean): void {
  if (on === active.has(kind)) return;
  if (on) active.add(kind);
  else active.delete(kind);
  for (const l of [...listeners]) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAiRequestActive(kind: AiRequestKind): boolean {
  return useSyncExternalStore(
    subscribe,
    () => active.has(kind),
    () => false,
  );
}
