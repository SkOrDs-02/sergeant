/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Рядки «Списком», з яких локальний розбір не зробив жодної позиції (голе
 * «200 г» без назви). Без цього такий рядок мовчки зникав із превʼю.
 */
import { parseLoosePantryText } from "@sergeant/nutrition-domain";

// Той самий роздільник, що й у `parseLoosePantryText`: кома між цифрами
// лишається десятковою («2,5 л»).
const PART_SPLIT_RE = /[\n;]+|(?<!\d),|,(?!\d)/g;

export function unparsedPantryLines(text: string): string[] {
  return String(text || "")
    .split(PART_SPLIT_RE)
    .map((s) => s.trim())
    .filter((s) => s && parseLoosePantryText(s).length === 0);
}
