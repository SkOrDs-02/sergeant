import { mealReminderPath } from "@sergeant/shared";
import { useCallback, useEffect, useRef } from "react";
import { useStorageReady } from "../../../core/db/storageReady";
import { getDaySummary } from "@sergeant/nutrition-domain";
import { safeReadStringLS, safeWriteLS } from "@shared/lib/storage/storage";
import {
  showReminderNotification,
  useModuleReminder,
} from "@shared/hooks/useModuleReminder";

import { loadNutritionLog } from "../lib/nutritionStorage";

/** Канон §5.2: день із трьома й більше типами прийомів уже «повний». */
const COMPLETE_DAY_MEAL_TYPES = 3;

export interface NutritionReminderPrefs {
  reminderEnabled: boolean;
  reminderHour?: number | null;
}

const LAST_NOTIFY_KEY_STORAGE = "nutrition_last_reminder_notif_key";

function readLastNotifyKey(): string {
  return safeReadStringLS(LAST_NOTIFY_KEY_STORAGE, "") ?? "";
}

function writeLastNotifyKey(key: string): void {
  safeWriteLS(LAST_NOTIFY_KEY_STORAGE, key);
}

/** `serviceWorker.ready` може не завершитись: без стелі ключ завис би. */
const SHOW_TIMEOUT_MS = 10_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("reminder-show-timeout")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function useNutritionReminders(prefs: NutritionReminderPrefs): void {
  // Seed from localStorage so a remount within the same reminder window
  // (e.g. navigating away from nutrition and back) does not re-fire the
  // same day's notification.
  const lastNotifyKeyRef = useRef<string>(readLastNotifyKey());

  // До кінця bootstrap `kv_store` журнал і ключ порожні (`useStorageReady`,
  // apps/web/AGENTS.md): без цього жорсткий reload нагадав би й за повного дня.
  const storageReady = useStorageReady();
  const storageReadyRef = useRef(storageReady);
  useEffect(() => {
    storageReadyRef.current = storageReady;
  }, [storageReady]);

  // Keep a stable ref so onMinuteTick doesn't need to list prefs as a dep.
  const prefsRef = useRef(prefs);
  useEffect(() => {
    prefsRef.current = prefs;
  }, [prefs]);

  // AI-CONTEXT: тут раніше стояв `postMessage("NUTRITION_STATE_UPDATE")`, що
  // живив цикл нагадувань усередині сервіс-воркера. Той цикл прибрано —
  // він не міг спрацювати при закритому застосунку (браузер вбиває
  // неактивний SW за ~30 с, а стан жив у його памʼяті). Нагадування тепер
  // шле сервер: `apps/server/src/lib/reminders/`.

  // `onMinuteTick` receives device-local dayKey + hm from the shared hook:
  // година нагадування, яку людина поставила, — годинник її пристрою.
  const onMinuteTick = useCallback(
    ({ dayKey, hm }: { dayKey: string; hm: string }) => {
      const target = prefsRef.current.reminderHour ?? 12;
      // The user configures an hour only (no minute), so fire on the first
      // foreground tick during the target device-local HOUR — matching the original
      // `getHours() === target` window — deduped once per day via the key
      // below. Comparing the full `hm` against `HH:00` would narrow this to a
      // single minute and silently drop the reminder when the app is opened
      // mid-hour.
      const hourNum = Number(hm.slice(0, 2));
      if (hourNum !== target) return;

      if (!storageReadyRef.current) return;
      const key = `${dayKey}-${target}`;
      if (lastNotifyKeyRef.current === key || readLastNotifyKey() === key) {
        return;
      }

      // День уже заповнений — нагадувати нема про що. Ключ не пишемо: якщо
      // людина видалить записи, нагадування ще може знадобитись.
      try {
        const summary = getDaySummary(loadNutritionLog(), dayKey);
        if (summary.loggedMealTypesCount >= COMPLETE_DAY_MEAL_TYPES) return;
      } catch {
        /* журнал недоступний — нагадуємо як і раніше */
      }

      // Без дозволу показ не вдасться, а ключ «уже нагадав» з'їв би день.
      if (
        typeof Notification !== "undefined" &&
        Notification.permission !== "granted"
      ) {
        return;
      }
      // Ключ у памʼяті ставимо одразу (тік щохвилини, показ асинхронний), а
      // у сховище пишемо лише після успішного показу.
      lastNotifyKeyRef.current = key;

      // Тег МУСИТЬ збігатися з `dedupKey` серверного sweep-у
      // (`nutritionDueNow` у `apps/server/src/lib/reminders/due.ts`). Обидва
      // шляхи можуть спрацювати в одну годину, і тільки однаковий тег робить
      // другий банер заміщенням першого, а не другим рядком у шторці.
      withTimeout(
        showReminderNotification(
          "Їжа",
          "Час записати прийом їжі",
          `nutrition_notify_${dayKey}`,
          { module: "nutrition", url: mealReminderPath(dayKey) },
        ),
        SHOW_TIMEOUT_MS,
      )
        .then(() => writeLastNotifyKey(key))
        .catch(() => {
          // Показ не вдався: знімаємо ключ, щоб наступний тік спробував ще.
          if (lastNotifyKeyRef.current === key) lastNotifyKeyRef.current = "";
        });
    },
    // prefsRef is a stable ref — intentionally not listed.
    [],
  );

  useModuleReminder({
    enabled: prefs.reminderEnabled,
    onMinuteTick,
  });
}
