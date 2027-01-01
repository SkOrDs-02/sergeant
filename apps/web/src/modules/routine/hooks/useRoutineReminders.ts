import { useCallback, useEffect, useRef } from "react";
import { logger } from "@shared/lib";
import {
  deviceDayKey,
  habitReminderPath,
  habitGroupTag,
} from "@sergeant/shared";
import {
  safeListLSKeys,
  safeReadStringLS,
  safeRemoveLS,
  safeWriteLS,
} from "@shared/lib/storage/storage";
import {
  showReminderNotification,
  useModuleReminder,
} from "@shared/hooks/useModuleReminder";
import { habitScheduledOnDate } from "../lib/hubCalendarAggregate";
import {
  isFlexibleHabit,
  weekDoneCountExcludingDate,
} from "@sergeant/routine-domain";
import { normalizeReminderTimes } from "../lib/routineDraftUtils";
import {
  getRoutineReminderPrivacy,
  reminderNotificationContent,
} from "../lib/reminderPrivacy";
import { maybeNotifyStreakAtRisk } from "../lib/streakAtRiskNotify";
import { installStreakAtRiskShownSync } from "../lib/streakAtRiskShown";
import type { RoutineState } from "../lib/types";

export const ROUTINE_NOTIFY_PREFIX = "routine_notify_";

export function cleanupStaleRoutineNotifyKeys(maxAgeDays = 45): void {
  // Notify-keys стораться з днем пристрою (`routine_notify_…-YYYY-MM-DD`,
  // `useModuleReminder`, спека notifications-quiet-hours-and-device-time),
  // тож cutoff теж рахуємо за днем пристрою — `toISOString().slice(0, 10)`
  // дав би UTC-дату й біля півночі зрізав би не той день (page-audit-09 F21).
  // Віднімаємо `maxAgeDays` календарних днів від локальної дати (а не
  // фіксовані 24h-мілісекунди): `Date` нормалізує overflow, а полудень
  // тримає DST-перехід у вікні від зсуву cutoff на день.
  // eslint-disable-next-line no-restricted-syntax -- day of the DEVICE, not Kyiv: notify-keys carry the device day (ADR-0078)
  const now = new Date();
  const cutoffKey = deviceDayKey(
    new Date(
      // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- device-day dedup keys (ADR-0078, notifications-quiet-hours-and-device-time)
      now.getFullYear(),
      // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- device-day dedup keys (ADR-0078)
      now.getMonth(),
      // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- device-day dedup keys (ADR-0078)
      now.getDate() - maxAgeDays,
      12,
    ),
  );
  for (const k of safeListLSKeys()) {
    if (!k.startsWith(ROUTINE_NOTIFY_PREFIX)) continue;
    const m = k.match(/(\d{4}-\d{2}-\d{2})$/);
    const d = m?.[1];
    if (d && d < cutoffKey) safeRemoveLS(k);
  }
}

export function useRoutineReminders(routine: RoutineState): void {
  const enabled = routine.prefs?.routineRemindersEnabled === true;
  const routineRef = useRef<RoutineState>(routine);

  useEffect(() => {
    routineRef.current = routine;
  }, [routine]);

  useEffect(() => {
    cleanupStaleRoutineNotifyKeys();
  }, []);

  // Серверний push про серію вкладка бачить лише з повідомлення воркера або з
  // параметра URL кліку: ставимо мітку дня, щоб не показати те саме вдруге.
  useEffect(() => installStreakAtRiskShownSync(), []);

  // AI-CONTEXT: тут раніше стояв `postMessage("ROUTINE_STATE_UPDATE")`, що
  // живив цикл нагадувань усередині сервіс-воркера. Цикл прибрано — він не
  // міг спрацювати при закритому застосунку: браузер вбиває неактивний SW
  // за ~30 секунд, а переданий стан жив у його памʼяті й після перезапуску
  // був порожній. Нагадування тепер шле сервер
  // (`apps/server/src/lib/reminders/`), читаючи ті самі `routine_habits` /
  // `routine_prefs`, які вже синхронізуються. Цей хук лишається швидким
  // foreground-шляхом для відкритої вкладки; дедуп між ним і сервером
  // тримається на спільному `storageKey` = `Notification.tag`.

  // `onMinuteTick` receives device-local dayKey + hm from the shared hook —
  // the same device day the habit completions are written with (ADR-0078).
  const onMinuteTick = useCallback(
    ({ dayKey: dk, hm }: { dayKey: string; hm: string }) => {
      const r = routineRef.current;
      if (r.prefs?.routineRemindersEnabled !== true) return;
      if (typeof Notification === "undefined") return;
      if (Notification.permission !== "granted") return;

      // Звички, чиє нагадування за часом припадає на цю хвилину: у вечірнє
      // зведення «серія під загрозою» вони не дублюються.
      const dueNowHabitIds = new Set<string>();
      const pending: {
        habit: RoutineState["habits"][number];
        storageKey: string;
      }[] = [];

      for (const h of r.habits) {
        if (h.archived) continue;
        const times = normalizeReminderTimes(h);
        if (times.length === 0) continue;
        if (!times.includes(hm)) continue;
        const completions = r.completions[h.id] || [];
        // Гнучка звичка («N разів на тиждень») перестає бути запланованою,
        // щойно тижневу ціль добрано — без `weekDoneCount` предикат завжди
        // істинний (`schedule.ts`), тож звичка «3 рази на тиждень»,
        // виконана 3/3, щодня слала б нагадування (аудит 2026-09, PR-R4).
        const weekDoneCount = isFlexibleHabit(h)
          ? weekDoneCountExcludingDate(completions, dk)
          : undefined;
        if (!habitScheduledOnDate(h, dk, { weekDoneCount })) continue;
        if (completions.includes(dk)) continue;
        // «Не зміг» на сьогодні — свідоме рішення (канон §5): нагадувати
        // після нього означає сперечатися з людиною. Так само робить сервер
        // (`apps/server/src/lib/reminders/due.ts`).
        if (r.skips?.[h.id]?.[dk]) continue;

        dueNowHabitIds.add(h.id);
        const storageKey = `${ROUTINE_NOTIFY_PREFIX}${h.id}_${hm}_${dk}`;
        if (safeReadStringLS(storageKey, null)) continue;

        pending.push({ habit: h, storageKey });
      }
      const first = pending[0];
      if (first) {
        const privacy = getRoutineReminderPrivacy(r.prefs);
        const grouped = pending.length > 1;
        const { title, body } = grouped
          ? {
              title: "Нагадування",
              body:
                privacy === "minimal"
                  ? "Переглянь звички на сьогодні."
                  : "Сьогодні: " +
                    [...new Set(pending.map((p) => p.habit.name))].join(", ") +
                    ".",
            }
          : reminderNotificationContent(first.habit, privacy);
        const tag = grouped ? habitGroupTag(dk, hm) : first.storageKey;
        void showReminderNotification(title, body, tag, {
          module: "routine",
          url: habitReminderPath(dk, grouped ? undefined : first.habit.id),
        });
      }
      for (const { storageKey } of pending) {
        // `safeWriteLS` keeps raw strings as-is (no JSON.stringify), so the
        // stored value matches the legacy `localStorage.setItem(_, "1")`
        // shape that `safeReadStringLS(_) → "1"` then short-circuits on
        // re-entry above.
        safeWriteLS(storageKey, "1");
        try {
          if (navigator.serviceWorker?.controller) {
            navigator.serviceWorker.controller.postMessage({
              type: "ROUTINE_NOTIFICATION_SENT",
              data: { storageKey },
            });
          }
        } catch (err) {
          logger.warn("[routine.reminders] sw-sent-postmessage-failed", err);
        }
      }

      // Вечірнє попередження про серії (з 20:00 пристрою до кінця доби, раз на день).
      maybeNotifyStreakAtRisk(r, dk, hm, dueNowHabitIds);
    },
    // routineRef is intentionally not a dep — it's a stable ref that always
    // holds the latest value, avoiding re-creating onMinuteTick on every render.
    [],
  );

  useModuleReminder({ enabled, onMinuteTick });
}
