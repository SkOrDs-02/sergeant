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

// Службові слова й одиниці: спільне слово «шт»/«купив» не робить рядок
// покритим.
const STOP_WORDS = new Set([
  "для",
  "при",
  "про",
  "над",
  "під",
  "або",
  "але",
  "купив",
  "купила",
  "купили",
  "вчора",
  "сьогодні",
  "магазин",
  "сільпо",
  "атб",
  "пакет",
  "пачка",
  "пачки",
  "упаковка",
  "упаковки",
  "штук",
  "шт",
  "грам",
  "грама",
  "грамів",
  "кілограм",
  "літр",
  "літра",
  "літрів",
  "мілілітр",
  "pcs",
  "gram",
  "grams",
]);

/**
 * Значущі корені слів рядка: слова від 3 літер без стоп-слів, відрізані на
 * 2 літери від кінця (не коротше 3), щоб «яйця» ≈ «яйце», «ковбаса» ≈ «ковбасі».
 */
function roots(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of text.toLowerCase().match(WORD_RE) ?? []) {
    if (STOP_WORDS.has(w)) continue;
    out.add(w.slice(0, Math.max(3, w.length - 2)));
  }
  return out;
}

function sharesRoot(a: Set<string>, b: Set<string>): boolean {
  for (const r of a) if (b.has(r)) return true;
  return false;
}

export interface AiParseCoverage {
  /** Рядки, яких не розібрала модель і яким немає пари у її відповіді. */
  unparsed: string[];
}

/**
 * Різниця «введені рядки» ↔ «відповідь моделі» (D3).
 *
 * Обрано варіант «лише показати»: нічого не додаємо в превʼю автоматично.
 * Локальний добір давав дублі й сміття («сир твердий» поруч із «Сир»,
 * коментар «купив у сільпо вчора» як позиція) і ставив їх із галочкою, тож
 * загублений рядок іде в «Не розібрав» текстом, а людина додає його «По
 * одному».
 *
 * Правила:
 * 1. Рядок без назви, яку розбере локальний парсер («200 г»), завжди
 *    нерозібраний.
 * 2. Рядок покритий, якщо має спільний значущий корінь або однаковий
 *    `canonicalFoodKey` з якоюсь позицією моделі.
 * 3. Пара за кількістю: позицій стільки ж, скільки рядків, один рядок і одна
 *    позиція без пари → це пара (переклад/латиниця: «Гречка» ↔ «Buckwheat»).
 * 4. Позицій моделі не менше, ніж рядків → модель покрила все; непокритими
 *    лишаються лише рядки, що локально розбираються З КІЛЬКІСТЮ.
 * 5. Інакше всі непокриті рядки нерозібрані.
 */
export function coverAiParse(
  text: string,
  aiItems: readonly PantryItem[],
): AiParseCoverage {
  const lines = pantryInputLines(text);
  const aiNames = aiItems.map((i) => String(i.name ?? ""));
  const aiRoots = aiNames.map(roots);
  const aiKeys = aiNames.map((n) => canonicalFoodKey(n));
  const unparsed: string[] = [];
  const uncovered: { line: string; hasQty: boolean }[] = [];
  const lineRoots: Set<string>[] = [];
  for (const line of lines) {
    const local = parseLoosePantryText(line)[0];
    if (!local) {
      unparsed.push(line);
      continue;
    }
    const r = roots(String(local.name));
    lineRoots.push(r);
    const key = canonicalFoodKey(local.name);
    const covered =
      aiRoots.some((ar) => sharesRoot(r, ar)) ||
      (key !== "" && aiKeys.includes(key));
    if (!covered) uncovered.push({ line, hasQty: local.qty != null });
  }
  // Правило 3: єдина пара без зв'язку.
  const unusedAi = aiRoots.filter(
    (ar) => !lineRoots.some((lr) => sharesRoot(lr, ar)),
  );
  const nonEmpty = lines.length;
  if (
    uncovered.length === 1 &&
    unusedAi.length === 1 &&
    aiItems.length === nonEmpty
  ) {
    return { unparsed };
  }
  const modelCoveredAll = aiItems.length >= nonEmpty;
  for (const u of uncovered) {
    if (!modelCoveredAll || u.hasQty) unparsed.push(u.line);
  }
  return { unparsed: lines.filter((l) => unparsed.includes(l)) };
}
