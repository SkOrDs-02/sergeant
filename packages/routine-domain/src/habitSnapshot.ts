/**
 * Видалення звички, знімок для undo і відновлення — чисті редьюсери.
 *
 * Винесено з `reducers.ts` (Hard Rule #18, ліміт 600 рядків); `reducers.ts`
 * реекспортує ці символи, тож публічні імпорти не змінюються.
 *
 * Інваріант: усе, що належить звичці (відмітки, нотатки, «не зміг», кроки
 * лічильника), видаляється разом із нею і повертається разом із нею.
 */

import { normalizeHabit } from "./storage.js";
import type { Habit, HabitSkip, RoutineState } from "./types.js";

/** Копія мапи без ключа `id` (вхід не мутується). */
function withoutKey<T>(
  map: Record<string, T> | undefined,
  id: string,
): Record<string, T> | undefined {
  if (!map || !(id in map)) return map;
  const copy = { ...map };
  delete copy[id];
  return copy;
}

export function applyDeleteHabit(
  state: RoutineState,
  id: string,
): RoutineState {
  if (!state.habits.some((h) => h.id === id)) return state;
  const completions = { ...state.completions };
  delete completions[id];
  const notes = { ...(state.completionNotes || {}) };
  const prefix = `${id}__`;
  for (const k of Object.keys(notes)) {
    if (k.startsWith(prefix)) delete notes[k];
  }
  // Без цього `skips[id]` і `counts[id]` лишались сиротами: вони їдуть у
  // синк і воскресають, якщо id колись збігся б (undo, повторний імпорт).
  const skips = withoutKey(state.skips, id);
  const counts = withoutKey(state.counts, id);
  const prefs = { ...state.prefs };
  delete prefs[`habitCue:${id}`];
  return {
    ...state,
    prefs,
    habits: state.habits.filter((h) => h.id !== id),
    completions,
    completionNotes: notes,
    ...(skips !== undefined ? { skips } : {}),
    ...(counts !== undefined ? { counts } : {}),
    habitOrder: (state.habitOrder || []).filter((x) => x !== id),
  };
}

export interface HabitSnapshot {
  cue?: string;
  habit: Habit;
  completions: string[];
  notes: Record<string, string>;
  orderIndex: number;
  /** `dateKey → «не зміг»`. Необовʼязкове: старі знімки його не мають. */
  skips?: Record<string, HabitSkip> | undefined;
  /** `dateKey → крок лічильника`. Необовʼязкове з тієї ж причини. */
  counts?: Record<string, number> | undefined;
}

/**
 * Повний знімок стану звички для undo-toast.
 */
export function snapshotHabit(
  state: RoutineState,
  id: string,
): HabitSnapshot | null {
  const habit = state.habits.find((h) => h.id === id);
  if (!habit) return null;
  const completions = Array.isArray(state.completions?.[id])
    ? [...state.completions[id]]
    : [];
  const notes: Record<string, string> = {};
  const prefix = `${id}__`;
  const rawNotes = state.completionNotes || {};
  for (const [k, v] of Object.entries(rawNotes)) {
    if (k.startsWith(prefix)) notes[k] = v;
  }
  const order = Array.isArray(state.habitOrder) ? state.habitOrder : [];
  const orderIndex = order.indexOf(id);
  const skips = state.skips?.[id];
  const counts = state.counts?.[id];
  const cue = state.prefs[`habitCue:${id}`];
  return {
    habit,
    ...(typeof cue === "string" && cue ? { cue } : {}),
    completions,
    notes,
    orderIndex,
    ...(skips && Object.keys(skips).length > 0 ? { skips: { ...skips } } : {}),
    ...(counts && Object.keys(counts).length > 0
      ? { counts: { ...counts } }
      : {}),
  };
}

/**
 * Відновити звичку зі знімка. Ідемпотентно: якщо звичка з таким id
 * вже існує, повертаємо state без змін.
 */
export function applyRestoreHabit(
  state: RoutineState,
  snapshot: HabitSnapshot | null | undefined,
): RoutineState {
  if (!snapshot || !snapshot.habit || !snapshot.habit.id) return state;
  const { habit, completions, notes, orderIndex, skips, counts } = snapshot;
  if (state.habits.some((h) => h.id === habit.id)) return state;
  const nextCompletions = { ...state.completions };
  if (Array.isArray(completions) && completions.length) {
    nextCompletions[habit.id] = [...completions];
  }
  const nextNotes = { ...(state.completionNotes || {}), ...(notes || {}) };
  const existingOrder = (state.habitOrder || []).filter((x) => x !== habit.id);
  const insertAt =
    typeof orderIndex === "number" && orderIndex >= 0
      ? Math.min(orderIndex, existingOrder.length)
      : existingOrder.length;
  const nextOrder = [
    ...existingOrder.slice(0, insertAt),
    habit.id,
    ...existingOrder.slice(insertAt),
  ];
  const nextSkips =
    skips && Object.keys(skips).length > 0
      ? { ...(state.skips || {}), [habit.id]: { ...skips } }
      : undefined;
  const nextCounts =
    counts && Object.keys(counts).length > 0
      ? { ...(state.counts || {}), [habit.id]: { ...counts } }
      : undefined;
  return {
    ...state,
    habits: [...state.habits, normalizeHabit(habit)],
    ...(snapshot.cue
      ? { prefs: { ...state.prefs, [`habitCue:${habit.id}`]: snapshot.cue } }
      : {}),
    completions: nextCompletions,
    completionNotes: nextNotes,
    ...(nextSkips ? { skips: nextSkips } : {}),
    ...(nextCounts ? { counts: nextCounts } : {}),
    habitOrder: nextOrder,
  };
}
