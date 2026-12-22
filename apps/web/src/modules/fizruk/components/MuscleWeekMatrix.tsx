/**
 * Last validated: 2026-12-22
 * Status: Active
 *
 * «Підходи за тиждень»: таблиця «мʼяз × тиждень». Обчислення й обґрунтування
 * живуть у `../lib/muscleWeekMatrix.ts`. Числа замість стовпчиків: підходи
 * людина рахує сама, тож «18,5, потім 17,5» читається без шкали.
 */
import { useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import { messages } from "@shared/i18n/uk";
import { cn } from "@shared/lib/ui/cn";
import type { MuscleWeekMatrix } from "../lib/muscleWeekMatrix";
import { fmtLoose } from "../lib/numberFmt";

const t = fizrukPagesMessages.progress;

/** Скільки тижнів і мʼязів видно одразу. */
const WEEKS_SHOWN = 3;
const ROWS_SHOWN = 5;

function weekLabel(ms: number): string {
  const day = new Date(ms);
  // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- ADR-0078: понеділки матриці рахує годинник пристрою (`deviceMondayStart`), підпис мусить читати той самий.
  return `${day.getDate()}.${String(day.getMonth() + 1).padStart(2, "0")}`;
}

export function MuscleVolumeBlock({ matrix }: { matrix: MuscleWeekMatrix }) {
  const [expanded, setExpanded] = useState(false);
  const last = matrix.weekStarts.length - 1;
  // Поточний тиждень без підходів не займає стовпчик нулями, про нього каже
  // підпис. Порожні тижні до першого запису теж не показуємо.
  const currentEmpty = matrix.rows.every((row) => !row.weekly[last]);
  const end = currentEmpty ? last : last + 1;
  const firstWithData = matrix.weekStarts.findIndex((_, i) =>
    matrix.rows.some((row) => row.weekly[i]),
  );
  const start = Math.max(firstWithData, end - WEEKS_SHOWN);
  const weeks = matrix.weekStarts.slice(start, end);
  const rows = expanded ? matrix.rows : matrix.rows.slice(0, ROWS_SHOWN);

  return (
    <div>
      {currentEmpty && (
        <p className="text-style-caption text-muted">{t.weekEmpty}</p>
      )}
      <table className="w-full table-fixed tabular-nums text-text">
        <thead>
          <tr className="border-b border-line text-style-caption text-muted">
            <th scope="col" className="py-2 text-left font-normal">
              {t.weekFrom}
            </th>
            {weeks.map((ms) => (
              <th
                key={ms}
                scope="col"
                className="w-12 py-2 text-right font-normal"
              >
                {weekLabel(ms)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row) => (
            <tr key={row.id}>
              <th
                scope="row"
                className="py-2.5 pr-2 text-left text-style-body font-semibold wrap-break-word"
              >
                {row.label}
              </th>
              {weeks.map((ms, i) => (
                <td
                  key={ms}
                  className={cn(
                    "py-2.5 text-right text-style-body",
                    i === weeks.length - 1 && "font-bold",
                  )}
                >
                  {fmtLoose(row.weekly[start + i] ?? 0)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {expanded && (
        <p className="pt-2 text-style-caption text-muted">
          {messages.fizruk.progress.muscleVolumeHint}
        </p>
      )}
      {matrix.rows.length > ROWS_SHOWN && (
        <Button
          variant="text"
          className="-ml-2"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded
            ? t.collapse
            : t.allMuscles.replace("{n}", String(matrix.rows.length))}
        </Button>
      )}
    </div>
  );
}
