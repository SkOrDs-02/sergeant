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
  toBase,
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
 * Значущі корені слів рядка: слова від 3 літер без стоп-слів, без останньої
 * голосної («яйця» ≈ «яйце», «молоко» ≈ «молока»), але без обрізання до
 * префікса: «сирок» не стає «сиром».
 */
function roots(text: string): string[] {
  const out: string[] = [];
  for (const w of text.toLowerCase().match(WORD_RE) ?? []) {
    if (STOP_WORDS.has(w)) continue;
    const stem = w.replace(/[аяуюиіеєоь]$/u, "");
    out.push(stem.length >= 3 ? stem : w);
  }
  return out;
}

const hasLatin = (t: string) => /\p{Script=Latin}/u.test(t);
const hasCyrillic = (t: string) => /\p{Script=Cyrillic}/u.test(t);

export interface AiParseCoverage {
  /** Рядки, яких не розібрала модель і яким немає пари у її відповіді. */
  unparsed: string[];
}

/**
 * Різниця «введені рядки» ↔ «відповідь моделі» (D3), зіставлення ОДИН-ДО-
 * ОДНОГО: кожна позиція моделі покриває щонайбільше один рядок, жадібно за
 * найкращим збігом. Нічого не додаємо в превʼю автоматично (дублі й сміття
 * гірші за явну втрату): рядок без пари іде в «Не розібрав» текстом.
 *
 * Збіг за спаданням якості: точний `canonicalFoodKey` > те саме головне слово
 * (перший значущий корінь) > більше спільних коренів. Далі:
 * - рядок, який модель ПОДІЛИЛА на кілька позицій («курка і рис» → «Курка»,
 *   «Рис»), покритий, якщо всі його корені є серед вільних позицій;
 * - переклад: рівно один рядок і одна позиція без пари, записані різними
 *   абетками («Гречка» ↔ «Buckwheat») — це пара;
 * - рядок без назви, яку розбере локальний парсер («200 г»), нерозібраний
 *   завжди.
 */
export function coverAiParse(
  text: string,
  aiItems: readonly PantryItem[],
): AiParseCoverage {
  const lines = pantryInputLines(text);
  const ai = aiItems.map((i) => {
    const name = String(i.name ?? "");
    return { name, roots: roots(name), key: canonicalFoodKey(name) };
  });
  const parsed = lines.map((line) => {
    const local = parseLoosePantryText(line)[0];
    if (!local)
      return {
        line,
        name: null as string | null,
        roots: [] as string[],
        key: "",
        base: null as { dimension: string; base: number } | null,
      };
    const name = String(local.name);
    return {
      line,
      name,
      roots: roots(name),
      key: canonicalFoodKey(name),
      base:
        local.qty != null && local.unit
          ? toBase(Number(local.qty), String(local.unit))
          : null,
    };
  });

  const lineUsed = new Set<number>();
  const aiUsed = new Set<number>();

  // Модель об'єднала однакові продукти в одну позицію: «молоко 1 л» і «молоко
  // 2 л» -> «Молоко 3 л». Якщо кількість позиції дорівнює сумі кількостей
  // рядків одного продукту в межах виміру (допуск округлення) - усі ці рядки
  // покриті, інакше людина додасть «зайвий» рядок вручну і облік подвоїться.
  const groups = new Map<string, number[]>();
  parsed.forEach((l, li) => {
    if (l.name == null || l.base == null || l.key === "") return;
    groups.set(`${l.key}\0${l.base.dimension}`, [
      ...(groups.get(`${l.key}\0${l.base.dimension}`) ?? []),
      li,
    ]);
  });
  for (const idxs of groups.values()) {
    if (idxs.length < 2) continue;
    const firstIdx = idxs[0];
    const first = firstIdx === undefined ? undefined : parsed[firstIdx];
    const firstBase = first?.base;
    if (!first || !firstBase) continue;
    const sum = idxs.reduce(
      (acc, li) => acc + (parsed[li]?.base?.base ?? 0),
      0,
    );
    const hit = ai.findIndex((a, i) => {
      if (aiUsed.has(i)) return false;
      if (a.key !== first.key && a.roots[0] !== first.roots[0]) return false;
      const src = aiItems[i];
      if (!src || src.qty == null || !src.unit) return false;
      const b = toBase(Number(src.qty), String(src.unit));
      if (!b || b.dimension !== firstBase.dimension) return false;
      return Math.abs(b.base - sum) <= Math.max(1, sum * 0.01);
    });
    if (hit < 0) continue;
    aiUsed.add(hit);
    for (const li of idxs) lineUsed.add(li);
  }

  const pairs: { li: number; ai: number; score: number; shared: number }[] = [];
  parsed.forEach((l, li) => {
    if (l.name == null) return;
    ai.forEach((a, ai_) => {
      const shared = l.roots.filter((r) => a.roots.includes(r)).length;
      let score = 0;
      if (l.key !== "" && l.key === a.key) score = 3;
      else if (l.roots[0] !== undefined && l.roots[0] === a.roots[0]) score = 2;
      else if (shared > 0) score = 1;
      if (score > 0) pairs.push({ li, ai: ai_, score, shared });
    });
  });
  pairs.sort((x, y) => y.score - x.score || y.shared - x.shared);
  for (const p of pairs) {
    if (lineUsed.has(p.li) || aiUsed.has(p.ai)) continue;
    lineUsed.add(p.li);
    aiUsed.add(p.ai);
  }

  // Поділений рядок: усі його корені розподілені між вільними позиціями.
  parsed.forEach((l, li) => {
    if (lineUsed.has(li) || l.name == null || l.roots.length < 2) return;
    const free = ai
      .map((a, i) => ({ a, i }))
      .filter(
        ({ a, i }) =>
          !aiUsed.has(i) && a.roots.some((r) => l.roots.includes(r)),
      );
    const covered = new Set(free.flatMap(({ a }) => a.roots));
    if (free.length >= 2 && l.roots.every((r) => covered.has(r))) {
      lineUsed.add(li);
      for (const { i } of free) aiUsed.add(i);
    }
  });

  // Переклад: рівно один рядок і одна позиція без пари, різні абетки.
  const freeLines = parsed
    .map((l, li) => ({ l, li }))
    .filter(({ l, li }) => l.name != null && !lineUsed.has(li));
  const freeAi = ai.filter((_, i) => !aiUsed.has(i));
  const onlyLine = freeLines.length === 1 ? freeLines[0] : undefined;
  const onlyAi = freeAi.length === 1 ? freeAi[0] : undefined;
  if (onlyLine && onlyAi) {
    const ln = onlyLine.l.name ?? "";
    const an = onlyAi.name;
    if (
      (hasCyrillic(ln) && hasLatin(an) && !hasCyrillic(an)) ||
      (hasLatin(ln) && !hasCyrillic(ln) && hasCyrillic(an))
    ) {
      lineUsed.add(onlyLine.li);
    }
  }

  return {
    unparsed: parsed
      .filter((l, li) => l.name == null || !lineUsed.has(li))
      .map((l) => l.line),
  };
}
