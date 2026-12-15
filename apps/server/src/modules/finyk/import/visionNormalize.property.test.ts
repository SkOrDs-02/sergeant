import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  ImportScreenshotDraftSchema,
  ReceiptDraftResponseSchema,
} from "@sergeant/shared";
import {
  normalizeImportScreenshotResult,
  salvageRowsFromTruncatedJson,
} from "./screenshotAnalyze.js";
import { withOccurrenceIndices } from "./rowKey.js";
import { normalizeVisionResult } from "../receipts/analyze.js";

/**
 * Відповідь vision-моделі це недовірений JSON: модель галюцинує роки,
 * суми в гривнях, задовгі назви, чужі типи. Обидва нормалізатори обіцяють
 * «найкращу здогадку замість 500», тож оракул один: будь-який вхід дає
 * draft, який проходить схему відповіді хендлера.
 */

/** Значення, які модель реально плутає: числа рядком, дроби, NaN, роки поза
 * вікном, неіснуючі дати, задовгі рядки. */
const hostileScalar = fc.oneof(
  fc.constantFrom(
    null,
    true,
    false,
    0,
    -1,
    0.5,
    95.5,
    1e15,
    Number.MAX_SAFE_INTEGER + 1,
    Number.NaN,
    Infinity,
    "100",
    "",
    " ",
    "UAH",
    "USD",
    "грн",
    "980",
    "income",
    "expense",
    "1970-01-01",
    "1969-12-31",
    "2100-12-31",
    "2101-01-01",
    "2024-02-30",
    "2026-13-01",
    "00:30",
    "24:00",
    "9:05",
    "99:99",
    "__proto__",
  ),
  fc.integer(),
  fc.double(),
  fc.string({ unit: "grapheme", maxLength: 400, size: "max" }),
);

const hostileValue: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 5, arbitrary: hostileScalar },
  { weight: 1, arbitrary: fc.anything() },
);

const screenshotRow = fc.record(
  {
    date: hostileValue,
    time: hostileValue,
    amount_kopiykas: hostileValue,
    direction: hostileValue,
    description: hostileValue,
    currency: hostileValue,
    confidence: hostileValue,
    failed: hostileValue,
  },
  { requiredKeys: [] },
);

const screenshotRaw = fc.oneof(
  fc.anything(),
  fc.record(
    {
      doc_type: hostileValue,
      bank: hostileValue,
      rows: fc.oneof(
        fc.array(fc.oneof(screenshotRow, fc.anything()), { maxLength: 260 }),
        hostileValue,
      ),
    },
    { requiredKeys: [] },
  ),
);

describe("normalizeImportScreenshotResult: будь-яка відповідь моделі проходить схему", () => {
  it("draft зі скріна завжди валідний, з індексами повторів", () => {
    fc.assert(
      fc.property(screenshotRaw, fc.boolean(), (raw, truncated) => {
        const draft = normalizeImportScreenshotResult(raw, { truncated });
        const rows = withOccurrenceIndices(draft.rows);
        const parsed = ImportScreenshotDraftSchema.safeParse({
          ...draft,
          rows,
        });
        expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
        // Кожен вхідний рядок або в rows, або порахований у dropped.
        const rawRows =
          raw &&
          typeof raw === "object" &&
          Array.isArray((raw as { rows?: unknown }).rows)
            ? (raw as { rows: unknown[] }).rows.length
            : 0;
        const { failed, nonUah, unreadable } = draft.dropped;
        expect(
          draft.rows.length + failed + nonUah + unreadable,
        ).toBeLessThanOrEqual(rawRows);
      }),
      { numRuns: 400, endOnFailure: true },
    );
  });

  it("salvage з обірваного тексту не кидає і не зависає на 1 МБ", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            fc.constantFrom(
              '"rows": [',
              "{",
              "}",
              '"',
              "\\",
              ",",
              '"bank":"',
              "]",
            ),
            fc.string({ maxLength: 10 }),
          ),
          { maxLength: 300 },
        ),
        (parts) => {
          const text = parts.join("");
          const salvaged = salvageRowsFromTruncatedJson(text);
          const draft = normalizeImportScreenshotResult(salvaged);
          expect(ImportScreenshotDraftSchema.safeParse(draft).success).toBe(
            true,
          );
        },
      ),
      { numRuns: 500, endOnFailure: true },
    );
    const started = performance.now();
    salvageRowsFromTruncatedJson(`"rows": [${"{".repeat(500_000)}`);
    salvageRowsFromTruncatedJson(`"rows": [${'{"a":"\\'.repeat(100_000)}`);
    salvageRowsFromTruncatedJson(`"bank":"${"\\a".repeat(200_000)}`);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

describe("normalizeVisionResult: чек із фото завжди дає валідний draft", () => {
  const receiptRaw = fc.oneof(
    fc.anything(),
    fc.record(
      {
        store: hostileValue,
        date: hostileValue,
        time: hostileValue,
        total_kopiykas: hostileValue,
        confidence: hostileValue,
        items: fc.oneof(
          fc.array(
            fc.record(
              {
                name: hostileValue,
                qty: hostileValue,
                price_kopiykas: hostileValue,
                sum_kopiykas: hostileValue,
              },
              { requiredKeys: [] },
            ),
            { maxLength: 250 },
          ),
          hostileValue,
        ),
      },
      { requiredKeys: [] },
    ),
  );

  it("будь-який JSON моделі проходить ReceiptDraftResponseSchema", () => {
    fc.assert(
      fc.property(receiptRaw, (raw) => {
        // Відповідь моделі обмежена max_tokens (кілька десятків КБ); сирий
        // JSON понад межу rawPayload (256 КБ) модель видати не може.
        fc.pre(Buffer.byteLength(JSON.stringify(raw) ?? "") < 200_000);
        const draft = normalizeVisionResult(raw);
        const parsed = ReceiptDraftResponseSchema.safeParse({ draft });
        expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
      }),
      { numRuns: 400, endOnFailure: true },
    );
  });

  it("1 січня 1970 о 01:00 за Києвом не виводить дату чека за нижню межу схеми", () => {
    const draft = normalizeVisionResult({
      store: "АТБ",
      date: "1970-01-01",
      time: "01:00",
      total_kopiykas: 100,
      items: [],
    });
    const parsed = ReceiptDraftResponseSchema.safeParse({ draft });
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });
});
