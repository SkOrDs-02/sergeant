/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import type { BarcodeLookupNotice } from "./useBarcodeLookup";

/** Назва для кроку «з упаковки», коли скан дав назву без КБЖВ; інакше `null`. */
export function partialBarcodeName(
  notice: BarcodeLookupNotice | null,
): string | null {
  if (notice?.kind !== "partial") return null;
  return [notice.name, notice.brand].filter(Boolean).join(" ");
}
