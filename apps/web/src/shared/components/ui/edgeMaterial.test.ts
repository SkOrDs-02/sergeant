/**
 * Last validated: 2026-08-06
 * Status: Active
 *
 * Вартовий власного матеріалу (анти-слоп П3) на рівні ДЖЕРЕЛА, а не одного
 * компонента: `edge-stub` / `edge-perf` вирізають перфорацію маскою, і
 * маска зрізає будь-яку тінь на своєму вузлі. Підйом мусить жити на
 * батьківському вузлі (`edge-lift*`).
 *
 * AI-DANGER: помилка тут МОВЧАЗНА. Поверхня не ламається — вона просто
 * втрачає глибину, і побачити це можна лише поруч зі звичайною карткою.
 * Саме тому перевірка джерельна: жоден рендер-тест не впаде від того, що
 * тіні немає.
 *
 * Заміряно в headless Chromium 2026-08-06 (яскравість пікселя під нижнім
 * краєм, 0 = чорне, 255 = біле):
 *
 *   filter + mask на одному вузлі  → 255 / 255 (тіні немає)
 *   box-shadow + mask (контроль)   → 255 / 255 (тіні немає)
 *   filter на батьку               → 125 під зубцем, 225 під проміжком
 */
import { beforeAll, describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join, relative } from "node:path";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** Класи, що несуть маску, і класи, що несуть підйом. */
const MASKED = ["edge-stub", "edge-perf"];
const LIFT = ["edge-lift", "edge-lift-interactive"];

/** Вміст кожного рядкового літерала у файлі. */
function stringLiterals(source: string): string[] {
  return [...source.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`/g)].map(
    (m) => m[1] ?? m[2] ?? m[3] ?? "",
  );
}

/**
 * Класи, які опиняться на ОДНОМУ вузлі: вміст кожного `cn(...)`-виклику
 * (усі його рядкові аргументи разом) плюс кожен окремий літерал.
 *
 * Знахідка ревʼю: перша версія дивилась лише на окремі літерали, тож
 * `cn("edge-stub", "edge-lift")` проходила повз — а це рівно та помилка,
 * яку тест і має ловити. Аргументи `cn` склеюються в один рядок класів,
 * отже і перевіряти їх треба разом.
 *
 * Межа чесності: це не розбір JSX. Обчислені класи (змінна, тернарник
 * зі змінними) сюди не потраплять, і повний AST-аналіз із перевіркою
 * ПРЕДКА тут навмисно не робиться — після того, як `Card` став ставити
 * обгортку сам, ручний випадок лишився рідкісним, а вартовий ловить
 * саме його текстову форму. Основний захист — у `Card`, не тут.
 */
function classGroups(source: string): string[] {
  const groups = stringLiterals(source);
  for (const call of source.matchAll(/\bcn\(([\s\S]*?)\)/g)) {
    const args = call[1] ?? "";
    groups.push(stringLiterals(args).join(" "));
  }
  return groups;
}

/**
 * Рекурсивний обхід джерел. Власний, а не `glob`: `globSync` є в Node 22, але
 * не в тутешніх `@types/node`, а тягти залежність заради одного тесту дорожче
 * за десять рядків.
 *
 * Тести не скануються навмисно: вони НАЗИВАЮТЬ класи в асертах, а не
 * рендерять поверхні. Інакше кожен тест на край сам себе й позначав би
 * порушником.
 */
function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name))
      out.push(full);
  }
  return out;
}

/**
 * Мова H (redesign v3): матеріал «край і зріз» живе лише в `Card`
 * `prominence="receipt"`, а той стоїть лише на чеку Фініка. Сирі `edge-*`
 * класи поза `Card.tsx` заборонені, allowlist порожній.
 */
const RAW_EDGE_CLASSES = ["edge-stub", "edge-rule", "edge-perf"];
const RAW_EDGE_ALLOWLIST: string[] = [];
const RECEIPT_FILES = [
  join("modules", "finyk", "components", "ReceiptItemsSection.tsx"),
  join(
    "modules",
    "finyk",
    "components",
    "receiptScan",
    "ReceiptReviewForm.tsx",
  ),
];

describe("край і зріз — маска й підйом не живуть на одному вузлі", () => {
  const sources: {
    path: string;
    groups: { literal: string; tokens: string[] }[];
    hasLift: boolean;
    hasWaiver: boolean;
    isReceipt: boolean;
  }[] = [];

  beforeAll(async () => {
    for (const source of await Promise.all(
      walk(SRC).map(async (file) => {
        const text = await readFile(file, "utf8");
        const hasRawEdge = RAW_EDGE_CLASSES.some((c) => text.includes(c));
        const isReceipt = text.includes('prominence="receipt"');
        if (!hasRawEdge && !isReceipt) return null;
        return {
          path: relative(SRC, file),
          groups: hasRawEdge
            ? classGroups(text).map((literal) => ({
                literal,
                tokens: literal.split(/\s+/),
              }))
            : [],
          hasLift: LIFT.some((c) => text.includes(c)),
          hasWaiver: text.includes("edge-no-lift"),
          isReceipt,
        };
      }),
    )) {
      if (source) sources.push(source);
    }
  });

  it("жоден className не поєднує масковий край із підйомом", () => {
    const offenders: string[] = [];
    for (const source of sources) {
      if (!source.hasLift) continue;
      for (const { literal, tokens } of source.groups) {
        const hasMask = MASKED.some((c) => tokens.includes(c));
        const hasLift = LIFT.some((c) => tokens.includes(c));
        if (hasMask && hasLift) {
          offenders.push(`${source.path}: "${literal}"`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("кожен масковий край має підйом десь вище — або свідомо не має", () => {
    // Не всі маски зобовʼязані підійматись: `edge-perf` у стосі документів
    // сидить на папері й тіні не потребує. Тест лише вимагає, щоб файл, який
    // ставить масковий край, або згадував `edge-lift`, або пояснював чому ні.
    const missing: string[] = [];
    for (const source of sources) {
      const usesMask = source.groups.some(({ tokens }) =>
        MASKED.some((c) => tokens.includes(c)),
      );
      if (usesMask && !source.hasLift && !source.hasWaiver)
        missing.push(source.path);
    }
    expect(missing).toEqual([]);
  });

  it("сирі edge-* класи (повз проп Card) існують лише у explicit allowlist", () => {
    // `Card.tsx` — канонічне джерело цих рядків (`edges` map); саме тому
    // виключений із перевірки, а не тому що йому дозволено «сире».
    const CARD_SOURCE = join("shared", "components", "ui", "Card.tsx");
    const offenders: string[] = [];
    for (const source of sources) {
      if (source.path === CARD_SOURCE) continue;
      const usesRaw = source.groups.some(({ tokens }) =>
        RAW_EDGE_CLASSES.some((c) => tokens.includes(c)),
      );
      if (usesRaw && !RAW_EDGE_ALLOWLIST.includes(source.path))
        offenders.push(source.path);
    }
    expect(offenders).toEqual([]);
  });

  it('`prominence="receipt"` стоїть лише на чеку', () => {
    const offenders = sources
      .filter((source) => source.isReceipt)
      .map((source) => source.path)
      .filter(
        (rel) =>
          !RECEIPT_FILES.includes(rel) &&
          rel !== join("shared", "components", "ui", "Card.tsx"),
      );
    expect(offenders).toEqual([]);
  });
});
