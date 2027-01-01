/**
 * Last validated: 2026-05-14
 * Status: Active
 */
import { useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { DisclosureRow } from "@shared/components/ui/DisclosureRow";
import { Select } from "@shared/components/ui/Select";
import { pluralUa, pluralWeeks } from "@sergeant/shared";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import { messages } from "@shared/i18n/uk";
import { cn } from "@shared/lib/ui/cn";
import { captureException } from "../../../core/observability/sentry";
import {
  ActiveProgramWeekLine,
  RestartProgramButton,
} from "../components/programs/ActiveProgramWeek";
import type { ProgramWeekView } from "../hooks/useTrainingProgram";
import { fmtLoose } from "../lib/numberFmt";
import { useExerciseCatalog } from "../hooks/useExerciseCatalog";
import {
  BUILTIN_PROGRAMS,
  PROGRAM_EQUIPMENT_UK,
  formatProgramExercisePlan,
  programExercisePlan,
  weekdayIndex,
  type FizrukData,
  type ProgramScheduleEntry,
  type ProgramSessionDef,
  type TrainingProgramDef,
} from "@sergeant/fizruk-domain";

type RawExerciseDef = FizrukData.RawExerciseDef;

const t = fizrukPagesMessages.programs;

/** Найлегший вибір угорі: спершу програми з меншою кількістю днів. */
const PROGRAMS_BY_DAYS = [...BUILTIN_PROGRAMS].sort((a, b) => a.days - b.days);
const DAY_OPTIONS = [...new Set(PROGRAMS_BY_DAYS.map((p) => p.days))];
const PLACE_OPTIONS = [...new Set(BUILTIN_PROGRAMS.map((p) => p.equipment))];
const LEVEL_OPTIONS = ["beginner", "intermediate"] as const;

function daysPerWeek(days: number): string {
  return `${days} ${pluralUa(days, {
    one: t.dayOne,
    few: t.dayFew,
    many: t.dayMany,
  })}`;
}

const NO_FILTERS = { days: "", place: "", level: "" };

const DAY_LABELS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Нд"];

interface ProgramsProps {
  onStartWorkout?: (
    session: ProgramSessionDef,
    prog: TrainingProgramDef,
    slot: number,
  ) => void;
  activeProgramId: string | null;
  activeProgram: TrainingProgramDef | null;
  readFailed?: boolean;
  journalPending?: boolean;
  programWeek?: ProgramWeekView | null;
  activateProgram: (id: string) => void;
  deactivateProgram: () => void;
}

export function Programs({
  readFailed = false,
  journalPending = false,
  programWeek = null,
  onStartWorkout,
  activeProgramId,
  activeProgram,
  activateProgram,
  deactivateProgram,
}: ProgramsProps) {
  const { exercises } = useExerciseCatalog();
  const [expandedProgram, setExpandedProgram] = useState<string | null>(null);

  // Monday-anchored "today" index in DEVICE-local time (ADR-0078): the
  // personal day boundary belongs to the user's own clock, not Kyiv — same
  // regime the rest of fizruk (Body, Measurements, monthly plan) already
  // uses. A Kyiv-anchored index used to disagree with the device near
  // midnight, so "Розпочати сьогодні" could open the wrong day's session.
  // `weekdayIndex()` is the canonical fizruk-domain helper (already wired
  // into the mobile Programs screen) — no local re-implementation.
  const todayDayIndex = weekdayIndex();

  const [filters, setFilters] = useState(NO_FILTERS);
  const setFilter = (key: keyof typeof NO_FILTERS, value: string) =>
    setFilters((prev) => ({ ...prev, [key]: value }));

  const matching = PROGRAMS_BY_DAYS.filter(
    (prog) =>
      (!filters.days || String(prog.days) === filters.days) &&
      (!filters.place || prog.equipment === filters.place) &&
      (!filters.level || prog.level === filters.level),
  );
  const groups = DAY_OPTIONS.map((days) => ({
    days,
    programs: matching.filter((prog) => prog.days === days),
  })).filter((group) => group.programs.length > 0);

  const startToday = (
    prog: TrainingProgramDef,
    entry: ProgramScheduleEntry,
  ) => {
    const session = prog.sessions[entry.sessionKey];
    if (!session) {
      // Розклад посилається на відсутню сесію: дрейф у BUILTIN_PROGRAMS.
      captureException(
        new Error(
          `Fizruk program "${prog.id}" schedule references missing session "${entry.sessionKey}"`,
        ),
      );
      return;
    }
    // Слот = запис розкладу, який стартуємо (П-10).
    onStartWorkout?.(session, prog, prog.schedule.indexOf(entry));
  };
  const finished = programWeek?.finished === true;
  const activeToday = finished
    ? undefined
    : activeProgram?.schedule.find((entry) => entry.day - 1 === todayDayIndex);

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-5 pt-4 page-tabbar-pad space-y-6">
        <h1 className="sr-only">{messages.fizruk.programs.title}</h1>
        {readFailed && (
          <p role="alert">{messages.fizruk.session.journalLoadFailed}</p>
        )}

        {!readFailed && activeProgram && (
          <section
            aria-label={messages.fizruk.programs.active}
            className="space-y-3 rounded-panel bg-fizruk-tint p-4 text-text"
          >
            <div>
              <p className="text-style-overline text-fizruk-tint-label">
                {messages.fizruk.programs.active}
              </p>
              <h2 className="text-style-title">{activeProgram.name}</h2>
              {programWeek && <ActiveProgramWeekLine week={programWeek} />}
              {!activeToday && !finished && (
                <p className="text-style-label">
                  {messages.fizruk.programs.restToday}
                </p>
              )}
            </div>
            {activeToday && onStartWorkout && (
              <Button
                variant="solid"
                tone="neutral"
                className="h-12 w-full text-base"
                disabled={journalPending}
                onClick={() => startToday(activeProgram, activeToday)}
              >
                {messages.fizruk.programs.startToday}
              </Button>
            )}
            <div className="-ml-2 flex flex-wrap gap-x-2">
              <Button variant="text" onClick={deactivateProgram}>
                {messages.fizruk.programs.stop}
              </Button>
              {programWeek && <RestartProgramButton week={programWeek} />}
            </div>
          </section>
        )}

        <div className="space-y-3">
          <p className="text-style-body text-text">{t.question}</p>
          <div className="flex max-w-md flex-wrap gap-2">
            <FilterSelect
              className="basis-full"
              label={t.filterDays}
              value={filters.days}
              onChange={(value) => setFilter("days", value)}
              options={DAY_OPTIONS.map((days) => [
                String(days),
                daysPerWeek(days),
              ])}
            />
            <FilterSelect
              label={t.filterPlace}
              value={filters.place}
              onChange={(value) => setFilter("place", value)}
              options={PLACE_OPTIONS.map((place) => [
                place,
                PROGRAM_EQUIPMENT_UK[place],
              ])}
            />
            <FilterSelect
              label={t.filterLevel}
              value={filters.level}
              onChange={(value) => setFilter("level", value)}
              options={LEVEL_OPTIONS.map((level) => [
                level,
                level === "intermediate" ? t.filterIntermediate : t[level],
              ])}
            />
          </div>
        </div>

        {groups.length === 0 && (
          <div>
            <p className="text-style-body text-muted">{t.empty}</p>
            <Button
              variant="text"
              className="-ml-2"
              onClick={() => setFilters(NO_FILTERS)}
            >
              {t.reset}
            </Button>
          </div>
        )}

        {groups.map((group) => (
          <section key={group.days}>
            <h2 className="text-style-label font-semibold text-muted">
              {daysPerWeek(group.days)}
            </h2>
            {group.programs.map((prog) => {
              const open = expandedProgram === prog.id;
              return (
                <DisclosureRow
                  key={prog.id}
                  title={prog.name}
                  caption={`${PROGRAM_EQUIPMENT_UK[prog.equipment]} · ${t[prog.level]} · ${prog.durationWeeks} ${pluralWeeks(prog.durationWeeks)}`}
                  open={open}
                  onToggle={() => setExpandedProgram(open ? null : prog.id)}
                >
                  {open && (
                    <>
                      <p className="text-style-label text-text">
                        {prog.description}
                      </p>
                      <WeekStrip prog={prog} todayIndex={todayDayIndex} />
                      {!readFailed && prog.id !== activeProgramId && (
                        <div className="space-y-2">
                          <Button
                            variant="solid"
                            tone="neutral"
                            className="h-12 w-full"
                            onClick={() => activateProgram(prog.id)}
                          >
                            {messages.fizruk.programs.activate}
                          </Button>
                          {activeProgram && (
                            <p className="text-style-caption text-muted">
                              {messages.fizruk.programPreview.replace.replace(
                                "{name}",
                                () => activeProgram.name,
                              )}
                            </p>
                          )}
                        </div>
                      )}
                      <ProgramDetails prog={prog} exercises={exercises} />
                    </>
                  )}
                </DisclosureRow>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<readonly [value: string, label: string]>;
  className?: string;
}) {
  return (
    <div className={cn("max-w-full flex-auto", className)}>
      <Select
        size="sm"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        className="min-h-[44px] w-full truncate text-style-label font-semibold"
      >
        <option value="">{label}</option>
        {options.map(([id, text]) => (
          <option key={id} value={id}>
            {text}
          </option>
        ))}
      </Select>
    </div>
  );
}

function WeekStrip({
  prog,
  todayIndex,
}: {
  prog: TrainingProgramDef;
  todayIndex: number;
}) {
  const training = new Set(prog.schedule.map((entry) => entry.day - 1));
  return (
    <div
      className="flex items-center gap-1.5"
      role="img"
      aria-label={`${messages.fizruk.programs.scheduleAriaPrefix} ${prog.name}: ${DAY_LABELS.filter(
        (_, i) => training.has(i),
      ).join(", ")} ${messages.fizruk.programs.scheduleAriaSuffix}`}
    >
      {DAY_LABELS.map((label, i) => (
        <div
          key={label}
          className={cn(
            "flex-1 rounded-lg py-1 text-center text-style-caption font-bold",
            // `line`, не `panelHi`: у темній panelHi майже не відрізнявся
            // від дня без тренування.
            training.has(i) ? "bg-line text-text" : "text-muted",
            i === todayIndex && "underline underline-offset-4",
          )}
        >
          {label}
        </div>
      ))}
    </div>
  );
}

function ProgramDetails({
  prog,
  exercises,
}: {
  prog: TrainingProgramDef;
  exercises: RawExerciseDef[];
}) {
  const copy = messages.fizruk.programs;
  return (
    <ul className="divide-y divide-line border-t border-line">
      {prog.schedule.map((entry: ProgramScheduleEntry) => {
        const session = prog.sessions[entry.sessionKey];
        if (!session) return null;
        const list = (session.exerciseIds || [])
          .map((exId) => exercises.find((e) => e.id === exId))
          .filter((e): e is RawExerciseDef => Boolean(e));
        return (
          <li key={`${entry.day}_${entry.sessionKey}`} className="py-3">
            <h3 className="text-style-label font-semibold text-text">
              {DAY_LABELS[entry.day - 1]}. {entry.name}
            </h3>
            <p className="text-style-caption text-muted">
              {copy.restLabel} {session.defaultRestSec}{" "}
              {messages.fizruk.secondsUnit}
              {/* Програма з власною вагою не має чого «додавати». */}
              {session.progressionKg > 0 &&
                ` · ${copy.progressionLabel} +${fmtLoose(session.progressionKg)} ${messages.fizruk.kgUnit}`}
            </p>
            {list.length > 0 ? (
              <ul className="mt-2 space-y-1">
                {list.map((ex) => (
                  <li
                    key={ex.id}
                    className="flex justify-between gap-3 text-style-label text-text"
                  >
                    <span className="min-w-0">
                      {ex.name?.uk || ex.name?.en || ex.id}
                    </span>
                    {/* План «підходи × повтори» (П-8, інженерний дефолт). */}
                    <span className="shrink-0 tabular-nums">
                      {formatProgramExercisePlan(
                        programExercisePlan(session, ex),
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-style-caption text-muted">
                {copy.missingExercises}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
