// Читання шаблонів, програм і травм Фізрука для чату (L15 аудиту
// 2026-12-03). Віддає id, які потрібні `start_workout` (template_id),
// `mark_injury` (injury_id) і `save_workout_template`.
import { BUILTIN_PROGRAMS, FizrukData } from "@sergeant/fizruk-domain";
import { getCachedFizrukSqliteState } from "../../../../modules/fizruk/lib/sqliteReader";
import { siteLabel } from "./injuries";
import { readFizrukInjuries, readFizrukTemplates } from "./shared";
import type { ChatActionResult, ListFizrukItemsAction } from "../types";

const KINDS = ["templates", "programs", "injuries"] as const;
const CAP = 20;

export function listFizrukItems(
  action: ListFizrukItemsAction,
): ChatActionResult {
  const kind = String(action.input?.kind ?? "").trim();
  if (!(KINDS as readonly string[]).includes(kind)) {
    return `Потрібен kind: ${KINDS.join(", ")}.`;
  }
  const cache = getCachedFizrukSqliteState();
  if (cache.refreshedAt === null) {
    return "Дані Фізрука ще завантажуються, спробуй за кілька секунд.";
  }

  if (kind === "templates") {
    const templates = readFizrukTemplates();
    if (templates.length === 0) return "Шаблонів тренувань немає.";
    const catalog = new Map(
      FizrukData.mergeExerciseCatalog(
        cache.customExercises,
        FizrukData.EXERCISES,
      ).map((ex) => [ex.id, ex.name?.uk || ex.name?.en || ex.id]),
    );
    const rows = templates.slice(0, CAP).map((t) => {
      const names = t.exerciseIds
        .slice(0, 6)
        .map((id) => catalog.get(id) ?? id)
        .join(", ");
      const more = t.exerciseIds.length > 6 ? "…" : "";
      return `${t.name} (id:${t.id}) · ${t.exerciseIds.length} вправ: ${names}${more}`;
    });
    const tail =
      templates.length > rows.length
        ? ` (показано ${rows.length} з ${templates.length})`
        : "";
    return `Шаблони: ${rows.join("; ")}${tail}`;
  }

  if (kind === "programs") {
    const activeId = cache.programs?.activeProgramId ?? null;
    const rows = BUILTIN_PROGRAMS.map(
      (p) =>
        `${p.name} (id:${p.id}) · ${p.days} дн/тиждень, ${p.durationWeeks} тиж.${p.id === activeId ? " · активна" : ""}`,
    );
    return `Програми: ${rows.join("; ")}. (для моделі: чат лише показує програми; запускати чи міняти активну можна в Фізруку, а тренування за шаблоном стартує start_workout із template_id)`;
  }

  const injuries = readFizrukInjuries();
  if (injuries.length === 0) return "Позначок травм немає.";
  const active = injuries.filter((r) => r.clearedAt === null);
  const cleared = injuries.filter((r) => r.clearedAt !== null).slice(0, 5);
  const line = (r: (typeof injuries)[number]) =>
    `${siteLabel(r.site)} (id:${r.id})${r.note ? ` · ${r.note}` : ""}`;
  const parts = [
    active.length > 0
      ? `Активні травми: ${active.map(line).join("; ")}`
      : "Активних травм немає",
  ];
  if (cleared.length > 0) {
    parts.push(`Зняті нещодавно: ${cleared.map(line).join("; ")}`);
  }
  return parts.join(". ");
}
