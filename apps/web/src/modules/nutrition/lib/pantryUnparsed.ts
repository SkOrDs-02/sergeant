/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Рядки «Списком», з яких локальний розбір не зробив жодної позиції (голе
 * «200 г» без назви). Без цього такий рядок мовчки зникав із превʼю.
 */
import {
  canonicalFoodKey,
  parseLoosePantryText,
  type PantryItem,
} from "@sergeant/nutrition-domain";

// Той самий роздільник, що й у `parseLoosePantryText`: кома між цифрами
// лишається десятковою («2,5 л»).
const PART_SPLIT_RE = /[\n;]+|(?<!\d),|,(?!\d)/g;

/** Рядки введеного тексту (той самий поділ, що в локальному парсері). */
export function pantryInputLines(text: string): string[] {
  return String(text || "")
    .split(PART_SPLIT_RE)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function unparsedPantryLines(text: string): string[] {
  return pantryInputLines(text).filter(
    (s) => parseLoosePantryText(s).length === 0,
  );
}

const WORD_RE = /\p{L}{3,}/gu;

function stems(name: string): string[] {
  return (name.toLowerCase().match(WORD_RE) ?? []).map((w) => w.slice(0, 5));
}

/**
 * Чи покриває якась позиція відповіді моделі цей рядок. Зіставлення за
 * нормалізованою назвою (`canonicalFoodKey`), стійке до переформулювання:
 * однаковий ключ, або кожне значиме слово рядка (за коренем) є в назві
 * позиції. Сумнівне вважається НЕ покритим: краще показати рядок серед
 * нерозібраних, ніж загубити.
 */
export function lineCoveredByItems(
  line: string,
  aiNames: readonly string[],
): boolean {
  const local = parseLoosePantryText(line)[0];
  // Без назви (голе «200 г») зіставляти нічого.
  if (!local) return false;
  const key = canonicalFoodKey(local.name);
  const lineStems = stems(String(local.name));
  if (!key || lineStems.length === 0) return false;
  return aiNames.some((n) => {
    if (canonicalFoodKey(n) === key) return true;
    const itemStems = stems(n);
    return lineStems.every((s) => itemStems.includes(s));
  });
}

export interface AiParseCoverage {
  /** Рядки, яким не відповідає жодна позиція моделі, але локальний парсер їх розібрав. */
  deviceItems: PantryItem[];
  /** Рядки, яких не розібрав ні модель, ні локальний парсер. */
  unparsed: string[];
}

/** Різниця «введені рядки» ↔ «відповідь моделі» (D3). */
export function coverAiParse(
  text: string,
  aiItems: readonly PantryItem[],
): AiParseCoverage {
  const aiNames = aiItems.map((i) => String(i.name ?? ""));
  const deviceItems: PantryItem[] = [];
  const unparsed: string[] = [];
  for (const line of pantryInputLines(text)) {
    if (lineCoveredByItems(line, aiNames)) continue;
    const local = parseLoosePantryText(line);
    if (local.length > 0) deviceItems.push(...local);
    else unparsed.push(line);
  }
  return { deviceItems, unparsed };
}
