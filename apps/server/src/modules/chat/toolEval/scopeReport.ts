/**
 * Звіт прогону `eval:tools --scope=screen` (`scope.ts`): таблиця байтів payload-у
 * і зведення точності/ескалацій. Окремо від скрипта, щоб друк можна було
 * перевірити без мережі.
 */

import { DASHBOARD_MODULE_IDS } from "@sergeant/shared";
import { payloadBytes, type ScopeSummary } from "./scope.js";

function pct(a: number, b: number): string {
  return b === 0 ? "-" : `${a}/${b} (${Math.round((100 * a) / b)}%)`;
}

/** Рядки звіту; `bytesOf` підміняється в тесті. */
export function scopeReportLines(
  model: string,
  sum: ScopeSummary,
  bytesOf: (screen: (typeof DASHBOARD_MODULE_IDS)[number] | null) => number = (
    s,
  ) => payloadBytes(model, s),
): string[] {
  const full = bytesOf(null);
  const lines = [
    "| Набір | Байти payload | Від повного |",
    "| --- | --- | --- |",
    `| повний | ${full} | 100% |`,
  ];
  for (const id of DASHBOARD_MODULE_IDS) {
    const b = bytesOf(id);
    lines.push(`| екран ${id} | ${b} | ${Math.round((100 * b) / full)}% |`);
  }
  lines.push(
    "",
    `Рідні, вузький набір: ${pct(sum.native.correct, sum.native.total)}; ті самі кейси, повний реєстр: ${pct(sum.native.fullCorrect, sum.native.total)}`,
    `Рідні, зайві ескалації: ${pct(sum.native.escalated, sum.native.total)}`,
    `Чужі: ескалація ${pct(sum.foreign.escalated, sum.foreign.total)}, правильно після ескалації ${pct(sum.foreign.correct, sum.foreign.total)}`,
    `Частка ескалацій усього: ${(100 * sum.escalationShare).toFixed(1)}%`,
  );
  return lines;
}
