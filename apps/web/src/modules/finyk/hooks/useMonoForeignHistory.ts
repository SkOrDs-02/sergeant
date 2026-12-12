/**
 * 409 `MONO_HISTORY_FROM_OTHER_CLIENT` при підключенні: на акаунті лишилась
 * історія іншого підключення Monobank (рішення власника 2026-11-29).
 *
 * Токен, який людина щойно ввела, тримаємо лише в памʼяті (ref, не в стані і
 * не в сховищі), щоб після видалення старої історії підключити без
 * повторного вводу. «Скасувати» його забуває.
 */
import { useCallback, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { messages } from "@shared/i18n/uk";
import {
  deleteMonoBankHistory,
  monoFlowErrorMessage,
} from "../lib/monoDisconnectFlow";

export function useMonoForeignHistory(setError: (message: string) => void) {
  const queryClient = useQueryClient();
  const [conflict, setConflict] = useState(false);
  const [resolving, setResolving] = useState(false);
  const pendingTokenRef = useRef<string | null>(null);

  /** Новий connect починається з чистого аркуша. */
  const reset = useCallback(() => setConflict(false), []);
  /** Connect пройшов: токен більше не потрібен. */
  const forgetToken = useCallback(() => {
    pendingTokenRef.current = null;
  }, []);
  /** Connect повернув 409: показати вибір, токен лишити для повтору. */
  const register = useCallback((token: string) => {
    pendingTokenRef.current = token;
    setConflict(true);
  }, []);

  /** Видалити стару історію і повторити connect з тим самим токеном. */
  const resolve = useCallback(
    async (connect: (token: string) => Promise<void>) => {
      const token = pendingTokenRef.current;
      if (!token) return;
      setResolving(true);
      setError("");
      try {
        await deleteMonoBankHistory(queryClient);
      } catch (e) {
        setError(
          monoFlowErrorMessage(e, {
            fallback: messages.finyk.monoDisconnect.conflict.failed,
          }),
        );
        setResolving(false);
        return;
      }
      setConflict(false);
      setResolving(false);
      await connect(token);
    },
    [queryClient, setError],
  );

  const dismiss = useCallback(() => {
    pendingTokenRef.current = null;
    setConflict(false);
    setError("");
  }, [setError]);

  return {
    conflict,
    resolving,
    reset,
    forgetToken,
    register,
    resolve,
    dismiss,
  };
}
