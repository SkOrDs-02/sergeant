/**
 * Status: Active
 *
 * Запис таблиці тренувань із чату однією карткою (крок 5c спеки
 * `docs/work/specs/hubchat-attachments.md`, рішення власника: одна картка
 * на файл). Кожне тренування будується тим самим `buildAttachmentWorkout`,
 * що й тренування зі скрінів, а зберігається все одним записом: власні
 * вправи, памʼять назв і тренування.
 *
 * Дубль за датою: якщо за цей день у Фізруку вже є проведене тренування,
 * тренування з таблиці пропускається. Повторне надсилання того самого
 * файлу тому нічого не подвоює.
 */
import { deviceDayKey, type AttachmentWorkoutTable } from "@sergeant/shared";
import type { Workout } from "@sergeant/fizruk-domain";
import { createChatExerciseResolver } from "./exerciseResolve";
import {
  persistFizrukCustomExercises,
  persistFizrukWorkouts,
  readFizrukWorkouts,
} from "./shared";
import { rememberExerciseAliases } from "./attachmentExerciseAliases";
import {
  AttachmentWorkoutError,
  attachmentExercisePool,
  attachmentWorkoutSpan,
  buildAttachmentWorkout,
  type AttachmentAliasPair,
} from "./attachmentWorkout";

export interface AttachmentTableResult {
  written: number;
  /** Дні, за які тренування вже було. */
  duplicates: number;
  sets: number;
}

/** Дні з проведеними тренуваннями у Фізруку. */
function busyDays(all: readonly Workout[]): Set<string> {
  const days = new Set<string>();
  for (const w of all) {
    if (w["planned"]) continue;
    days.add(deviceDayKey(new Date(w.startedAt)));
  }
  return days;
}

/** Скільки тренувань таблиці лягли б на вже зайняті дні. */
export function countTableDuplicates(
  table: AttachmentWorkoutTable,
  now: number = Date.now(),
): number {
  const days = busyDays(readFizrukWorkouts());
  return table.workouts.filter((w) => {
    try {
      return days.has(attachmentWorkoutSpan(w, now).day);
    } catch {
      return false;
    }
  }).length;
}

export function recordAttachmentWorkoutTable(
  table: AttachmentWorkoutTable,
  now: number = Date.now(),
): AttachmentTableResult {
  const all = readFizrukWorkouts();
  const days = busyDays(all);
  const pool = attachmentExercisePool();
  const resolver = createChatExerciseResolver();
  const aliasPairs: AttachmentAliasPair[] = [];
  const built: Workout[] = [];
  let duplicates = 0;
  for (const w of table.workouts) {
    if (!w.exercises.some((e) => e.sets.length > 0)) continue;
    let day: string;
    try {
      day = attachmentWorkoutSpan(w, now).day;
    } catch {
      continue; // дата в майбутньому: такого тренування ще не було
    }
    if (days.has(day)) {
      duplicates += 1;
      continue;
    }
    built.push(buildAttachmentWorkout(w, pool, resolver, aliasPairs, now));
  }
  if (built.length === 0 && duplicates === 0) {
    throw new AttachmentWorkoutError("У таблиці немає жодного підходу.");
  }
  if (built.length > 0) {
    // Власні вправи ДО тренувань: outbox отримає їх раніше за items (FK).
    persistFizrukCustomExercises(resolver.created);
    rememberExerciseAliases(aliasPairs);
    persistFizrukWorkouts(
      [...built, ...all].sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
    );
  }
  return {
    written: built.length,
    duplicates,
    sets: built.reduce(
      (n, w) => n + w.items.reduce((k, it) => k + (it.sets?.length ?? 0), 0),
      0,
    ),
  };
}
