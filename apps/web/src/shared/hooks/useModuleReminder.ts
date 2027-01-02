/**
 * Shared module-reminder machinery — ADR-0067 step 3.
 *
 * Owns three previously copy-pasted concerns:
 *   1. `useNotificationPermission` — Permissions API + visibility/focus fallback.
 *   2. `showReminderNotification` — SW show-with-Notification-ctor fallback.
 *   3. `useModuleReminder` — self-rescheduling per-minute timer that invokes
 *      `onMinuteTick` with **device-local** `dayKey`/`hm` when permission is
 *      granted and the hook is enabled (спека
 *      `notifications-quiet-hours-and-device-time.md`, ADR-0078).
 *
 * Each module wrapper keeps its own dedup logic, SW postMessages, and
 * module-specific side effects — this file deliberately knows nothing about
 * routines, workouts, or nutrition.
 *
 * @see docs/governance/adr/0067-engagement-mechanism-standardization.md
 */

import { useEffect, useState } from "react";
import { logger } from "@shared/lib";
import { deviceDayKey } from "@sergeant/shared";
import { isIOSBrowserTab } from "@shared/lib/platform/iosStandalone";

// ── Permission tracker ──────────────────────────────────────────────────────

function readNotificationPermission(): NotificationPermission | "unsupported" {
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.permission;
}

/**
 * Tracks the runtime `Notification.permission` state via the Permissions API
 * change-event with fallbacks on `visibilitychange` / `focus`. Stops the
 * scheduler on revoke, restarts on re-grant.
 *
 * Lifted verbatim from `useRoutineReminders.ts` (page-audit-09 F8).
 */
export function useNotificationPermission():
  NotificationPermission | "unsupported" {
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">(() =>
    readNotificationPermission(),
  );

  useEffect(() => {
    if (typeof Notification === "undefined") return undefined;
    let disposed = false;
    const sync = () => {
      if (disposed) return;
      const next = readNotificationPermission();
      setPerm((prev) => (prev === next ? prev : next));
    };

    sync();

    let permStatus: PermissionStatus | null = null;
    const onPermChange = () => sync();
    try {
      const permissions = navigator.permissions;
      if (permissions && typeof permissions.query === "function") {
        permissions
          .query({ name: "notifications" as PermissionName })
          .then((status) => {
            if (disposed) return;
            permStatus = status;
            status.addEventListener("change", onPermChange);
            sync();
          })
          .catch(() => {
            /* Permissions API недоступна — лишається fallback */
          });
      }
    } catch {
      /* Safari старіших версій кидає на name="notifications" — fallback */
    }

    const onVisibility = () => sync();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onVisibility);

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onVisibility);
      if (permStatus) {
        try {
          permStatus.removeEventListener("change", onPermChange);
        } catch {
          /* noop */
        }
      }
    };
  }, []);

  return perm;
}

// ── Shared show helper ──────────────────────────────────────────────────────

/**
 * Show a notification via the Service Worker registration (preferred — allows
 * the notification to outlive the page) with a direct `new Notification` ctor
 * fallback. Mirrors the logic previously duplicated across all three module
 * reminder hooks.
 */
export async function showReminderNotification(
  title: string,
  body: string,
  tag: string,
  /**
   * Куди веде клік (`notificationclick` у `sw.ts`: `data.url` перемагає
   * модульний fallback). Без нього поведінка не змінюється.
   */
  data?: { module?: string; url?: string },
): Promise<void> {
  try {
    // `ready` can wait indefinitely if this page has no active worker.
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg?.active) {
      await reg.showNotification(title, {
        body,
        tag,
        icon: "/icon-192.png",
        badge: "/icon-192.png",
        requireInteraction: false,
        ...(data ? { data } : {}),
      });
      return;
    }
  } catch (err) {
    logger.warn("[module-reminder] sw-show-failed", err);
  }
  try {
    new Notification(title, { body, tag, requireInteraction: false });
  } catch (err) {
    logger.warn("[module-reminder] notification-ctor-failed", err);
  }
}

/**
 * Requests OS notification permission. Notification permission is per-origin
 * (shared across the whole app), so every module reminder toggle routes through
 * this single request rather than keeping a per-module copy.
 */
export type RequestedPermission =
  | NotificationPermission
  | "unsupported"
  /**
   * iPhone/iPad у вкладці Safari: push неможливий, доки застосунок не
   * встановлено на початковий екран. Це не відмова й не «браузер не вміє»:
   * викликач показує `IosInstallPushHint` і не ставить свій прапорець.
   */
  | "install-required";

export async function requestNotificationPermission(): Promise<RequestedPermission> {
  // Перед будь-яким запитом: на iOS-вкладці `Notification` відсутній, тож без
  // цієї гілки людина отримала б «unsupported» і тост про налаштування
  // браузера, якого на iOS не існує.
  if (isIOSBrowserTab()) return "install-required";
  if (typeof Notification === "undefined") return "unsupported";
  if (Notification.permission === "granted") return "granted";
  if (Notification.permission === "denied") return "denied";
  try {
    return await Notification.requestPermission();
  } catch (err) {
    logger.warn("[module-reminder] request-permission-failed", err);
    return "denied";
  }
}

// ── Per-minute scheduler ────────────────────────────────────────────────────

export interface ModuleReminderTick {
  /** Device-local `YYYY-MM-DD` day key — use for dedup and day-boundary checks. */
  dayKey: string;
  /** Device-local `HH:MM` — compare against the user's configured reminder time. */
  hm: string;
}

export interface UseModuleReminderOptions {
  /**
   * When `false` the timer is not started (saves resources when the module's
   * reminder setting is off). Must be `true` AND permission `"granted"` for
   * ticks to fire.
   */
  enabled: boolean;
  /**
   * Called once per minute when `enabled && permission === "granted"`.
   * Receives device-local `dayKey` and `hm`; do dedup + show inside here.
   */
  onMinuteTick: (tick: ModuleReminderTick) => void;
}

/**
 * Self-rescheduling per-minute reminder driver.
 *
 * Fires `onMinuteTick` at the top of each clock minute (±50 ms jitter budget)
 * with **device-local** `dayKey` and `hm`. Час нагадування, який людина
 * поставила (звичка, тренування, їжа), означає годинник її пристрою; сервер
 * рахує той самий час у збереженому поясі пристрою
 * (`apps/server/src/lib/reminders/userClock.ts`), тож банер клієнтського
 * таймера і серверний push із тим самим `tag` приходять в одну хвилину і
 * склеюються. День-ключ — той самий день пристрою, яким пишуться відмітки
 * звичок (ADR-0078). Раніше тут був Київ (ADR-0067 § Theme 1): для людини
 * в іншому поясі звичка «о 07:00» спрацьовувала о 07:00 за Києвом.
 *
 * The sub-minute `getSeconds`/`getMilliseconds` reads are host-local too —
 * seconds/ms within a minute are timezone-independent.
 */
export function useModuleReminder({
  enabled,
  onMinuteTick,
}: UseModuleReminderOptions): void {
  const permission = useNotificationPermission();

  useEffect(() => {
    if (!enabled) return undefined;
    if (permission !== "granted") return undefined;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const fireAndSchedule = () => {
      if (disposed) return;
      if (typeof Notification === "undefined") return;
      if (Notification.permission !== "granted") return;

      // Годинник пристрою, а не Київ: ADR-0078 і спека
      // notifications-quiet-hours-and-device-time (час нагадувань за пристроєм).
      const now = new Date();
      const dayKey = deviceDayKey(now);
      // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- device-local reminder clock (ADR-0078, notifications-quiet-hours-and-device-time)
      const hour = now.getHours();
      // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- device-local reminder clock (ADR-0078, notifications-quiet-hours-and-device-time)
      const minute = now.getMinutes();
      const hm = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;

      onMinuteTick({ dayKey, hm });

      scheduleNext();
    };

    const scheduleNext = () => {
      if (disposed) return;
      // Sub-minute timer tick: секунди TZ-інваріантні (зсув поясу — ціла
      // кількість хвилин), тож host-local read тут не day-boundary bug —
      // це справжній wall-clock instant для розрахунку msToNextMinute.
      const now = new Date();
      // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- sub-minute scheduling, not a day key
      const secondsIntoMinute = now.getSeconds();
      const msToNextMinute =
        (60 - secondsIntoMinute) * 1000 - now.getMilliseconds() + 50;
      timerId = setTimeout(fireAndSchedule, msToNextMinute);
    };

    fireAndSchedule();

    return () => {
      disposed = true;
      if (timerId) clearTimeout(timerId);
    };
  }, [enabled, permission, onMinuteTick]);
}
