/**
 * Текст сповіщення «Серія під загрозою» (одне на день, агреговане).
 *
 * Тон за стайлгайдом: без емодзі, без оклику, без залякування; дія названа
 * прямо. Режим приватності нагадувань (`reminderPrivacy.ts`) поважаємо:
 * у `minimal` назви звички немає, лишається кількість і число днів.
 */

import { pluralDays, pluralHabits } from "@sergeant/shared";
import type { StreakAtRisk } from "@sergeant/routine-domain";
import type { RoutineReminderPrivacy } from "./reminderPrivacy";

export const STREAK_AT_RISK_TITLE = "Серія під загрозою";

const CALL_TO_ACTION = "Познач сьогодні, щоб не обірвати.";

export function streakAtRiskNotificationContent(
  items: readonly StreakAtRisk[],
  privacy: RoutineReminderPrivacy,
): { title: string; body: string } {
  const longest = items.reduce((m, i) => Math.max(m, i.streakDays), 0);
  const days = `${longest} ${pluralDays(longest)}`;
  const [first] = items;
  if (items.length === 1 && first && privacy !== "minimal") {
    return {
      title: STREAK_AT_RISK_TITLE,
      body: `${first.name}: ${days} поспіль. ${CALL_TO_ACTION}`,
    };
  }
  if (items.length === 1) {
    // Приватний режим: назви немає, число днів лишається.
    return {
      title: STREAK_AT_RISK_TITLE,
      body: `Серія звички: ${days} поспіль. ${CALL_TO_ACTION}`,
    };
  }
  return {
    title: STREAK_AT_RISK_TITLE,
    body: `${items.length} ${pluralHabits(items.length)} із серіями, найдовша ${days}. ${CALL_TO_ACTION}`,
  };
}
