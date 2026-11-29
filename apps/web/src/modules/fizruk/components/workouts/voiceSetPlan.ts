/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Чиста логіка голосового вводу підходу (силова вправа): з розпізнаної фрази
 * та поточних рядків рахує нові рядки або причину відмови. Винесено з
 * `WorkoutItemCard`, щоб картка лишилась під ліміт 600 рядків (Hard Rule #18).
 *
 * AI-DANGER: голос починає відпочинок і пише зарахований підхід, тож фраза без
 * повторів («80 кг», «три підходи») НЕ є підходом: раніше вона давала 80×0 чи
 * 0×0 з `done: true` і запускала таймер (аудит UI сесії тренування 2026-11-29).
 */
import type { WorkoutSet } from "@sergeant/fizruk-domain";

/** Стеля підходів із однієї фрази: захист від хибного розпізнавання «100 підходів». */
export const VOICE_MAX_SETS = 10;

export interface VoiceParsed {
  weight: number | null;
  reps: number | null;
  sets: number | null;
}

export type VoiceSetPlan =
  | { ok: false }
  | {
      ok: true;
      /** Повний новий масив підходів вправи. */
      sets: WorkoutSet[];
      /** Скільки рядків додано в кінець (для ключів рядків у картці). */
      appended: number;
    };

/** Порожній плановий рядок: повторів немає, а прапорець не «зроблено». */
function isEmptyPlannedRow(s: WorkoutSet): boolean {
  return !(Number(s.reps) > 0) && s.done !== true;
}

export function planVoiceSets(
  parsed: VoiceParsed,
  current: readonly WorkoutSet[],
  isRetro: boolean,
): VoiceSetPlan {
  const reps = Number(parsed.reps);
  if (!Number.isFinite(reps) || reps <= 0) return { ok: false };
  const wantedRaw = Number(parsed.sets);
  const count =
    Number.isFinite(wantedRaw) && wantedRaw >= 1
      ? Math.min(Math.floor(wantedRaw), VOICE_MAX_SETS)
      : 1;
  const next = [...current];
  let appended = 0;
  for (let n = 0; n < count; n += 1) {
    const emptyIdx = next.findIndex(isEmptyPlannedRow);
    const base = emptyIdx === -1 ? null : next[emptyIdx];
    const weightKg = parsed.weight ?? (Number(base?.weightKg) || 0);
    const filled: WorkoutSet = {
      ...(base ?? {}),
      weightKg,
      reps,
      ...(isRetro ? {} : { done: true }),
    };
    if (emptyIdx === -1) {
      next.push(filled);
      appended += 1;
    } else {
      next[emptyIdx] = filled;
    }
  }
  return { ok: true, sets: next, appended };
}
