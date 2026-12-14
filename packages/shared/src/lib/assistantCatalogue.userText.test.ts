import { describe, it, expect } from "vitest";
import { ASSISTANT_CAPABILITIES } from "./assistantCatalogue";

// Тексти каталогу бачить людина: жодної мови інструментів. Технічні підказки
// для моделі живуть лише в `aiHint`.
const LATIN_ALLOWLIST = new Set([
  "monobank",
  "privatbank",
  "usd",
  "bolt",
  "netflix",
  "push",
  "pull",
  "legs",
  "pdf",
  "csv",
  "json",
]);
const FORBIDDEN_TOKENS = [
  /read-only/i,
  /\bvs\b/i,
  /\bstreak\b/i,
  /dry_run/i,
  /\bpreview\b/i,
  /\bmacro\b/i,
];

function userTexts(c: (typeof ASSISTANT_CAPABILITIES)[number]): string[] {
  return [
    c.label,
    c.shortLabel,
    c.progressLabel,
    c.description,
    ...c.examples,
  ].filter((t): t is string => typeof t === "string");
}

describe("assistantCatalogue user-visible text", () => {
  it("has no tool-language in label, description, examples", () => {
    const bad: string[] = [];
    for (const c of ASSISTANT_CAPABILITIES) {
      for (const t of userTexts(c)) {
        const words = t.match(/[A-Za-z]{3,}/g) ?? [];
        for (const w of words) {
          if (!LATIN_ALLOWLIST.has(w.toLowerCase())) bad.push(`${c.id}: ${w}`);
        }
        if (/[A-Za-z]+_[A-Za-z_]+/.test(t)) bad.push(`${c.id}: underscore`);
        for (const re of FORBIDDEN_TOKENS) {
          if (re.test(t)) bad.push(`${c.id}: ${re}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});
