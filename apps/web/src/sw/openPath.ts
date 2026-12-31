/**
 * Повідомлення воркер → відкрита вкладка: «перейди на адресу зі сповіщення».
 * Файл без залежностей, щоб воркер і сторінка ділили один контракт.
 */
import { safeNotificationPath } from "./pushPayload";

export const OPEN_PATH = "OPEN_PATH";

export interface OpenPathMessage {
  type: typeof OPEN_PATH;
  path: string;
}

export function buildOpenPathMessage(path: string): OpenPathMessage {
  return { type: OPEN_PATH, path };
}

/** Адреса з довільного повідомлення; `null`, якщо воно не наше чи небезпечне. */
export function parseOpenPathMessage(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  const { type, path } = raw as { type?: unknown; path?: unknown };
  return type === OPEN_PATH ? safeNotificationPath(path) : null;
}
