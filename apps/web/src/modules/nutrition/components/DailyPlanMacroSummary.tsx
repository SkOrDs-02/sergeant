/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { messages } from "@shared/i18n/uk";
import type { MacroSummaryRow } from "../lib/planMacroSummary";

const COPY = messages.nutrition.planMacroSummary;

/** Підсумок Б/Ж/В плану поруч із цілями: нейтральний текст, без кольору тривоги. */
export function DailyPlanMacroSummary({ rows }: { rows: MacroSummaryRow[] }) {
  return (
    <ul
      aria-label={COPY.ariaLabel}
      className="flex flex-wrap gap-x-3 gap-y-0.5 text-style-caption text-muted tabular-nums"
    >
      {rows.map((r) => (
        <li key={r.key}>
          {`${r.label} ${r.total} / ${r.target} г${
            r.deviation ? ` (${COPY[r.deviation]})` : ""
          }`}
        </li>
      ))}
    </ul>
  );
}
