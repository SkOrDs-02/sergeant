import {
  loadRoutineState,
  saveRoutineState,
} from "../../../modules/routine/lib/routineStorage";
import { anchoredCompletionBounds } from "../../../modules/routine/lib/dayAnchor";
import {
  SKIP_REASONS,
  applyToggleHabitCompletion,
  habitScheduledOnDate,
  isFlexibleHabit,
  applyClearHabitSkip,
  applyDeleteHabit,
  applyRestoreHabit,
  applySetCompletionNote,
  applySetHabitSkip,
  completionNoteKey,
  snapshotHabit,
  type SkipReason,
} from "@sergeant/routine-domain";
import type { RoutineState } from "@sergeant/routine-domain";
import { persistRoutineState } from "./routinePersistence";
import { habitFieldsUndo } from "./routineUndo";
import { undoChatCheckIn } from "./routineCheckInUndo";
import { afterChatCheckIn } from "../../../modules/routine/lib/habitCheckIn";
import {
  isDateKey,
  normalizeHabitId,
  normalizeTimeOfDay,
} from "./routineActions.helpers";
import type {
  AddHabitNoteAction,
  ChatAction,
  ChatActionResult,
  DeleteHabitAction,
  RemoveReminderAction,
  SkipHabitAction,
} from "./types";

/**
 * Другорядні мутації Рутини: видалення звички, «не зміг», нотатка до дня,
 * зняття нагадування. Винесено з `routineActions.ts` (Hard Rule #18);
 * викликається з його `default`-гілки. Межа доби — годинник пристрою
 * (ADR-0078), як і в решті виконавців Рутини.
 */

const NOTE_MAX_LEN = 500;

function findHabit(rawId: unknown) {
  const id = normalizeHabitId(rawId);
  if (!id) return { error: "Потрібен habit_id." } as const;
  const state = loadRoutineState();
  const habit = state.habits.find((h) => h.id === id);
  if (!habit) return { error: `Звичку не знайдено (id:${id}).` } as const;
  return { id, state, habit } as const;
}

/** День з інпуту: без значення — сьогодні пристрою; майбутнє відхиляється. */
function resolveDay(raw: unknown): { day: string } | { error: string } {
  const today = anchoredCompletionBounds().todayKey;
  if (raw == null || String(raw).trim() === "") return { day: today };
  const d = String(raw).trim();
  if (!isDateKey(d)) return { error: "Дата має бути у форматі YYYY-MM-DD." };
  if (d > today) return { error: "Не можу працювати з майбутнім днем." };
  return { day: d };
}

export function deleteHabit(
  input: DeleteHabitAction["input"],
): ChatActionResult {
  const found = findHabit(input?.habit_id);
  if ("error" in found) return found.error;
  const { id, state, habit } = found;
  const snapshot = snapshotHabit(state, id);
  const next = applyDeleteHabit(state, id);
  if (next === state) return `Звичку не знайдено (id:${id}).`;
  const confirm = persistRoutineState(next);
  const marks = snapshot?.completions.length ?? 0;
  return {
    result: `Звичку "${habit.name || id}" видалено разом з історією (відміток: ${marks})`,
    confirm,
    // Знімок містить відмітки, нотатки, «не зміг» і місце в порядку:
    // `applyRestoreHabit` ідемпотентний, коли звичка вже є.
    undo: () => {
      saveRoutineState(applyRestoreHabit(loadRoutineState(), snapshot));
    },
  };
}

export function skipHabit(input: SkipHabitAction["input"]): ChatActionResult {
  const found = findHabit(input?.habit_id);
  if ("error" in found) return found.error;
  const { id, state, habit } = found;
  const resolved = resolveDay(input.date);
  if ("error" in resolved) return resolved.error;
  const { day } = resolved;
  const label = habit.name || id;
  const prevSkip = state.skips?.[id]?.[day];
  const wasDone = (state.completions[id] ?? []).includes(day);

  let next;
  if (input.clear === true) {
    next = applyClearHabitSkip(state, id, day);
    if (next === state)
      return `Немає позначки «не зміг» для "${label}" на ${day}.`;
  } else {
    const reason: SkipReason = SKIP_REASONS.includes(input.reason as SkipReason)
      ? (input.reason as SkipReason)
      : "other";
    next = applySetHabitSkip(state, id, day, reason, undefined, {
      todayKey: anchoredCompletionBounds().todayKey,
    });
    if (next === state) {
      return `Не можу позначити «не зміг» для "${label}" на ${day}: день не запланований або майбутній.`;
    }
  }
  const confirm = persistRoutineState(next);
  return {
    result:
      input.clear === true
        ? `Позначку «не зміг» для "${label}" на ${day} знято`
        : `Звичку "${label}" позначено «не зміг» на ${day}${wasDone ? " (відмітку виконання знято)" : ""}`,
    confirm,
    // Повертаємо лише ключ цього дня: решту історії звички undo не чіпає.
    undo: () => {
      const cur = loadRoutineState();
      const skips = { ...(cur.skips ?? {}) };
      const forHabit = { ...(skips[id] ?? {}) };
      if (prevSkip) forHabit[day] = prevSkip;
      else delete forHabit[day];
      if (Object.keys(forHabit).length > 0) skips[id] = forHabit;
      else delete skips[id];
      const done = new Set(cur.completions[id] ?? []);
      if (wasDone) done.add(day);
      saveRoutineState({
        ...cur,
        skips,
        completions: { ...cur.completions, [id]: [...done].sort() },
      });
    },
  };
}

export function addHabitNote(
  input: AddHabitNoteAction["input"],
): ChatActionResult {
  const found = findHabit(input?.habit_id);
  if ("error" in found) return found.error;
  const { id, state, habit } = found;
  const resolved = resolveDay(input.date);
  if ("error" in resolved) return resolved.error;
  const { day } = resolved;
  const text = String(input.note ?? "").trim();
  if (!text) return "Потрібен текст нотатки.";
  const key = completionNoteKey(id, day);
  const prevNote = state.completionNotes?.[key] ?? "";
  const next = applySetCompletionNote(state, id, day, text);
  if (next === state)
    return `Нотатку не збережено: звичку не знайдено (id:${id}).`;
  const confirm = persistRoutineState(next);
  const cut =
    text.length > NOTE_MAX_LEN ? ` (обрізано до ${NOTE_MAX_LEN} символів)` : "";
  return {
    result: `Нотатку до "${habit.name || id}" на ${day} збережено${cut}`,
    confirm,
    undo: () => {
      saveRoutineState(
        applySetCompletionNote(loadRoutineState(), id, day, prevNote),
      );
    },
  };
}

export function removeReminder(
  input: RemoveReminderAction["input"],
): ChatActionResult {
  const found = findHabit(input?.habit_id);
  if ("error" in found) return found.error;
  const { id, state, habit } = found;
  const time = normalizeTimeOfDay(input.time);
  if (!time) return "Час має бути у форматі HH:MM, від 00:00 до 23:59.";
  const reminders = Array.isArray(habit.reminderTimes)
    ? habit.reminderTimes
    : [];
  if (!reminders.includes(time)) {
    const have = reminders.length > 0 ? ` Є: ${reminders.join(", ")}.` : "";
    return `Немає нагадування ${time} для "${habit.name || id}".${have}`;
  }
  const updated = {
    ...habit,
    reminderTimes: reminders.filter((t) => t !== time),
  };
  const next = {
    ...state,
    habits: state.habits.map((h) => (h.id === id ? updated : h)),
  };
  const confirm = persistRoutineState(next);
  return {
    result: `Нагадування ${time} прибрано з "${habit.name || id}"`,
    confirm,
    undo: habitFieldsUndo(id, habit, updated, ["reminderTimes"]),
  };
}

/**
 * «Познач усе на сьогодні»: усі заплановані на сьогодні (день пристрою,
 * ADR-0078) і ще не виконані звички за один виклик. Гнучкі («N разів на
 * тиждень») і лічильники без дня-цілі не чіпаємо, а день «не зміг» не
 * перетираємо: це рішення людини, а не пропуск.
 */
export function markAllHabitsDone(): ChatActionResult {
  const bounds = anchoredCompletionBounds();
  const today = bounds.todayKey;
  const initial = loadRoutineState();
  const marked: { id: string; name: string }[] = [];
  const kept: string[] = [];
  const left: string[] = [];
  const afterStep: Array<[RoutineState, RoutineState, string]> = [];
  let state = initial;
  let alreadyDone = 0;
  for (const habit of initial.habits) {
    if (!habitScheduledOnDate(habit, today, { pausedFrom: today })) continue;
    const label = habit.name || habit.id;
    if (isFlexibleHabit(habit) || (habit.countTarget ?? 0) > 0) {
      left.push(label);
      continue;
    }
    if (initial.completions[habit.id]?.includes(today)) {
      alreadyDone += 1;
      continue;
    }
    if (initial.skips?.[habit.id]?.[today]) {
      kept.push(label);
      continue;
    }
    const next = applyToggleHabitCompletion(state, habit.id, today, bounds);
    if (next === state) continue;
    afterStep.push([state, next, habit.id]);
    state = next;
    marked.push({ id: habit.id, name: label });
  }
  if (marked.length === 0) {
    const tail = left.length
      ? ` Не чіпав (гнучкі чи лічильники): ${left.join(", ")}.`
      : "";
    return alreadyDone > 0 || kept.length > 0
      ? `На сьогодні (${today}) нових відміток немає: усе заплановане вже виконано чи позначено «не зміг».${tail}`
      : `На сьогодні (${today}) немає запланованих звичок для відмітки.${tail}`;
  }
  const confirm = persistRoutineState(state);
  for (const [before, after, id] of afterStep) {
    afterChatCheckIn(before, after, id, today);
  }
  const parts = [
    `Відмічено ${marked.length} (${today}): ${marked.map((m) => m.name).join(", ")}`,
  ];
  if (alreadyDone > 0) parts.push(`уже були виконані: ${alreadyDone}`);
  if (kept.length > 0) parts.push(`«не зміг» не чіпав: ${kept.join(", ")}`);
  if (left.length > 0)
    parts.push(`гнучкі чи лічильники пропущено: ${left.join(", ")}`);
  return {
    result: parts.join(". "),
    confirm,
    undo: () => {
      for (const m of [...marked].reverse())
        undoChatCheckIn(m.id, today, undefined);
    },
  };
}

export function handleRoutineExtraAction(
  action: ChatAction,
): ChatActionResult | undefined {
  switch (action.name) {
    case "delete_habit":
      return deleteHabit((action as DeleteHabitAction).input);
    case "skip_habit":
      return skipHabit((action as SkipHabitAction).input);
    case "add_habit_note":
      return addHabitNote((action as AddHabitNoteAction).input);
    case "mark_all_habits_done":
      return markAllHabitsDone();
    case "remove_reminder":
      return removeReminder((action as RemoveReminderAction).input);
    default:
      return undefined;
  }
}
