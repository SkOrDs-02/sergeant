import { workoutReminderPath } from "@sergeant/shared";
import { useCallback, useEffect, useRef } from "react";
import { safeReadStringLS, safeWriteLS } from "@shared/lib/storage/storage";
import {
  showReminderNotification,
  useModuleReminder,
} from "@shared/hooks/useModuleReminder";

const LAST_KEY = "fizruk_last_reminder_notif_day";

function readLastFiredDay(): string | null {
  return safeReadStringLS(LAST_KEY);
}

/**
 * Локальне нагадування (через Notification API, якщо дозволено).
 * `enabled` — на сьогодні є запис у календарі плану.
 *
 * Dedup-key та due-check беруть dayKey + hm з `useModuleReminder` — за
 * годинником пристрою (спека notifications-quiet-hours-and-device-time,
 * ADR-0078), так само, як серверний прохід нагадувань.
 */
export function useFizrukWorkoutReminder({
  enabled,
  templateId,
  reminderHour,
  reminderMinute,
  reminderEnabled,
}: {
  enabled: boolean;
  templateId?: string | null;
  reminderHour: number;
  reminderMinute: number;
  reminderEnabled: boolean;
}) {
  // Seed from localStorage so that remount within the same day (e.g. after
  // HMR, route change, or the user navigating away and back) does not
  // re-fire today's notification.
  const firedRef = useRef<string | null>(readLastFiredDay());

  // Keep a stable ref so onMinuteTick closure doesn't need to list these as deps.
  const configRef = useRef({ reminderHour, reminderMinute, templateId });
  useEffect(() => {
    configRef.current = { reminderHour, reminderMinute, templateId };
  }, [reminderHour, reminderMinute, templateId]);

  // AI-CONTEXT: тут раніше стояв `postMessage("FIZRUK_STATE_UPDATE")`, що
  // живив цикл нагадувань усередині сервіс-воркера. Цикл прибрано — він не
  // міг спрацювати при закритому застосунку (браузер вбиває неактивний SW
  // за ~30 с, а стан жив у його памʼяті). Нагадування шле сервер:
  // `apps/server/src/lib/reminders/`. Разом із ним відпав і параметр `days`:
  // він існував ЛИШЕ щоб віддати воркеру календар плану, а сам хук дивиться
  // на вже обчислений `enabled` (`!!monthlyPlan.todayTemplateId`).

  // `onMinuteTick` receives device-local dayKey + hm from the shared hook:
  // час тренування, який людина поставила, означає годинник її пристрою.
  const onMinuteTick = useCallback(
    ({ dayKey, hm }: { dayKey: string; hm: string }) => {
      const { reminderHour: rh, reminderMinute: rm } = configRef.current;
      const targetHm = `${String(rh).padStart(2, "0")}:${String(rm).padStart(2, "0")}`;
      if (hm !== targetHm) return;

      if (firedRef.current === dayKey) return;

      // Optimistic in-memory guard so the per-minute tick doesn't double-fire
      // while the (async) notification is being shown. The day is persisted to
      // localStorage only AFTER a successful show — otherwise a failed
      // notification would permanently suppress today's reminder across
      // reloads. On failure we clear the in-memory guard so the next tick
      // retries.
      firedRef.current = dayKey;
      const persistFired = () => safeWriteLS(LAST_KEY, dayKey);
      const onShowFailed = () => {
        firedRef.current = null;
      };

      showReminderNotification(
        "Фізрук",
        "Сьогодні за планом тренування",
        // Тег МУСИТЬ збігатися з `dedupKey` серверного sweep-у
        // (`fizrukDueNow` у `apps/server/src/lib/reminders/due.ts`): обидва
        // шляхи можуть спрацювати на одну хвилину, і лише однаковий тег
        // робить другий банер заміщенням, а не другим рядком у шторці.
        `fizruk_notify_${dayKey}`,
        {
          module: "fizruk",
          url: workoutReminderPath(dayKey, configRef.current.templateId),
        },
      )
        .then(persistFired)
        .catch(onShowFailed);
    },
    // configRef is a stable ref — intentionally not listed.
    [],
  );

  useModuleReminder({
    enabled: enabled && reminderEnabled,
    onMinuteTick,
  });
}
