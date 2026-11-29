/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Бюджети (ліміти й цілі) лишаються в цілих гривнях: і створення, і
 * редагування читають дробову суму як помилку вводу, а не як намір.
 */
export const WHOLE_HRYVNIA_MESSAGE = "Сума в цілих гривнях, без копійок";

/** Сума в гривнях має копійки (700,50). */
export function hasKopiyky(hryvnia: number): boolean {
  return Number.isFinite(hryvnia) && Math.round(hryvnia * 100) % 100 !== 0;
}
