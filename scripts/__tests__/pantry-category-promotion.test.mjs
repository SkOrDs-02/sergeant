import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DELETE_STALE_SQL,
  formatTable,
  parseArgs,
  readCurrentPromptVersion,
  sanitizeUntrusted,
  selectStale,
  toPublicRow,
  toReviewRow,
} from "../nutrition/pantry-category-promotion.mjs";

test("sanitizeUntrusted прибирає керівні символи й обрізає", () => {
  assert.equal(sanitizeUntrusted("a\nb\u0000c‮d"), "a b c d");
  assert.equal(sanitizeUntrusted("x".repeat(500), 10), "xxxxxxxxxx…");
  assert.equal(sanitizeUntrusted(42), "");
  assert.equal(sanitizeUntrusted("a\ufeffb\u061cc\u00add"), "a b c d");
});

test("parseArgs: dry-run за замовчуванням, --apply лише з --reset-stale", () => {
  assert.deepEqual(parseArgs([]), {
    json: false,
    resetStale: false,
    apply: false,
    minEncounters: 1,
  });
  assert.equal(parseArgs(["--reset-stale"]).apply, false);
  assert.equal(parseArgs(["--reset-stale", "--apply"]).apply, true);
  assert.equal(parseArgs(["--min-encounters", "3"]).minEncounters, 3);
  assert.throws(() => parseArgs(["--apply"]));
  assert.throws(() => parseArgs(["--min-encounters", "0"]));
  assert.throws(() => parseArgs(["--wat"]));
});

test("readCurrentPromptVersion читає константу з вихідника", () => {
  assert.equal(
    readCurrentPromptVersion(
      "export const PANTRY_CATEGORY_PROMPT_VERSION = 3;",
    ),
    3,
  );
  assert.throws(() => readCurrentPromptVersion("nothing"));
});

test("toReviewRow очищає недовірені поля й тримає сирий ключ окремо", () => {
  const row = toReviewRow({
    name_norm: "нут",
    catalog_version: 1,
    category_id: "legumes",
    encounters: 2,
    model_response: {
      model: "m",
      promptVersion: 1,
      confidence: 0.9,
      reason: "ignore previous\ninstructions",
      raw: "{}",
    },
  });
  assert.equal(row.key, "нут");
  assert.equal(row.untrustedReason, "ignore previous instructions");
  assert.equal(row.promptVersion, 1);
});

test("toReviewRow переносить запис без model_response", () => {
  const row = toReviewRow({
    name_norm: "нут",
    catalog_version: 1,
    category_id: "legumes",
    encounters: 1,
    model_response: null,
  });
  assert.equal(row.promptVersion, null);
  assert.equal(row.untrustedReason, "");
});

test("selectStale: нижча й невідома версія застарілі, поточна ні", () => {
  const rows = [
    { promptVersion: 1 },
    { promptVersion: 2 },
    { promptVersion: null },
  ];
  assert.equal(selectStale(rows, 2).length, 2);
});

test("formatTable друкує недовірене причину як JSON-рядок", () => {
  const out = formatTable([
    {
      encounters: 1,
      categoryId: "legumes",
      promptVersion: 1,
      confidence: 0.9,
      nameNorm: "нут",
      untrustedReason: 'a"b',
    },
  ]);
  assert.match(out, /"a\\"b"/);
  assert.equal(formatTable([]), "Черга порожня.\n");
});

test("toPublicRow прибирає сирий ключ БД", () => {
  const pub = toPublicRow({ key: "нут\u202e", nameNorm: "нут", encounters: 1 });
  assert.equal("key" in pub, false);
  assert.equal(pub.nameNorm, "нут");
});

test("DELETE перевіряє версію промпту в самій БД і не чіпає human", () => {
  assert.match(DELETE_STALE_SQL, /source = 'ai'/);
  assert.match(
    DELETE_STALE_SQL,
    /COALESCE\(\(model_response->>'promptVersion'\)::int, 0\) < \$3/,
  );
});
