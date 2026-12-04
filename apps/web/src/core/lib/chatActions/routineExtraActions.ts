import {
  loadRoutineState,
  saveRoutineState,
} from "../../../modules/routine/lib/routineStorage";
import { anchoredCompletionBounds } from "../../../modules/routine/lib/dayAnchor";
import {
  SKIP_REASONS,
  applyClearHabitSkip,
  applyDeleteHabit,
  applyRestoreHabit,
  applySetCompletionNote,
  applySetHabitSkip,
  completionNoteKey,
  snapshotHabit,
  type SkipReason,
} from "@sergeant/routine-domain";
import { persistRoutineState } from "./routinePersistence";
import { habitFieldsUndo } from "./routineUndo";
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
    case "remove_reminder":
      return removeReminder((action as RemoveReminderAction).input);
    default:
      return undefined;
  }
}
