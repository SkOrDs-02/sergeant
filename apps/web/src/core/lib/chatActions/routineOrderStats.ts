/**
 * Status: Active
 *
 * Тули Рутини `reorder_habits` і `habit_stats`, винесені з `routineActions.ts`
 * (Hard Rule #18: ≤600 рядків). Логіка та сама, що була в `switch`.
 */
import {
  loadRoutineState,
  saveRoutineState,
} from "../../../modules/routine/lib/routineStorage";
import {
  applySetHabitOrder,
  dateKeyMinusDays,
  flexibleStreakBreakdown,
  habitCompletionRate,
  habitScheduledOnDate,
  isFlexibleHabit,
  longestStreakForHabit,
  reconcileHabitOrder,
  roundedCompletionCounts,
  streakForHabit,
} from "@sergeant/routine-domain";
import { deviceDayKey, formatNumberUk } from "@sergeant/shared";
import { persistRoutineState } from "./routinePersistence";
import { normalizeHabitId } from "./routineActions.helpers";
import type {
  HabitStatsAction,
  ReorderHabitsAction,
  ChatActionResult,
} from "./types";

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

/**
 * `reorder_habits`: порядок живе в `habitOrder`, а не в порядку масиву
 * `habits`, тож пишемо його доменним редʼюсером `applySetHabitOrder`.
 * Невідомі й заархівовані id ігноруємо (порядок задається лише для
 * активних), решта звичок лишається після названих у попередньому порядку.
 */
export function reorderHabitsAction(
  input: ReorderHabitsAction["input"],
): ChatActionResult {
  const habitIds = input?.habit_ids;
  if (!Array.isArray(habitIds) || habitIds.length === 0)
    return "Потрібен масив habit_ids.";
  const state = loadRoutineState();
  const activeIds = state.habits.filter((h) => !h.archived).map((h) => h.id);
  const active = new Set(activeIds);
  const requested: string[] = [];
  let unknown = 0;
  for (const raw of habitIds) {
    const id = normalizeHabitId(raw);
    if (!active.has(id)) {
      unknown += 1;
      continue;
    }
    if (!requested.includes(id)) requested.push(id);
  }
  const unknownNote =
    unknown > 0 ? ` Не знайшов серед активних звичок: ${unknown}.` : "";
  if (requested.length === 0) {
    return `Жодного id не знайдено серед активних звичок, порядок не змінено.${unknownNote}`;
  }
  const before = reconcileHabitOrder(activeIds, state.habitOrder || []);
  // Решта звичок іде після названих у ПОПЕРЕДНЬОМУ порядку (`habitOrder`), а
  // не в порядку масиву `habits`: інакше неповний список мовчки перемішував
  // решту.
  const next = applySetHabitOrder(state, [
    ...requested,
    ...before.filter((id) => !requested.includes(id)),
  ]);
  const after = next.habitOrder || [];
  const moved = after
    .filter((id) => active.has(id))
    .filter((id, i) => before[i] !== id).length;
  if (moved === 0) {
    return `Порядок уже такий, як просили, нічого не змінено.${unknownNote}`;
  }
  const confirm = persistRoutineState(next);
  return {
    result: `Порядок звичок оновлено (змінили місце: ${moved}).${unknownNote}`,
    confirm,
    undo: () => {
      const cur = loadRoutineState();
      // Хтось уже переставив після нас: його порядок свідоміший за наш старий.
      if (!sameOrder(cur.habitOrder || [], after)) return;
      saveRoutineState({ ...cur, habitOrder: state.habitOrder || [] });
    },
  };
}

export function habitStatsAction(input: HabitStatsAction["input"]): string {
  const { habit_id, period_days } = input;
  const id = normalizeHabitId(habit_id);
  if (!id) return "Потрібен habit_id.";
  const days = Number(period_days) || 30;
  const state = loadRoutineState();
  const habit = state.habits.find((h) => h.id === id);
  if (!habit) return `Звичку не знайдено (id:${id}).`;
  // LOG-1 (`docs/work/specs/audits/2026-09-01-product-audit/findings.md`)
  // — той самий гнучкий стрік і той самий per-habit rate, що рахує UI
  // (`flexStreak.ts`/`streaks.ts`), а не третя жорстка реалізація, яка
  // обнуляла серію на першому пропущеному дні незалежно від паузи,
  // пропуску з причиною чи розкладу «3/тиждень».
  const completionsForHabit = state.completions[id];
  const skipsForHabit = state.skips?.[id];
  // ADR-0078: відмітки лежать під ключами пристрою, тож і вікно теж.
  const todayKey = deviceDayKey();
  const startKey = dateKeyMinusDays(todayKey, days - 1);
  // П-18 (А): день «не зміг» поза знаменником, як у картці звички.
  const exact = habitCompletionRate(
    habit,
    completionsForHabit,
    startKey,
    todayKey,
    { skips: skipsForHabit, pausedFrom: todayKey },
  );
  const pct =
    exact.scheduled > 0
      ? Math.round((exact.completed / exact.scheduled) * 100)
      : 0;
  // Лічильник цілий, відсоток із точних значень (v27, гнучкі звички).
  const { completed, scheduled } = roundedCompletionCounts(
    exact.completed,
    exact.scheduled,
  );
  // Гнучка звичка («N разів на тиждень») міряється тижнями (доменне
  // правило картки звички), решта звичок: поденний гнучкий стрік.
  const isFlex = isFlexibleHabit(habit);
  const currentStreak = isFlex
    ? streakForHabit(habit, completionsForHabit, todayKey, { skipsForHabit })
    : flexibleStreakBreakdown(habit, completionsForHabit, todayKey, {
        skipsForHabit,
      }).days;
  // Одне правило з `currentStreak` вище (FULL-20261126-ROUTINE-1).
  const maxStreak = longestStreakForHabit(
    habit,
    completionsForHabit,
    todayKey,
    {
      skipsForHabit,
    },
  );
  const streakUnit = isFlex ? "тижнів поспіль" : "днів";
  const missedDates: string[] = [];
  // Для гнучкої звички «пропущеного дня» немає: вона не називає днів, тож
  // цикл її пропускає (`!isFlex`). Це ж причина, чому `habitScheduledOnDate`
  // нижче безпечно кликати без `weekDoneCount`: він потрібен лише гнучкому
  // розкладу (пін-тест `logic-22` у `routineActions.test.ts`).
  for (let i = 0; !isFlex && i < days && missedDates.length < 5; i++) {
    const dk = dateKeyMinusDays(todayKey, i);
    if (!habitScheduledOnDate(habit, dk)) continue;
    const done =
      Array.isArray(completionsForHabit) && completionsForHabit.includes(dk);
    if (done || skipsForHabit?.[dk]) continue;
    missedDates.push(dk);
  }
  const parts: string[] = [
    // Без гліфа: у полі лежить icon-slug, і «droplet Пити воду» в
    // тексті чату виглядало б як помилка рендера.
    `Статистика "${habit.name || id}" за ${days} днів:`,
    // Гнучка звичка: лише відсоток (дробовий знаменник, рішення 2026-11-29).
    isFlex
      ? `Виконано: ${formatNumberUk(pct)}%`
      : `Виконано: ${completed}/${scheduled} (${formatNumberUk(pct)}%)`,
    `Поточна серія: ${currentStreak} ${streakUnit}`,
    `Макс. серія: ${maxStreak} ${streakUnit}`,
  ];
  if (missedDates.length > 0) {
    parts.push(`Останні пропуски: ${missedDates.join(", ")}`);
  }
  return parts.join("\n");
}
