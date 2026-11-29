/**
 * Мітка дня «сповіщення про серію показано» і її синхронізація з сервіс-воркером.
 *
 * Ключ — `routine_notify_streak_risk_<день>` (`streakAtRiskNotifyKey`): той самий,
 * що `Notification.tag` і `dedup_key` серверного push. Мітку ставить:
 *   - сама вкладка, коли показує локальне сповіщення (`streakAtRiskNotify.ts`);
 *   - воркер через повідомлення `ROUTINE_STREAK_RISK_SHOWN`, коли прийшов
 *     серверний push (вкладка про нього інакше не знає);
 *   - клік по сповіщенню: параметр `streakRiskShown=<день>` в URL, який
 *     вкладка читає і знімає (`replaceState`).
 * Вечірній інсайт читає мітку через {@link useStreakAtRiskShown}: сповіщення
 * «володіє вечором» лише коли воно справді показано.
 */

import { useEffect, useSyncExternalStore } from "react";
import { streakAtRiskNotifyKey } from "@sergeant/routine-domain";
import { safeReadStringLS, safeWriteLS } from "@shared/lib/storage/storage";
import {
  parseStreakRiskShownMessage,
  STREAK_RISK_URL_PARAM,
  streakRiskDayFromSearch,
} from "../../../sw/streakRiskPush";

/** Внутрішня подія: мітка дня змінилась у цій вкладці. */
export const STREAK_AT_RISK_SHOWN_EVENT = "sergeant:routine-streak-risk-shown";

export function isStreakAtRiskShown(dayKey: string): boolean {
  return Boolean(safeReadStringLS(streakAtRiskNotifyKey(dayKey), null));
}

/** Поставити мітку дня й повідомити підписників (інсайт перечитує її). */
export function markStreakAtRiskShown(dayKey: string): void {
  safeWriteLS(streakAtRiskNotifyKey(dayKey), "1");
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(STREAK_AT_RISK_SHOWN_EVENT));
  }
}

/** Зняти службовий параметр з адреси, не чіпаючи решту (історія без нового запису). */
function stripUrlParam(): void {
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete(STREAK_RISK_URL_PARAM);
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
  } catch {
    /* адресу не змінюємо — параметр лише повторно поставить ту саму мітку */
  }
}

/** Прочитати параметр кліку, поставити мітку, зняти параметр. */
export function consumeStreakRiskUrlParam(): void {
  if (typeof window === "undefined") return;
  const day = streakRiskDayFromSearch(window.location.search);
  if (!day) return;
  markStreakAtRiskShown(day);
  stripUrlParam();
}

let listeners = 0;
let detach: (() => void) | null = null;

/**
 * Підписка на повідомлення воркера (один listener на всю сторінку, з лічильником:
 * його викликають і хук нагадувань, і хук інсайту) + разове читання параметра URL.
 * @returns відписка
 */
export function installStreakAtRiskShownSync(): () => void {
  consumeStreakRiskUrlParam();
  if (listeners === 0 && typeof navigator !== "undefined") {
    const sw = navigator.serviceWorker;
    if (sw) {
      const onMessage = (event: MessageEvent) => {
        const day = parseStreakRiskShownMessage(event.data);
        if (day) markStreakAtRiskShown(day);
      };
      sw.addEventListener("message", onMessage);
      detach = () => sw.removeEventListener("message", onMessage);
    }
  }
  listeners += 1;
  return () => {
    listeners -= 1;
    if (listeners === 0 && detach) {
      detach();
      detach = null;
    }
  };
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(STREAK_AT_RISK_SHOWN_EVENT, onChange);
  // Інша вкладка того ж origin поставила мітку.
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(STREAK_AT_RISK_SHOWN_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/**
 * Реактивне «сповіщення про серію сьогодні показано». Знімок перечитується і
 * на кожному рендері (хвилинний тік інсайту), тож мітка, поставлена без події,
 * теж підхоплюється.
 */
export function useStreakAtRiskShown(dayKey: string): boolean {
  useEffect(() => installStreakAtRiskShownSync(), []);
  return useSyncExternalStore(
    subscribe,
    () => isStreakAtRiskShown(dayKey),
    () => false,
  );
}
