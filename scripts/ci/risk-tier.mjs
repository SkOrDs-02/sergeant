#!/usr/bin/env node
// Owner: @klas149. Смуга ризику PR (REVIEW.md § 10): green / yellow / red.
//
// Навіщо: кожен PR, навіть правка доки, чекав на власника, і за 20.11-14.12
// таких було 99. Смуга каже, що можна віддати автомержу (green), що чекає
// однієї кнопки (yellow) і що лише з власником і спекою (red). Сама смуга
// нічого не мерджить: це мітка і рядок у summary.
//
// Вхід: TSV `шлях<TAB>змінених_рядків` (stdin або --file). Вихід: JSON
// { tier, reasons, files, lines } у stdout.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Файли, які ревю не потребують і в розмір не рахуються (як у pr-size.yml).
const IGNORED = [
  /(^|\/)pnpm-lock\.yaml$/,
  /\/__snapshots__\//,
  /\.snap$/,
  /(^|\/)openapi[^/]*\.(json|ya?ml)$/,
  /^docs\/governance\/pr-ledger\//,
];

// Червона смуга: зміна тут може зламати дані, гроші, доступ, згоду на дані
// здоров'я або сам конвеєр перевірок. Порядок важливий лише для тексту причини.
export const RED = [
  [/^apps\/server\/src\/migrations\//, "міграції (Hard Rule #4)"],
  [/^packages\/db-schema\//, "схема БД"],
  [/(^|\/)auth(\/|\.|$)|better-auth/i, "auth"],
  [/(^|\/)billing\/|liqpay/i, "білінг"],
  [/healthGate/, "згода на дані здоров'я"],
  [/^\.github\//, "CI, деплой і налаштування GitHub"],
  [/^Dockerfile|^scripts\/deploy|^apps\/server\/src\/migrate/, "деплой"],
  [/^\.husky\//, "git-хуки"],
  [/^(AGENTS|REVIEW|CLAUDE)\.md$/, "правила агентів і ревю"],
  [/^docs\/governance\/governance\/(rules\/|hard-rules)/, "Hard Rules"],
  [/^docs\/governance\/adr\//, "ADR"],
  // Шари, що самі керують агентами, ревю й автомержем: інакше PR міг би
  // послабити рецензента чи класифікатор і змерджитись за вердиктом того ж LLM.
  [
    /^\.agents\/|^\.claude\/|^\.codex\/|^\.mcp\.json$/,
    "скіли, агенти і конфіг харнеса",
  ],
  [/^scripts\/ci\//, "скрипти CI, зокрема цей класифікатор"],
  [
    /^commitlint\.config|^\.lintstagedrc|^eslint\.[^/]*\.js$/,
    "гейти комітів і лінту",
  ],
];

// Зелена смуга: файли, що не міняють поведінку застосунку.
const GREEN = [
  /^docs\//,
  /\.(test|spec)\.(m?[jt]sx?)$/,
  /\/__tests__\//,
  /\.stories\.[jt]sx?$/,
  /^apps\/[^/]+\/tests\//,
];

export const GREEN_MAX_FILES = 10;
export const GREEN_MAX_LINES = 200;

export function parseTsv(text) {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [path, n] = l.split("\t");
      return { path, lines: Number(n) || 0 };
    });
}

export function classify(entries) {
  const reviewable = entries.filter(
    (e) => !IGNORED.some((re) => re.test(e.path)),
  );
  const files = reviewable.length;
  const lines = reviewable.reduce((s, e) => s + e.lines, 0);

  const red = new Set();
  for (const { path } of entries) {
    for (const [re, why] of RED) if (re.test(path)) red.add(why);
  }
  if (red.size > 0) return { tier: "red", reasons: [...red], files, lines };

  const notGreen = reviewable.filter(
    (e) => !GREEN.some((re) => re.test(e.path)),
  );
  const reasons = [];
  if (notGreen.length > 0)
    reasons.push(`код поза доками і тестами: ${notGreen.length} файл(ів)`);
  if (files > GREEN_MAX_FILES)
    reasons.push(`${files} файлів (поріг ${GREEN_MAX_FILES})`);
  if (lines > GREEN_MAX_LINES)
    reasons.push(`${lines} рядків (поріг ${GREEN_MAX_LINES})`);
  if (files === 0) reasons.push("немає файлів для ревю");
  if (reasons.length > 0) return { tier: "yellow", reasons, files, lines };

  return {
    tier: "green",
    reasons: ["лише доки і тести, малий діф"],
    files,
    lines,
  };
}

function main() {
  const i = process.argv.indexOf("--file");
  const text =
    i > -1
      ? readFileSync(process.argv[i + 1], "utf8")
      : readFileSync(0, "utf8");
  process.stdout.write(JSON.stringify(classify(parseTsv(text))) + "\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
