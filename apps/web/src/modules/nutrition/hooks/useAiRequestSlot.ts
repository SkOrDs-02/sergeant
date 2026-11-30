/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Облік одного типу AI-запиту: лічильник замість булевого `busy` і токен
 * покоління для скасування.
 *
 * Булевий прапорець ламався на двох запитах поспіль: `onSettled` першого
 * знімав busy, поки другий ще йшов. Тут busy = «є хоч один живий запит».
 * Скасування знецінює токени: пізня відповідь скасованого запиту не
 * потрапляє в стан і не показує помилку. Скасування ще й обриває мережу:
 * кожен запит має свій `AbortController`, його `signal` ідеться в api-client.
 */
import { useCallback, useEffect, useMemo, useRef } from "react";

import { isApiError } from "@sergeant/api-client";
import {
  registerAiCanceller,
  type AiRequestKind,
} from "../lib/aiRequestControl";

export interface AiRequestSlot {
  /** Починає запит і повертає його токен. */
  begin: () => number;
  /** Чи токен ще актуальний (не скасований і не витіснений новішим). */
  isCurrent: (token: number | undefined) => boolean;
  /** Закриває запит; busy гасне лише коли живих не лишилось. */
  release: (token: number | undefined) => void;
  cancel: () => void;
  /**
   * Сигнал найновішого запиту, що почався. Викликай у `mutationFn`, яка
   * стартує одразу після `onMutate` (`begin`). `cancel` обриває всі живі
   * запити слота, тож і зміщений у рідкісному подвійному старті сигнал
   * скасовується разом з усіма.
   */
  signal: () => AbortSignal | undefined;
}

/** Обрив через `AbortController` (api-client кидає `ApiError` kind `aborted`). */
export function isAbortError(err: unknown): boolean {
  if (isApiError(err) && err.kind === "aborted") return true;
  return (
    !!err &&
    typeof err === "object" &&
    (err as { name?: unknown }).name === "AbortError"
  );
}

export function useAiRequestSlot(
  kind: AiRequestKind,
  onBusyChange: (busy: boolean) => void,
): AiRequestSlot {
  const generation = useRef(0);
  const live = useRef(new Set<number>());
  const controllers = useRef(new Map<number, AbortController>());
  const notify = useRef(onBusyChange);
  useEffect(() => {
    notify.current = onBusyChange;
  });

  const begin = useCallback(() => {
    generation.current += 1;
    live.current.add(generation.current);
    controllers.current.set(generation.current, new AbortController());
    notify.current(true);
    return generation.current;
  }, []);

  const isCurrent = useCallback(
    (token: number | undefined) => token === generation.current,
    [],
  );

  const release = useCallback((token: number | undefined) => {
    if (token === undefined) return;
    controllers.current.delete(token);
    if (!live.current.delete(token)) return;
    if (live.current.size === 0) notify.current(false);
  }, []);

  const cancel = useCallback(() => {
    generation.current += 1;
    const hadLive = live.current.size > 0;
    live.current.clear();
    for (const controller of controllers.current.values()) controller.abort();
    controllers.current.clear();
    if (hadLive) notify.current(false);
  }, []);

  const signal = useCallback(
    () => controllers.current.get(generation.current)?.signal,
    [],
  );

  useEffect(() => registerAiCanceller(kind, cancel), [kind, cancel]);

  return useMemo(
    () => ({ begin, isCurrent, release, cancel, signal }),
    [begin, isCurrent, release, cancel, signal],
  );
}
