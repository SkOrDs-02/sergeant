import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { AMOUNT_MINOR_MAX } from "@sergeant/shared";
import {
  inferDecimalSeparator,
  parseSignedAmountKopiykas,
} from "./csvParser.js";

/**
 * Властивості парсера суми виписки. Оракул для round-trip незалежний: сума в
 * копійках форматується так, як її друкують банки й Excel з різними
 * локалями, і мусить повернутись тим самим цілим числом.
 */

const kopiykas = fc.integer({ min: -AMOUNT_MINOR_MAX, max: AMOUNT_MINOR_MAX });

function groupThousands(int: string, sep: string): string {
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
}

type Style =
  | "plainDot"
  | "plainComma"
  | "spaceComma"
  | "nbspComma"
  | "dotComma"
  | "commaDot"
  | "paren"
  | "unicodeMinus"
  | "currency";

function format(k: number, style: Style): string {
  const abs = Math.abs(k);
  const int = String(Math.floor(abs / 100));
  const frac = String(abs % 100).padStart(2, "0");
  const neg = k < 0;
  switch (style) {
    case "plainDot":
      return `${neg ? "-" : ""}${int}.${frac}`;
    case "plainComma":
      return `${neg ? "-" : ""}${int},${frac}`;
    case "spaceComma":
      return `${neg ? "-" : ""}${groupThousands(int, " ")},${frac}`;
    case "nbspComma":
      return `${neg ? "-" : ""}${groupThousands(int, " ")},${frac}`;
    case "dotComma":
      return `${neg ? "-" : ""}${groupThousands(int, ".")},${frac}`;
    case "commaDot":
      return `${neg ? "-" : ""}${groupThousands(int, ",")}.${frac}`;
    case "paren":
      return neg
        ? `(${groupThousands(int, " ")},${frac})`
        : `${groupThousands(int, " ")},${frac}`;
    case "unicodeMinus":
      return `${neg ? "−" : ""}${int},${frac}`;
    case "currency":
      return `${neg ? "-" : ""}${int}.${frac} грн`;
  }
}

const style = fc.constantFrom<Style>(
  "plainDot",
  "plainComma",
  "spaceComma",
  "nbspComma",
  "dotComma",
  "commaDot",
  "paren",
  "unicodeMinus",
  "currency",
);

describe("parseSignedAmountKopiykas: round-trip форматів банків", () => {
  it("будь-яка сума з двома знаками дробу повертається до копійки", () => {
    fc.assert(
      fc.property(kopiykas, style, (k, s) => {
        const raw = format(k, s);
        // Нуль зі знаком мінус не має напрямку, тож очікуємо саме 0.
        expect(parseSignedAmountKopiykas(raw)).toBe(k === 0 ? 0 : k);
      }),
      { numRuns: 2000 },
    );
  });

  it("підказка decimalComma не змінює однозначну клітинку", () => {
    fc.assert(
      fc.property(kopiykas, style, fc.boolean(), (k, s, hint) => {
        const raw = format(k, s);
        expect(parseSignedAmountKopiykas(raw, { decimalComma: hint })).toBe(
          parseSignedAmountKopiykas(raw),
        );
      }),
      { numRuns: 1000 },
    );
  });

  it("колонка одного стилю: висновок роздільника + парсинг дають вихідні суми", () => {
    const commaStyle = fc.constantFrom<Style>(
      "plainComma",
      "spaceComma",
      "dotComma",
    );
    const dotStyle = fc.constantFrom<Style>("plainDot", "commaDot");
    fc.assert(
      fc.property(
        fc.array(kopiykas, { minLength: 1, maxLength: 40 }),
        fc.oneof(commaStyle, dotStyle),
        (column, s) => {
          const raws = column.map((k) => format(k, s));
          const inferred = inferDecimalSeparator(raws);
          expect(inferred).not.toBe("mixed");
          const decimalComma =
            inferred === undefined ? undefined : inferred === ",";
          raws.forEach((raw, i) => {
            const k = column[i] ?? 0;
            expect(parseSignedAmountKopiykas(raw, { decimalComma })).toBe(
              k === 0 ? 0 : k,
            );
          });
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe("parseSignedAmountKopiykas: довільний вхід", () => {
  const hostile = fc.oneof(
    fc.string({ unit: "binary", maxLength: 80 }),
    fc.stringMatching(/^[-+()\s\d.,]{0,40}$/),
    fc.constantFrom(
      "=1+2",
      "+380501234567",
      "@SUM(A1:A9)",
      "-0",
      "-0,00",
      "(0)",
      "1e3",
      "0x10",
      "Infinity",
      "NaN",
      "--5",
      "+-5",
      "(-5)",
      "9".repeat(400),
      `${"9".repeat(17)}.99`,
      "1,234",
      "1.234",
      "0,123",
    ),
  );

  it("ніколи не кидає і не повертає -0, NaN, дріб чи небезпечне ціле", () => {
    fc.assert(
      fc.property(hostile, fc.option(fc.boolean()), (raw, hint) => {
        const value = parseSignedAmountKopiykas(raw, {
          decimalComma: hint ?? undefined,
        });
        if (value === null) return;
        expect(Number.isSafeInteger(value)).toBe(true);
        expect(Object.is(value, -0)).toBe(false);
      }),
      { numRuns: 3000 },
    );
  });

  it("formula-префікси не стають сумою зі знаком плюс", () => {
    for (const raw of ["=100", "@100", "=-100", "+=100"]) {
      expect(parseSignedAmountKopiykas(raw)).toBeNull();
    }
  });

  it("ReDoS: 100 тис. символів парсяться під часовою стелею", () => {
    const inputs = [
      "1".repeat(100_000),
      "1,".repeat(50_000),
      "1 ".repeat(50_000) + "x",
      "(".repeat(50_000) + "1" + ")".repeat(50_000),
      "грн".repeat(33_000),
    ];
    const started = performance.now();
    for (const raw of inputs) parseSignedAmountKopiykas(raw);
    inferDecimalSeparator(inputs);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
