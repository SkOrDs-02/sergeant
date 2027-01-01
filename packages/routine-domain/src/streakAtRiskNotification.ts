/**
 * Текст і ключ сповіщення «Серія під загрозою» — pure, спільний для веба
 * (вкладка) і сервера (push при закритому застосунку).
 *
 * AI-CONTEXT: один текст і один ключ на обидва шляхи, щоб вони не розійшлись.
 * Ключ `routine_notify_streak_risk_<день пристрою>` є і `Notification.tag`
 * вкладки, і `tag` push-пейлоаду, і `dedup_key` у `push_reminder_log`: так ОС
 * склеює вкладочне сповіщення з push (другий банер заміщує перший), а сервер
 * не шле двічі за добу.
 *
 * Тон за стайлгайдом: без емодзі, без оклику, без залякування; дія названа
 * прямо. Режим приватності нагадувань `minimal`: назви звички немає,
 * лишається кількість і число днів.
 */

import { habitReminderPath, pluralDays, pluralHabits } from "@sergeant/shared";

import { ROUTINE_NOTIFY_PREFIX } from "./reminders.js";
import type { StreakAtRisk } from "./streakAtRisk.js";

export const STREAK_AT_RISK_TITLE = "Серія під загрозою";

/** Куди веде клік по сповіщенню (вкладка й push). */
export function streakAtRiskPath(
  day: string,
  items: readonly Pick<StreakAtRisk, "habitId">[],
) {
  return habitReminderPath(
    day,
    items.length === 1 ? items[0]?.habitId : undefined,
  );
}

/** Режим приватності нагадувань (`routineReminderPrivacy`). */
export type StreakAtRiskPrivacy = "full" | "minimal";

const CALL_TO_ACTION = "Познач сьогодні, щоб не обірвати.";

/** Ключ дедупу/мітка сповіщення на день ПРИСТРОЮ (`YYYY-MM-DD`). */
export function streakAtRiskNotifyKey(dayKey: string): string {
  return `${ROUTINE_NOTIFY_PREFIX}streak_risk_${dayKey}`;
}

export function streakAtRiskNotificationContent(
  items: readonly Pick<StreakAtRisk, "name" | "streakDays">[],
  privacy: StreakAtRiskPrivacy,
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
