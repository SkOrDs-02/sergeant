/**
 * Status: Active
 *
 * Памʼять зіставлень назв вправ зі скрінів (спека
 * `docs/work/specs/hubchat-attachments.md`, PR-3; таблиця
 * `fizruk_exercise_aliases`, міграція 185). Ключ — назва з чужого
 * застосунку в нижньому регістрі, зі згорнутими апострофами й стиснутими
 * пробілами; значення — id вправи, з якою людина записала тренування.
 * Наступна картка з тією ж назвою бере вправу з памʼяті, а не з моделі.
 */
import { foldApostrophes, type AttachmentWorkout } from "@sergeant/shared";
import { triggerFizrukDualWrite } from "../../../../modules/fizruk/lib/sqliteWriter/index";
import {
  EMPTY_FIZRUK_DUAL_WRITE_STATE,
  extractExerciseAliasSnapshots,
  peekFizrukDualWriteState,
} from "../../../../modules/fizruk/lib/fizrukDualWriteState";
import { getCachedFizrukSqliteState } from "../../../../modules/fizruk/lib/sqliteReader";
import { CREATE_ATTACHMENT_EXERCISE } from "./exerciseResolve";

const ALIAS_KEY_MAX = 200;

export function exerciseAliasKey(name: string): string {
  return foldApostrophes(name.toLowerCase())
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, ALIAS_KEY_MAX);
}

function currentAliases(): Readonly<Record<string, string>> {
  const cache = getCachedFizrukSqliteState();
  return cache.refreshedAt === null ? {} : (cache.exerciseAliases ?? {});
}

/**
 * Підставляє вправу з памʼяті там, де вона є і ще існує в каталозі:
 * зіставлення людини важить більше за здогад моделі.
 */
export function withExerciseAliases(
  w: AttachmentWorkout,
  knownIds: ReadonlySet<string>,
): AttachmentWorkout {
  const aliases = currentAliases();
  let changed = false;
  const exercises = w.exercises.map((candidate) => {
    // Тільки редактор може явно позначити створення нової вправи.
    const ex =
      candidate.catalogId === CREATE_ATTACHMENT_EXERCISE
        ? { ...candidate, catalogId: null, matchConfidence: 0 }
        : candidate;
    if (ex !== candidate) changed = true;
    const id = aliases[exerciseAliasKey(ex.nameSource)];
    if (!id || !knownIds.has(id) || ex.catalogId === id) return ex;
    changed = true;
    return { ...ex, catalogId: id, matchConfidence: 1 };
  });
  return changed ? { ...w, exercises } : w;
}

/** Запамʼятовує пари «назва зі скріна → вправа» після запису. */
export function rememberExerciseAliases(
  pairs: ReadonlyArray<{
    readonly nameSource: string;
    readonly exerciseId: string;
  }>,
): void {
  const next: Record<string, string> = { ...currentAliases() };
  let changed = false;
  for (const { nameSource, exerciseId } of pairs) {
    const key = exerciseAliasKey(nameSource);
    if (!key || !exerciseId || next[key] === exerciseId) continue;
    next[key] = exerciseId;
    changed = true;
  }
  if (!changed) return;
  const prev = peekFizrukDualWriteState() ?? EMPTY_FIZRUK_DUAL_WRITE_STATE;
  try {
    triggerFizrukDualWrite(prev, {
      ...prev,
      exerciseAliases: extractExerciseAliasSnapshots(next),
    });
  } catch {
    /* trigger is fire-and-forget — never propagate */
  }
}
