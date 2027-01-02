/** @status Active */
import { useEffect, useRef, useState } from "react";
import { formatDayKeyUk } from "@shared/lib/time/dayKeyLabel";
import { shiftDayKey } from "./digestCorrelations";
import { isEveMetric } from "./metricModules";
import type {
  CrossModuleLinkDay,
  CrossModuleLinkPole,
} from "./CrossModuleLinkCard";

/** День, де лежить сам запис: «напередодні» записано на добу раніше. */
function recordedOn(pole: CrossModuleLinkPole, day: string): string {
  return isEveMetric(pole.metric) ? shiftDayKey(day, -1) : day;
}

function journal(pole: CrossModuleLinkPole, day: string) {
  const date = encodeURIComponent(day);
  switch (pole.module) {
    case "finyk":
      return `/finyk/transactions?date=${date}`;
    case "nutrition":
      return `/nutrition/log?date=${date}`;
    case "routine":
      return `/routine?routineDay=${date}`;
    case "fizruk": {
      const body =
        pole.metric === "weight" ||
        pole.metric === "wellbeing" ||
        pole.metric === "sleep" ||
        pole.metric === "energy";
      return `/fizruk/${body ? "body" : "history"}?date=${date}`;
    }
  }
}

// Стан належить лише поточному запису історії. У ньому немає значень метрик.
export function evidenceReturn(
  a: CrossModuleLinkPole,
  b: CrossModuleLinkPole,
): string | undefined {
  if (typeof window === "undefined" || !a.metric || !b.metric) return;
  const saved = window.history.state?.evidenceDay;
  return saved?.a === a.metric && saved?.b === b.metric ? saved.day : undefined;
}

export function EvidenceDayRow({
  day,
  label,
  poleA,
  poleB,
  restore,
}: {
  day: CrossModuleLinkDay;
  label: string;
  poleA: CrossModuleLinkPole;
  poleB: CrossModuleLinkPole;
  restore: boolean;
}) {
  const [open, setOpen] = useState(restore);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!restore) return;
    const el = button.current;
    el?.focus({ preventScroll: true });
    el?.scrollIntoView?.({ block: "center" });
    const { evidenceDay: _saved, ...rest } = window.history.state ?? {};
    window.history.replaceState(rest, "");
  }, [restore]);
  function rememberDay() {
    window.history.replaceState(
      {
        ...window.history.state,
        evidenceDay: { a: poleA.metric, b: poleB.metric, day: day.key },
      },
      "",
    );
  }
  return (
    <>
      <tr>
        <th scope="row" className="text-left font-normal text-muted">
          <button
            ref={button}
            type="button"
            className="focus-ring min-h-11 min-w-11 text-left underline underline-offset-4"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            {label}
          </button>
        </th>
        <td className="text-right text-text">{day.valueA}</td>
        <td className="text-right text-text">{day.valueB}</td>
      </tr>
      {open && (
        <tr>
          <td colSpan={3}>
            <div className="flex flex-wrap gap-x-4 border-y border-line">
              {[poleA, poleB].map((pole) => (
                <a
                  key={pole.module}
                  className="focus-ring inline-flex min-h-11 items-center font-semibold text-text underline underline-offset-4"
                  href={journal(pole, recordedOn(pole, day.key))}
                  onClick={rememberDay}
                >
                  {pole.label} ·{" "}
                  {isEveMetric(pole.metric)
                    ? formatDayKeyUk(recordedOn(pole, day.key), {
                        relative: false,
                      })
                    : label}
                </a>
              ))}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
