#!/usr/bin/env node
// scripts/ai-eval-scope.mjs
//
// Який з евалів AI-шару зачіпає діф PR. Друкує рядки `tool=true|false` і
// `rag=true|false` у форматі `$GITHUB_OUTPUT`; джоби `tool-eval` і
// `rag-eval` у ci.yml біжать на PR лише за `true`.
//
// Навіщо: обидва евали мережі й ключів не потребують (касета і фікстура
// ембедингів), але до 2026-12-15 бігли лише щопонеділка. PR, що міняв
// системний промпт чи схеми інструментів (#1800, #1810), мерджився без них.
//
// Префікси нижче повторюють те, що евали реально імпортують. Додав евалу
// залежність поза ними - додай префікс, інакше зміна пройде без гейта.
//
// Usage: node scripts/ai-eval-scope.mjs <base-sha> [head-ref]

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SHARED = [".github/workflows/ci.yml", "scripts/ai-eval-scope.mjs"];

export const SCOPES = {
  tool: [
    ...SHARED,
    "apps/server/src/modules/chat/",
    "apps/server/src/lib/adviceBoundary.ts",
    "apps/server/src/__fixtures__/tool-eval/",
    "packages/shared/src/",
    "apps/server/package.json",
  ],
  rag: [
    ...SHARED,
    "apps/server/src/lib/ragEval/",
    "apps/server/src/modules/ai-memory/",
    "apps/server/src/env.ts",
    "apps/server/src/dbContext.ts",
    "apps/server/src/migrations/",
    "apps/server/src/__fixtures__/rag-eval/",
    "apps/server/vitest.rag-eval.config.ts",
    "scripts/rag-eval/",
    "apps/server/package.json",
  ],
};

/** @param {string[]} files @returns {Record<string, boolean>} */
export function scopeFor(files) {
  const out = {};
  for (const [name, prefixes] of Object.entries(SCOPES)) {
    out[name] = files.some((f) => prefixes.some((p) => f.startsWith(p)));
  }
  return out;
}

function main(argv) {
  const [base, head = "HEAD"] = argv;
  if (!base) {
    process.stderr.write("Usage: ai-eval-scope.mjs <base-sha> [head-ref]\n");
    return 2;
  }
  const files = execFileSync(
    "git",
    // --no-renames: переміщення файлу зі скоупу дає видалення старого шляху.
    ["diff", "--name-only", "--no-renames", `${base}...${head}`],
    { encoding: "utf-8" },
  )
    .split("\n")
    .filter(Boolean);
  for (const [name, hit] of Object.entries(scopeFor(files))) {
    process.stdout.write(`${name}=${hit}\n`);
  }
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
