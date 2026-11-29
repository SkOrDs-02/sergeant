/**
 * Централізований storage-шар модуля ФІНІК.
 *
 * Тонкий wrapper над shared `createModuleStorage(prefix)` — вся логіка
 * safe-parse, debounce + skip-if-equal, guaranteed flush on page hide
 * живе у `@shared/lib/storage/createModuleStorage`. Тут лишився тільки доменний API
 * (getTransactions/saveTransactions, getCategories/saveCategories) і реекспорт менеджера міграцій.
 *
 * Ключі залишаються ті самі, що вже використовуються застосунком. Міграції
 * "finto_*" → "finyk_*" виконуються через shared `storageManager`.
 */

import { createModuleStorage } from "@shared/lib/storage/createModuleStorage";
import { finykStorageManager } from "./storageManager";
import type {
  Category,
  Transaction,
} from "@sergeant/finyk-domain/domain/types";
import {
  FINYK_STORAGE_KEYS,
  type FinykStorageKey,
} from "@sergeant/finyk-domain/storage-keys";

// Re-export the storage keys so existing web call sites keep working
// without updating imports. New code (and mobile) should import from
// `@sergeant/finyk-domain/storage-keys` directly.
export { FINYK_STORAGE_KEYS };
export type { FinykStorageKey };

// Типи створюються локально, бо createModuleStorage.js — untyped JS.
// Сигнатури повторюють публічний API фабрики.
interface ModuleStorage {
  readJSON: <T = unknown>(key: string, fallback?: T | null) => T | null;
  writeJSON: (key: string, value: unknown) => boolean;
  readRaw: (key: string, fallback?: string | null) => string | null;
  writeRaw: (key: string, value: unknown) => boolean;
  removeItem: (key: string) => boolean;
  writeJSONDebounced: (key: string, value: unknown, delay?: number) => void;
  flushPendingWrites: () => void;
}

const storage = createModuleStorage({ name: "finyk" }) as ModuleStorage;

export const {
  readJSON,
  writeJSON,
  readRaw,
  writeRaw,
  removeItem,
  writeJSONDebounced,
  flushPendingWrites,
} = storage;

// ─────────────────────────────────────────────────────────────────────────────
// Доменний API
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Повертає список вручну доданих транзакцій (finyk_manual_expenses_v1).
 */
export function getTransactions(): Transaction[] {
  const v = readJSON<Transaction[]>(FINYK_STORAGE_KEYS.transactions, []);
  return Array.isArray(v) ? v : [];
}

/**
 * Зберігає список вручну доданих транзакцій (debounced + skip-if-equal).
 */
export function saveTransactions(
  transactions: readonly Transaction[] | null | undefined,
): void {
  const value = Array.isArray(transactions) ? transactions : [];
  writeJSONDebounced(FINYK_STORAGE_KEYS.transactions, value);
}

/**
 * Повертає кастомні категорії користувача (finyk_custom_cats_v1).
 */
export function getCategories(): Category[] {
  const v = readJSON<Category[]>(FINYK_STORAGE_KEYS.categories, []);
  return Array.isArray(v) ? v : [];
}

/**
 * Зберігає кастомні категорії користувача (debounced + skip-if-equal).
 */
export function saveCategories(
  categories: readonly Category[] | null | undefined,
): void {
  const value = Array.isArray(categories) ? categories : [];
  writeJSONDebounced(FINYK_STORAGE_KEYS.categories, value);
}

// Бюджети тут більше не читаються/пишуться: канон — SQLite (dual-write),
// LS-ключ `finyk_budgets` модуль не читає.

// Реекспорт менеджера міграцій — щоб споживачі імпортували все з одного модуля.
export { finykStorageManager };
