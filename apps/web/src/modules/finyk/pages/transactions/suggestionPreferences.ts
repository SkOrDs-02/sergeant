// Status: Active
import { FINYK_TRANSFER_SUGGESTION_SNOOZED_KEY } from "@sergeant/finyk-domain/storage-keys";
import { safeReadLS } from "@shared/lib/storage/storage";

/** Зберігає коректні відмови навіть у частково пошкодженому списку. */
export function readRejectedSuggestionIds(key: string): Set<string> {
  const stored = safeReadLS<unknown>(key);
  return new Set(
    Array.isArray(stored)
      ? stored.filter((id): id is string => typeof id === "string" && id !== "")
      : [],
  );
}

export function readTransferSnoozes(): Record<string, string> {
  const stored = safeReadLS<unknown>(FINYK_TRANSFER_SUGGESTION_SNOOZED_KEY);
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
  return Object.fromEntries(
    Object.entries(stored).filter(([, day]) => typeof day === "string"),
  );
}
