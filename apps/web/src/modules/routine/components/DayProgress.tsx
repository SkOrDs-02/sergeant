import { pluralUa } from "@sergeant/shared";
import { messages } from "@shared/i18n/uk";
import { ROUTINE_LOCAL_LOADING_TITLE } from "./RoutineEmptyGate";

export const pluralSkips = (n: number) =>
  pluralUa(n, { one: "пропуск", few: "пропуски", many: "пропусків" });

export interface DayProgressProps {
  completed: number;
  scheduled: number;
  /** Заявлені «Не зміг» за день: поза знаменником, але на виду. */
  skipped?: number;
  onClick?: () => void;
  /** База ще читається: «нічого не заплановано» було б неправдою. */
  pending?: boolean;
}

/** H: число й N сегментів, без фіксованого просвіту кільця чи ліміту звичок. */
export function DayProgress({
  completed,
  scheduled,
  skipped = 0,
  onClick,
  pending = false,
}: DayProgressProps) {
  const ratio = scheduled > 0 ? Math.min(1, completed / scheduled) : 0;
  const skipsText = skipped > 0 ? `${skipped} ${pluralSkips(skipped)}` : "";
  return (
    <button
      type="button"
      onClick={onClick}
      className="focus-ring flex min-h-11 w-full flex-col gap-3 text-left text-text"
      aria-label={
        pending && scheduled === 0
          ? ROUTINE_LOCAL_LOADING_TITLE
          : scheduled > 0
            ? messages.routine.progressAria
                .replace("{done}", String(completed))
                .replace("{total}", String(scheduled))
                .replace("{skips}", skipsText ? `, ${skipsText}` : "")
            : skipsText
              ? messages.routine.dayProgressSkipsAria.replace(
                  "{skips}",
                  skipsText,
                )
              : messages.routine.dayProgressEmptyAria
      }
    >
      <span className="flex w-full flex-wrap items-baseline justify-between gap-2">
        <span className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
          <span className="text-style-display break-all">
            {scheduled > 0 ? completed : "–"}
          </span>
          {(scheduled > 0 || skipsText) && (
            <span className="text-style-body break-words">
              {[
                scheduled > 0 &&
                  messages.routine.progressOf.replace(
                    "{total}",
                    String(scheduled),
                  ),
                skipsText,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          )}
        </span>
        <span className="text-style-label text-muted">
          {messages.routine.dayReport}
        </span>
      </span>
      {scheduled > 0 && (
        <span
          aria-hidden="true"
          className="block h-[5px] w-full bg-line/50"
          style={{
            // CSS repeats keep the DOM constant even for six-digit counts.
            maskImage:
              "linear-gradient(to right, black calc(100% - min(3px, 20%)), transparent 0)",
            maskSize: `calc(100% / ${scheduled}) 100%`,
            maskRepeat: "repeat-x",
          }}
        >
          <span
            className="block h-full bg-chart-routine"
            style={{
              // End inside the segment gap: fractional CSS pixels must not
              // paint a sliver of the next uncompleted segment.
              width:
                ratio > 0 && ratio < 1
                  ? `calc(${ratio * 100}% - 1px)`
                  : `${ratio * 100}%`,
            }}
          />
        </span>
      )}
    </button>
  );
}
