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
 * Вечірній інсайт `useTodoEveningInsight` мовчить, коли це сповіщення діє,
 * щоб про одне й те саме не було двох вечірніх сигналів.
 */

import {
  ROUTINE_NOTIFY_PREFIX,
  STREAK_AT_RISK_HM,
  isStreakAtRiskAlertActive,
  selectStreaksAtRisk,
} from "@sergeant/routine-domain";
import { safeReadStringLS, safeWriteLS } from "@shared/lib/storage/storage";
import { showReminderNotification } from "@shared/hooks/useModuleReminder";
import { getRoutineReminderPrivacy } from "./reminderPrivacy";
import { streakAtRiskNotificationContent } from "./streakAtRiskCopy";
import type { RoutineState } from "./types";

/** Куди веде клік по сповіщенню. */
export const STREAK_AT_RISK_URL = "/routine/today";

export function streakAtRiskNotifyKey(dayKey: string): string {
  return `${ROUTINE_NOTIFY_PREFIX}streak_risk_${dayKey}`;
}

/**
 * @param dueNowHabitIds звички, чиє власне нагадування за часом припадає на
 *   цю саму хвилину: вони вже отримали сповіщення, у зведення не дублюються
 *   (у пізнішу хвилину вікна цього набору вже немає, зведення йде повне).
 * @returns `true`, якщо сповіщення показано.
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
    (i) => !dueNowHabitIds.has(i.habitId),
  );
  // Усе вже відмічено (або серія не під загрозою): мовчимо й мітку не ставимо.
  if (items.length === 0) return false;

  const storageKey = streakAtRiskNotifyKey(dayKey);
  if (safeReadStringLS(storageKey, null)) return false;

  const { title, body } = streakAtRiskNotificationContent(
    items,
    getRoutineReminderPrivacy(state.prefs),
  );
  void showReminderNotification(title, body, storageKey, {
    module: "routine",
    url: STREAK_AT_RISK_URL,
  });
  safeWriteLS(storageKey, "1");
  return true;
}
