/** @status Active */
import { useMemo } from "react";
import { deviceDayKey } from "@sergeant/shared";
import { messages } from "@shared/i18n/uk";
import { formatDayKeyUk } from "@shared/lib/time/dayKeyLabel";
import { cn } from "@shared/lib/ui/cn";
import type { DailyMetric } from "../lib/chatActions/crossActions/dailySeries";
import { linkTrend, summariseTrend } from "./linkTrend";

const day = (key: string) => formatDayKeyUk(key, { relative: false });

/** Вісім тижнів однієї пари: висота це сила, залитий стовпчик помітний. */
export function LinkTrend({ a, b }: { a: DailyMetric; b: DailyMetric }) {
  const T = messages.crossModuleLink.lab;
  const weeks = useMemo(() => linkTrend(a, b, deviceDayKey()), [a, b]);
  const summary = summariseTrend(weeks);
  const said = weeks
    .map(
      (w) =>
        `${day(w.end)} ${w.r === null ? T.trendFew : w.notable ? T.trendSeen : T.trendQuiet}`,
    )
    .join(", ");
  return (
    <div className="mt-3 border-t border-line pt-3">
      <p className="text-style-caption text-subtle">{T.trendTitle}</p>
      <div
        role="img"
        aria-label={T.trendAria.replace("{list}", said)}
        className="mt-2 flex h-12 items-end justify-between"
      >
        {weeks.map((w) => (
          <span
            key={w.end}
            data-testid="trend-week"
            data-notable={w.notable || undefined}
            className={cn(
              "w-3 rounded-sm border",
              w.r === null
                ? "border-transparent"
                : w.notable
                  ? "border-text bg-text"
                  : "border-control bg-panelHi",
            )}
            style={{ height: `${Math.max(6, Math.abs(w.r ?? 0) * 100)}%` }}
          />
        ))}
      </div>
      <p
        aria-hidden
        className="mt-1 flex justify-between text-style-caption text-muted"
      >
        <span>{day(weeks[0]?.end ?? "")}</span>
        <span>{day(weeks.at(-1)?.end ?? "")}</span>
      </p>
      {summary && (
        <p className="mt-1 text-style-label text-text">
          {[
            summary.since === null
              ? T.trendAll
              : T.trendSince.replace("{date}", day(summary.since)),
            summary.change === "stronger" && T.trendStronger,
            summary.change === "weaker" && T.trendWeaker,
          ]
            .filter(Boolean)
            .join(" ")}
        </p>
      )}
    </div>
  );
}
