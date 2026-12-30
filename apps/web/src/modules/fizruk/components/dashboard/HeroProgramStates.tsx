/**
 * Last validated: 2026-12-30
 * Status: Active
 *
 * Стани hero про тижні програми (спека
 * `docs/work/specs/fizruk-warmup-notes-program-weeks.md`, § 3).
 */
import { pluralUa, pluralWeeks } from "@sergeant/shared";
import { Button } from "@shared/components/ui/Button";
import { messages } from "@shared/i18n/uk";
import type { ProgramWeekView } from "../../hooks/useTrainingProgram";
import { fmtLoose } from "../../lib/numberFmt";
import { fillWeek } from "../../lib/programWeekText";
import { HeroShell, HeroStateLabel } from "./HeroCardStates";

const t = messages.fizruk.programWeek;

export type ProgramWeekHeroState =
  | {
      /** Настав тиждень, який можна зробити легшим, відповіді ще немає. */
      readonly kind: "lighter-week";
      readonly programName: string;
      readonly week: ProgramWeekView;
    }
  | {
      readonly kind: "program-finished";
      readonly programName: string;
      readonly week: ProgramWeekView;
    };

export function LighterWeekState({
  state,
}: {
  readonly state: Extract<ProgramWeekHeroState, { kind: "lighter-week" }>;
}) {
  const { week, programName } = state;
  const title = fillWeek(t.title, week);
  return (
    <HeroShell ariaLabel={title}>
      <div className="space-y-1">
        <HeroStateLabel>{programName}</HeroStateLabel>
        <h2 className="text-style-headline text-text">{title}</h2>
        <p className="text-style-body text-text">{t.offer}</p>
      </div>
      <div className="grid gap-2">
        <Button variant="solid" onClick={() => week.choose(true)}>
          {t.lighter}
        </Button>
        <Button
          variant="outline"
          tone="neutral"
          onClick={() => week.choose(false)}
        >
          {t.normal}
        </Button>
      </div>
    </HeroShell>
  );
}

export function ProgramFinishedState({
  state,
  onOpenPrograms,
}: {
  readonly state: Extract<ProgramWeekHeroState, { kind: "program-finished" }>;
  readonly onOpenPrograms: () => void;
}) {
  const { week, programName } = state;
  const kg = `\u202F${messages.fizruk.kgUnit}`;
  return (
    <HeroShell ariaLabel={t.finished}>
      <div className="space-y-1">
        <HeroStateLabel>{programName}</HeroStateLabel>
        <h2 className="text-style-headline text-text">{t.finished}</h2>
        <p className="text-style-label text-text">
          {`${week.weeks} ${pluralWeeks(week.weeks)} · ${week.done} ${pluralUa(week.done, t.workouts)}`}
        </p>
      </div>
      {week.changes.length > 0 && (
        <ul className="space-y-1">
          {week.changes.map((c) => (
            <li key={c.exerciseId} className="text-style-body text-text">
              <span className="font-semibold">{c.name}</span>
              {`: ${t.was} ${fmtLoose(c.fromKg)}${kg}, ${t.became} ${fmtLoose(c.toKg)}${kg}`}
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-2">
        <Button variant="solid" onClick={week.restart}>
          {t.again}
        </Button>
        <Button variant="outline" tone="neutral" onClick={onOpenPrograms}>
          {t.other}
        </Button>
      </div>
    </HeroShell>
  );
}
