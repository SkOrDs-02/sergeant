import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ReceiptLookupRequestSchema } from "@sergeant/shared/schemas";

import { parseDpsReceiptQrUrl } from "./receiptQr";

const FIELD_CHARS =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.-".split("");
const fieldArb = fc
  .array(fc.constantFrom(...FIELD_CHARS), { minLength: 1, maxLength: 64 })
  .map((cs) => cs.join(""));
const fieldsArb = fc.record({
  fn: fieldArb,
  id: fieldArb,
  date: fieldArb,
  time: fieldArb,
  sm: fieldArb,
});

const BASE = "https://cabinet.tax.gov.ua/cashregs/check";

describe("parseDpsReceiptQrUrl: стрес", () => {
  it("будь-який рядок: або null, або тіло, яке приймає серверна схема", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.fullUnicodeString({ maxLength: 300 }),
          fc
            .tuple(
              fc.constantFrom(
                BASE,
                `${BASE}/`,
                "https://CABINET.TAX.GOV.UA/cashregs/check",
                "https://cabinet.tax.gov.ua:443/cashregs/check",
                "https://user:pw@cabinet.tax.gov.ua/cashregs/check",
                "https://cabinet.tax.gov.ua.evil.com/cashregs/check",
                "https://cabinet.tax.gov.ua/cashregs/../cashregs/check",
                "javascript:alert(1)//cabinet.tax.gov.ua/cashregs/check",
              ),
              fc.array(
                fc.tuple(
                  fc.constantFrom("fn", "id", "date", "time", "sm", "x"),
                  fc.fullUnicodeString({ maxLength: 70 }),
                ),
                { maxLength: 8 },
              ),
            )
            .map(
              ([base, pairs]) =>
                `${base}?${pairs.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`,
            ),
        ),
        (raw) => {
          const parsed = parseDpsReceiptQrUrl(raw);
          if (parsed === null) return;
          expect(ReceiptLookupRequestSchema.safeParse(parsed).success).toBe(
            true,
          );
          const url = new URL(raw.trim());
          expect(url.hostname).toBe("cabinet.tax.gov.ua");
          expect(url.protocol).toBe("https:");
        },
      ),
    );
  });

  it("справжній QR із довільними валідними полями читається без втрат", () => {
    fc.assert(
      fc.property(
        fieldsArb,
        fc.constantFrom("", " ", "\n", "\t "),
        fc.boolean(),
        (fields, ws, shuffle) => {
          const keys = Object.keys(fields) as (keyof typeof fields)[];
          if (shuffle) keys.reverse();
          const qs = keys
            .map((k) => `${k}=${encodeURIComponent(fields[k])}`)
            .join("&");
          expect(parseDpsReceiptQrUrl(`${ws}${BASE}?${qs}${ws}`)).toEqual(
            fields,
          );
        },
      ),
    );
  });

  it("дубль ключа: перше значення, а не склеєне чи останнє", () => {
    expect(
      parseDpsReceiptQrUrl(`${BASE}?fn=1&id=2&date=3&time=4&sm=5&fn=9`)?.fn,
    ).toBe("1");
  });

  it("дуже довгий рядок не кидає і не зависає", () => {
    const huge = `${BASE}?fn=${"a".repeat(200_000)}&id=1&date=1&time=1&sm=1`;
    expect(parseDpsReceiptQrUrl(huge)).toBeNull();
    expect(parseDpsReceiptQrUrl("%".repeat(100_000))).toBeNull();
  });
});
