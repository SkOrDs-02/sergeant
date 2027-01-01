import { useMinuteNow } from "@shared/hooks/useMinuteNow";
import { useMemo } from "react";
import {
  habitScheduledOnDate,
  isFlexibleHabit,
  isStreakAtRiskAlertActive,
  selectStreaksAtRisk,
  weekDoneCountExcludingDate,
} from "@sergeant/routine-domain";
import { pluralHabits } from "@sergeant/shared";
import { anchoredTodayKey } from "../lib/dayAnchor";
import { useStreakAtRiskShown } from "../lib/streakAtRiskShown";
import type { RoutineState } from "../lib/types";
import type { Insight } from "@shared/lib/insights/types";

/**
 * Fires after 20:00 device-local time when 2+ habits are still pending today.
 *
 * Cutover 2026-09-01 (LOG-3, ADR-0078): the 20:00 threshold used to read
 * `getKyivDateParts().hour`, so a user abroad got the "evening" nudge at
 * their own local midday (whenever it was 20:00 in Kyiv) — the same class of
 * bug as the day-key regression. The threshold now reads the device's own
 * clock, matching `todayKey` (also device-local via `lib/dayAnchor.ts`).
 *
 * The evening gate follows the minute clock and browser resume, so it
 * updates even when the habit records themselves have not changed.
 */
export function useTodoEveningInsight(routine: RoutineState): Insight | null {
  const nowMs = useMinuteNow();
  const todayKey = anchoredTodayKey();
  // ADR-0078: "evening" is the device's own clock, not Kyiv's — matches
  // `todayKey` above.
  // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- див. коментар вище
  const deviceHour = new Date(nowMs).getHours();
  const isEvening = deviceHour >= 20;

  const pendingNames = useMemo(() => {
    if (!isEvening) return [];
    const names: string[] = [];
    for (const h of routine.habits) {
      if (h.archived) continue;
      const completions = routine.completions[h.id] ?? [];
      // Гнучка звичка («N разів на тиждень») перестає бути запланованою,
      // щойно тижневу ціль добрано — без `weekDoneCount` предикат завжди
      // істинний (`schedule.ts`), тож підказка рахувала б її «незробленою»
      // навіть коли тижневу ціль уже закрито (аудит 2026-09, PR-R4).
      const weekDoneCount = isFlexibleHabit(h)
        ? weekDoneCountExcludingDate(completions, todayKey)
        : undefined;
      if (!habitScheduledOnDate(h, todayKey, { weekDoneCount })) continue;
      if (!completions.includes(todayKey)) names.push(h.name);
    }
    return names;
  }, [isEvening, routine.habits, routine.completions, todayKey]);

  // Серія під загрозою має пріоритет, але лише коли сповіщення про неї
  // СПРАВДІ показано сьогодні (мітка дня: вкладка, серверний push через
  // воркер або клік). Самих тумблерів і дозволу замало: видимій вкладці
  // системне сповіщення не шлеться, і тоді інсайт лишається єдиним сигналом.
  const streakNotifyShown = useStreakAtRiskShown(todayKey);
  const streakAlertOwnsEvening = useMemo(
    () =>
      isEvening &&
      streakNotifyShown &&
      isStreakAtRiskAlertActive(routine.prefs) &&
      selectStreaksAtRisk(routine, todayKey).length > 0,
    [isEvening, streakNotifyShown, routine, todayKey],
  );

  return useMemo((): Insight | null => {
    if (!isEvening) return null;
    if (streakAlertOwnsEvening) return null;
    if (pendingNames.length < 2) return null;
    return {
      id: "routine-todo-evening",
      module: "routine",
      title: `${pendingNames.length} ${pluralHabits(pendingNames.length)} чекають`,
      subtitle: "Відмітити до кінця дня",
      askAiPrompt: `Вечір, а зі звичок сьогодні не відмічені: ${pendingNames.join(", ")}. Допоможи вирішити, що з цього ще реально зробити, а що перенести.`,
      action: { type: "navigate", path: `/routine?routineDay=${todayKey}` },
      showOn: "both",
    };
  }, [isEvening, streakAlertOwnsEvening, pendingNames, todayKey]);
}
