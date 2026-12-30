/**
 * Тиждень програми для Огляду (спека
 * `docs/work/specs/fizruk-warmup-notes-program-weeks.md`, § 3).
 */
import type { TrainingProgramDef } from "@sergeant/fizruk-domain";
import { messages } from "@shared/i18n/uk";
import type { ProgramWeekHeroState } from "../components/dashboard/HeroProgramStates";
import type { ProgramWeekView } from "../hooks/useTrainingProgram";

const t = messages.fizruk.programWeek;

export function fillWeek(
  template: string,
  week: { readonly week: number; readonly weeks: number },
): string {
  return template
    .replace("{n}", String(week.week))
    .replace("{total}", String(week.weeks));
}

/** «Силовий 5×5 · тиждень 3 з 8», у легший тиждень ще й «· легший тиждень». */
export function programWeekHint(
  programName: string,
  week: ProgramWeekView | null | undefined,
): string {
  if (!week) return programName;
  const parts = [programName, fillWeek(t.inline, week)];
  if (week.lighter) parts.push(t.lighterInline);
  return parts.join(" · ");
}

/**
 * Стан hero, який важить більше за сесію дня: підсумок пройденої програми або
 * питання про легший тиждень. `doneToday`: сесію сьогодні закрито, про новий
 * тиждень спитаємо вже наступного дня.
 */
export function programWeekHeroState(
  program: TrainingProgramDef | null,
  week: ProgramWeekView | null | undefined,
  doneToday: boolean | undefined,
): ProgramWeekHeroState | null {
  if (!program || !week) return null;
  if (week.finished) {
    return { kind: "program-finished", programName: program.name, week };
  }
  if (week.offerLighter && !doneToday) {
    return { kind: "lighter-week", programName: program.name, week };
  }
  return null;
}
