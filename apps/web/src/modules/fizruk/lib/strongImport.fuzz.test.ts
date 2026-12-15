/**
 * Strong CSV на довільних рядках: порожні клітинки, зайві колонки в
 * довільному порядку, BOM, коми й лапки в назвах, CRLF, роздільник `;`,
 * одиниці дистанції, повторні блоки вправи. Парсер не кидає на рядках з
 * датою й назвою, і кожен рядок або стає підходом, або пораховано пропущеним.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { EMPTY_FIZRUK_DUAL_WRITE_STATE } from "./fizrukDualWriteState";
import type { StrongDistanceUnit } from "./strongDistanceUnit";
import {
  buildStrongImportState,
  matchStrongExercises,
  parseStrongWorkoutCsv,
} from "./strongImport";

const RUNS = { numRuns: 150 };

const COLUMNS = [
  "Date",
  "Workout Name",
  "Duration",
  "Exercise Name",
  "Set Order",
  "Weight",
  "Reps",
  "Distance",
  "Seconds",
  "RPE",
] as const;
type Column = (typeof COLUMNS)[number];

const textArb = fc.string({
  unit: fc.constantFrom("a", "Б", " ", ",", ";", '"', "\n", "-", "1"),
  maxLength: 12,
});
const nameArb = textArb.filter((s) => s.trim().length > 0);
const numCell = fc.oneof(
  fc.constant(""),
  fc.constant("  "),
  fc.integer({ min: -50, max: 500 }).map(String),
  fc.double({ min: -10, max: 500, noNaN: true }).map((n) => n.toFixed(2)),
  fc.constantFrom("abc", "1e400", "NaN", "Infinity", "-0"),
);

const rowArb = fc.record({
  Date: fc.constantFrom(
    "2024-03-04 07:00:00",
    "2024-03-05 18:30:00",
    " 2024-03-06 06:15:00 ",
  ),
  "Workout Name": textArb,
  Duration: fc.constantFrom("", "34s", "1h 12m", "45m", "1:02:03", "xx"),
  "Exercise Name": nameArb,
  "Set Order": fc.oneof(
    fc.integer({ min: 1, max: 12 }).map(String),
    fc.constantFrom("W", "D", "F", "f", "Rest Timer", "", "x", "2.6"),
  ),
  Weight: numCell,
  Reps: numCell,
  Distance: numCell,
  Seconds: numCell,
  RPE: numCell,
});
type Row = Record<Column, string>;

const fileArb = fc.record({
  rows: fc.array(rowArb, { maxLength: 40 }),
  extra: fc.array(fc.constantFrom("Notes", "Workout Notes", "Weight Unit"), {
    maxLength: 3,
  }),
  order: fc
    .shuffledSubarray([...COLUMNS], { minLength: COLUMNS.length })
    .map((c) => c as Column[]),
  delimiter: fc.constantFrom(",", ";"),
  bom: fc.boolean(),
  crlf: fc.boolean(),
  quoteAll: fc.boolean(),
  unit: fc.constantFrom<StrongDistanceUnit>("m", "km", "mi"),
});
type File = typeof fileArb extends fc.Arbitrary<infer T> ? T : never;

function cell(value: string, delimiter: string, quoteAll: boolean): string {
  const needs = quoteAll || /[",;\n\r]/.test(value) || value !== value.trim();
  return needs ? `"${value.replace(/"/g, '""')}"` : value;
}

function toCsv(file: File): string {
  const header = [...file.order, ...file.extra];
  const eol = file.crlf ? "\r\n" : "\n";
  const lines = [
    header.join(file.delimiter),
    ...file.rows.map((row: Row) =>
      header
        .map((h) =>
          cell(
            (COLUMNS as readonly string[]).includes(h) ? row[h as Column] : "z",
            file.delimiter,
            file.quoteAll,
          ),
        )
        .join(file.delimiter),
    ),
  ];
  return (file.bom ? "﻿" : "") + lines.join(eol) + eol;
}

function isSetRow(row: Row): boolean {
  const v = row["Set Order"].trim().toUpperCase();
  return (
    row["Set Order"].trim() !== "Rest Timer" &&
    v !== "" &&
    (["W", "D", "F"].includes(v) || Number.isFinite(Number(v)))
  );
}

describe("Strong CSV: фазинг рядків і заголовків", () => {
  it("не кидає, і кожен рядок або підхід, або пораховано пропущеним", () => {
    fc.assert(
      fc.property(fileArb, (file) => {
        const draft = parseStrongWorkoutCsv(toCsv(file), "kg", file.unit);
        expect(
          draft.setCount +
            draft.skippedRestTimerRows +
            (draft.skippedInvalidRows ?? 0),
        ).toBe(file.rows.length);
        expect(draft.setCount).toBe(file.rows.filter(isSetRow).length);

        const perPair = new Map<string, number>();
        for (const row of file.rows.filter(isSetRow)) {
          const key = `${row.Date.trim()}|${row["Exercise Name"].trim()}`;
          perPair.set(key, (perPair.get(key) ?? 0) + 1);
        }
        let total = 0;
        for (const w of draft.workouts) {
          for (const item of w.items) {
            const key = `${w.strongDate}|${item.strongName}`;
            expect(item.sets.length).toBe(perPair.get(key));
            total += item.sets.length;
            for (const s of item.sets) {
              for (const n of [s.weightKg, s.reps, s.distanceM, s.seconds]) {
                expect(Number.isFinite(n) && n >= 0).toBe(true);
              }
              expect(Number.isInteger(s.distanceM)).toBe(true);
            }
          }
          expect(Number.isNaN(Date.parse(w.endedAt))).toBe(false);
        }
        expect(total).toBe(draft.setCount);
      }),
      RUNS,
    );
  });

  it("імпорт у стан кладе всі підходи зіставлених вправ", () => {
    fc.assert(
      fc.property(fileArb, (file) => {
        const draft = parseStrongWorkoutCsv(toCsv(file), "lb", file.unit);
        const selection = Object.fromEntries(
          draft.exerciseNames.map((n) => [n, "bench_press_barbell"]),
        );
        const { next, importedSetCount } = buildStrongImportState(
          EMPTY_FIZRUK_DUAL_WRITE_STATE,
          draft,
          matchStrongExercises(draft),
          selection,
          "user-a",
        );
        expect(importedSetCount).toBe(draft.setCount);
        const stored = next.workouts.reduce(
          (n, w) => n + w.items.reduce((m, it) => m + it.sets.length, 0),
          0,
        );
        expect(stored).toBe(draft.setCount);
      }),
      RUNS,
    );
  });
});
