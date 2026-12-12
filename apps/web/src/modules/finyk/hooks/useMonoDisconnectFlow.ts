/**
 * Стан діалогу відключення Monobank (рішення власника 2026-11-29).
 *
 * Два входи:
 *  - `disconnect`: банк підключений, людина вибирає «лишити історію» (типово)
 *    або «видалити операції банку»; послідовність `disconnect()` → (за
 *    вибором) `deleteData()`;
 *  - `deleteOnly`: банк уже відключено, а історія на сервері лишилась;
 *    лише крок `deleteData()`.
 *
 * Помилка кожного кроку окремо: якщо відключення пройшло, а видалення
 * ні, людина бачить, що банк відключено, а операції лишились, і може
 * повторити лише видалення (`retry`), без нового `disconnect()`.
 */
import { useCallback, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@shared/hooks/useToast";
import { messages } from "@shared/i18n/uk";
import {
  MonoFlowError,
  deleteMonoBankHistory,
  disconnectMonoBank,
  type MonoFlowStep,
} from "../lib/monoDisconnectFlow";

export type MonoDisconnectMode = "disconnect" | "deleteOnly";
export type MonoDisconnectChoice = "keep" | "delete";

export interface MonoDisconnectFlowState {
  open: boolean;
  mode: MonoDisconnectMode;
  /** Крок, що виконується зараз. */
  busy: MonoFlowStep | null;
  error: MonoFlowError | null;
  /** `disconnect()` у цьому діалозі вже пройшов. */
  disconnected: boolean;
}

const CLOSED: MonoDisconnectFlowState = {
  open: false,
  mode: "disconnect",
  busy: null,
  error: null,
  disconnected: false,
};

export function useMonoDisconnectFlow() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [state, setState] = useState<MonoDisconnectFlowState>(CLOSED);
  const modeRef = useRef<MonoDisconnectMode>("disconnect");
  const choiceRef = useRef<MonoDisconnectChoice>("keep");
  const disconnectedRef = useRef(false);
  const runningRef = useRef(false);

  const begin = useCallback((mode: MonoDisconnectMode) => {
    modeRef.current = mode;
    choiceRef.current = mode === "deleteOnly" ? "delete" : "keep";
    disconnectedRef.current = false;
    setState({ ...CLOSED, open: true, mode });
  }, []);

  const close = useCallback(() => {
    // Під час запиту закрити не можна: стан кроку інакше загубився б.
    if (runningRef.current) return;
    setState((s) => ({ ...s, open: false, error: null, busy: null }));
  }, []);

  const run = useCallback(
    async (choice: MonoDisconnectChoice) => {
      if (runningRef.current) return;
      runningRef.current = true;
      choiceRef.current = choice;
      const copy = messages.finyk.monoDisconnect;
      setState((s) => ({ ...s, error: null }));
      let step: MonoFlowStep = "disconnect";
      try {
        if (modeRef.current === "disconnect" && !disconnectedRef.current) {
          setState((s) => ({ ...s, busy: "disconnect" }));
          await disconnectMonoBank(queryClient);
          disconnectedRef.current = true;
          setState((s) => ({ ...s, disconnected: true }));
        }
        if (choice === "delete") {
          step = "delete";
          setState((s) => ({ ...s, busy: "delete" }));
          await deleteMonoBankHistory(queryClient);
        }
        toast.success(
          choice === "keep"
            ? copy.toastKept
            : modeRef.current === "deleteOnly"
              ? copy.toastHistoryDeleted
              : copy.toastDeleted,
        );
        setState((s) => ({ ...s, open: false, busy: null, error: null }));
      } catch (error) {
        const flowError =
          error instanceof MonoFlowError
            ? error
            : new MonoFlowError(step, "other");
        setState((s) => ({ ...s, busy: null, error: flowError }));
      } finally {
        runningRef.current = false;
      }
    },
    [queryClient, toast],
  );

  const retry = useCallback(() => run(choiceRef.current), [run]);

  return { ...state, begin, close, run, retry };
}

export type MonoDisconnectFlow = ReturnType<typeof useMonoDisconnectFlow>;
