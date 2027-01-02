/**
 * Фабрика централізованого storage-шару для модуля.
 *
 * Кожен модуль (finyk/fizruk/nutrition/routine) отримує ізольований екземпляр
 * зі своїм буфером відкладених записів, щоб debounce одного модуля не впливав
 * на інший. Ключі localStorage передаються абсолютні (повні назви) — фабрика
 * не додає префіксів автоматично, щоб не ламати сумісність існуючих даних.
 *
 * Публічний API (як у finykStorage):
 *  - readJSON(key, fallback)
 *  - writeJSON(key, value)
 *  - readRaw(key, fallback)
 *  - writeRaw(key, value)
 *  - removeItem(key)
 *  - writeJSONDebounced(key, value, delay?)
 *  - flushPendingWrites()
 */

// eslint-disable-next-line sergeant-design/no-flat-shared-lib -- log/ is a real subdir; consumed by storage/ for warn-level error reporting.
import { logger } from "../log";
import { canUseWebKVStore, setWebKVStringChecked, webKVStore } from "./storage";
import { DEFAULT_MAX_BYTES, estimateUtf8Bytes } from "./storageQuota";

export const DEFAULT_DEBOUNCE_MS = 500;

export interface ModuleStorageOptions {
  name?: string;
  defaultDebounceMs?: number;
}

export interface ModuleStorage {
  readJSON<T = unknown>(key: string, fallback?: T | null): T | null;
  writeJSON(key: string, value: unknown): boolean;
  readRaw(key: string, fallback?: string | null): string | null;
  writeRaw(key: string, value: unknown): boolean;
  removeItem(key: string): boolean;
  writeJSONDebounced(key: string, value: unknown, delay?: number): void;
  flushPendingWrites(): void;
}

/**
 * Створює ізольований storage-API для модуля.
 */
export function createModuleStorage({
  name = "storage",
  defaultDebounceMs = DEFAULT_DEBOUNCE_MS,
}: ModuleStorageOptions = {}): ModuleStorage {
  const moduleName = String(name);
  const pendingValues = new Map<string, unknown>();
  const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();

  function reportError(scope: string, error: unknown): void {
    try {
      logger.warn(`[${moduleName}Storage] ${scope}`, error);
    } catch {
      /* ignore logging errors */
    }
  }

  function safeStringify(value: unknown): string | undefined {
    try {
      return JSON.stringify(value === undefined ? null : value);
    } catch (error) {
      reportError("JSON.stringify", error);
      return undefined;
    }
  }

  function readJSON<T = unknown>(
    key: string,
    fallback: T | null = null,
  ): T | null {
    if (!canUseWebKVStore()) return fallback;
    const k = String(key);
    const raw = webKVStore.getString(k);
    if (raw === null) return fallback;
    try {
      const parsed = JSON.parse(raw) as T;
      return parsed === undefined ? fallback : parsed;
    } catch (error) {
      reportError(`JSON.parse("${k}")`, error);
      return fallback;
    }
  }

  function writeJSON(key: string, value: unknown): boolean {
    if (!canUseWebKVStore()) return false;
    const k = String(key);
    const serialized = safeStringify(value);
    if (serialized === undefined) return false;
    const bytes = estimateUtf8Bytes(serialized);
    if (bytes > DEFAULT_MAX_BYTES) {
      reportError(`write("${k}")`, "too_large");
      return false;
    }
    try {
      setWebKVStringChecked(k, serialized);
      return true;
    } catch (error) {
      reportError(`write("${k}")`, error);
      return false;
    }
  }

  function readRaw(key: string, fallback: string | null = null): string | null {
    if (!canUseWebKVStore()) return fallback;
    const v = webKVStore.getString(String(key));
    return v === null ? fallback : v;
  }

  function writeRaw(key: string, value: unknown): boolean {
    if (!canUseWebKVStore()) return false;
    webKVStore.setString(String(key), String(value ?? ""));
    return true;
  }

  function removeItem(key: string): boolean {
    if (!canUseWebKVStore()) return false;
    const k = String(key);
    // Скасовуємо відкладений запис, інакше пізніше перезапише null після видалення.
    const timer = pendingTimers.get(k);
    if (timer) {
      clearTimeout(timer);
      pendingTimers.delete(k);
    }
    pendingValues.delete(k);
    webKVStore.remove(k);
    return true;
  }

  function flushKey(k: string): void {
    if (!pendingValues.has(k)) return;
    const value = pendingValues.get(k);
    pendingValues.delete(k);
    const timer = pendingTimers.get(k);
    if (timer) {
      clearTimeout(timer);
      pendingTimers.delete(k);
    }
    writeJSON(k, value);
  }

  function writeJSONDebounced(
    key: string,
    value: unknown,
    delay: number = defaultDebounceMs,
  ): void {
    if (!canUseWebKVStore()) return;
    const k = String(key);
    const nextStr = safeStringify(value);
    if (nextStr === undefined) return;

    const hasPending = pendingTimers.has(k);
    if (!hasPending && webKVStore.getString(k) === nextStr) {
      return; // Дані не змінились — запис не потрібен.
    }

    pendingValues.set(k, value);

    const existing = pendingTimers.get(k);
    if (existing) {
      clearTimeout(existing);
    }
    const timer = setTimeout(
      () => {
        pendingTimers.delete(k);
        const val = pendingValues.get(k);
        pendingValues.delete(k);
        writeJSON(k, val);
      },
      Math.max(0, Number(delay) || defaultDebounceMs),
    );
    pendingTimers.set(k, timer);
  }

  function flushPendingWrites(): void {
    const keys = Array.from(pendingValues.keys());
    for (const k of keys) flushKey(k);
  }

  // Гарантований flush на приховуванні сторінки — щоб не втратити останні зміни.
  if (
    typeof window !== "undefined" &&
    typeof window.addEventListener === "function"
  ) {
    const flush = () => flushPendingWrites();
    try {
      window.addEventListener("beforeunload", flush);
      window.addEventListener("pagehide", flush);
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "hidden") flush();
        });
      }
    } catch {
      /* SSR / restricted env */
    }
  }

  return {
    readJSON,
    writeJSON,
    readRaw,
    writeRaw,
    removeItem,
    writeJSONDebounced,
    flushPendingWrites,
  };
}
