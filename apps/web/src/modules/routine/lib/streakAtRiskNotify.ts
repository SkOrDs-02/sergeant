/**
 * Вечірнє сповіщення «Серія під загрозою» для відкритої вкладки.
 *
 * Викликається з хвилинного тіка `useRoutineReminders` (ADR-0067). Вікно: будь-який
 * тік від 20:00 до кінця доби за годинником ПРИСТРОЮ (ADR-0078), один раз на
 * день. Вкладка, відкрита о 20:05 (або 23:59), теж отримує сповіщення, а не
 * лише та, що вціліла рівно в хвилину 20:00. Ідемпотентність тримає мітка `routine_notify_streak_risk_<день>` (префікс і хвіст-дата
 * збігаються з ключами нагадувань звичок, тож `cleanupStaleRoutineNotifyKeys`
 * прибирає її з тим самим TTL; той самий ключ — `Notification.tag`).
 *
 * Вкладка, яку людина зараз БАЧИТЬ, системного сповіщення не шле (мітки не ставить).
 * Два шляхи одного сповіщення (серверний push о 20:00 і цей) склеює мітка дня:
 * її ставить вкладка, воркер (повідомлення про push) і клік (`streakAtRiskShown.ts`),
 * а перед показом ще перевіряється `registration.getNotifications({ tag })`.
 *
 * Вечірній інсайт `useTodoEveningInsight` мовчить лише коли мітка дня стоїть,
 * тобто сповіщення справді показано, щоб не було двох вечірніх сигналів.
 */

import {
  ROUTINE_NOTIFY_PREFIX,
  STREAK_AT_RISK_HM,
  STREAK_AT_RISK_URL,
  isStreakAtRiskAlertActive,
  selectStreaksAtRisk,
  streakAtRiskNotificationContent,
  streakAtRiskNotifyKey,
} from "@sergeant/routine-domain";
import { safeReadStringLS } from "@shared/lib/storage/storage";
import { showReminderNotification } from "@shared/hooks/useModuleReminder";
import { getRoutineReminderPrivacy } from "./reminderPrivacy";
import { normalizeReminderTimes } from "./routineDraftUtils";
import {
  isStreakAtRiskShown,
  markStreakAtRiskShown,
} from "./streakAtRiskShown";
import type { RoutineState } from "./types";

/** Скільки хвилин власне нагадування звички ще вважається «щойно було». */
export const OWN_REMINDER_RECENT_MIN = 30;

function minutesOf(hm: string): number {
  const [h, m] = hm.split(":");
  return Number(h) * 60 + Number(m);
}

/**
 * Власне нагадування звички вже спрацювало сьогодні в межах останніх
 * {@link OWN_REMINDER_RECENT_MIN} хв (або саме зараз). Читаємо ті самі
 * idempotency-мітки `routine_notify_<id>_<HH:MM>_<день>`, що ставить foreground-
 * шлях `useRoutineReminders`: звичка з нагадуванням на 20:00 інакше отримувала б
 * ще й зведення о 20:01 (два сигнали за хвилину).
 */
function ownReminderFiredRecently(
  state: RoutineState,
  habitId: string,
  dayKey: string,
  hm: string,
): boolean {
  const habit = state.habits.find((h) => h.id === habitId);
  if (!habit) return false;
  const now = minutesOf(hm);
  return normalizeReminderTimes(habit).some((t) => {
    const ago = now - minutesOf(t);
    if (ago < 0 || ago > OWN_REMINDER_RECENT_MIN) return false;
    return Boolean(
      safeReadStringLS(
        `${ROUTINE_NOTIFY_PREFIX}${habitId}_${t}_${dayKey}`,
        null,
      ),
    );
  });
}

/**
 * Сповіщення з цим tag уже висить у системі (серверний push ще не закрито):
 * друге не потрібне. Браузер без `getNotifications` чи без сервіс-воркера
 * відповідає «ні», бо тоді вкладка лишається єдиним джерелом.
 */
async function alreadyPending(tag: string): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || !navigator.serviceWorker) {
      return false;
    }
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg?.active || typeof reg.getNotifications !== "function")
      return false;
    return (await reg.getNotifications({ tag })).length > 0;
  } catch {
    return false;
  }
}

async function deliver(
  title: string,
  body: string,
  storageKey: string,
): Promise<void> {
  if (await alreadyPending(storageKey)) return;
  await showReminderNotification(title, body, storageKey, {
    module: "routine",
    url: STREAK_AT_RISK_URL,
  });
}

/**
 * @param dueNowHabitIds звички, чиє власне нагадування за часом припадає на
 *   цю саму хвилину: вони вже отримали сповіщення, у зведення не дублюються
 *   (у пізнішу хвилину вікна цього набору вже немає, зведення йде повне).
 * @returns `true`, якщо сповіщення передано на показ (мітку дня поставлено).
 */
export function maybeNotifyStreakAtRisk(
  state: RoutineState,
  dayKey: string,
  hm: string,
  dueNowHabitIds: ReadonlySet<string> = new Set(),
): boolean {
  // `HH:MM` з нулями порівнюється лексикографічно: «19:59» < «20:00» ≤ «23:59».
  if (hm < STREAK_AT_RISK_HM) return false;
  if (!isStreakAtRiskAlertActive(state.prefs)) return false;

  const items = selectStreaksAtRisk(state, dayKey).filter(
    (i) =>
      !dueNowHabitIds.has(i.habitId) &&
      !ownReminderFiredRecently(state, i.habitId, dayKey, hm),
  );
  // Усе вже відмічено, серія не під загрозою або кожну звичку щойно нагадано
  // її власним сигналом: мовчимо й мітку дня НЕ ставимо, щоб пізніший тік
  // у межах вікна міг спрацювати.
  if (items.length === 0) return false;

  // Застосунок перед очима: системний банер зайвий, є вбудований вечірній
  // інсайт. Мітку НЕ ставимо: якщо вкладку сховають, сповіщення ще знадобиться.
  if (
    typeof document !== "undefined" &&
    document.visibilityState === "visible"
  ) {
    return false;
  }

  const storageKey = streakAtRiskNotifyKey(dayKey);
  if (isStreakAtRiskShown(dayKey)) return false;

  const { title, body } = streakAtRiskNotificationContent(
    items,
    getRoutineReminderPrivacy(state.prefs),
  );
  // Мітку ставимо синхронно, до асинхронної перевірки `getNotifications`:
  // наступний тік не має стартувати другу доставку; і коли сповіщення вже
  // висить від push, мітка потрібна так само.
  markStreakAtRiskShown(dayKey);
  void deliver(title, body, storageKey);
  return true;
}
