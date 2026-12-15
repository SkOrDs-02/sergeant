// Властивості чистих функцій Monobank на довільному вході: шифрування токена
// (round-trip і відмова на будь-якому зіпсованому байті), гривнева сума за
// курсом НБУ, категорія за MCC.
import { randomBytes } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MCC_CATEGORIES } from "@sergeant/finyk-domain/constants";

import { parseKeyRing } from "../../lib/keyRing.js";
import { computeAmountUah, convertibleAccountCurrency } from "./amountUah.js";
import {
  decryptTokenWithRing,
  encryptTokenWithRing,
  webhookSecretHash,
} from "./crypto.js";
import { categorizeMcc } from "./mccCategories.js";

const ring = parseKeyRing({
  keysCsv: `v1:${randomBytes(32).toString("hex")},v2:${randomBytes(32).toString("hex")}`,
  currentVersion: "v2",
  envName: "MONO_TOKEN_ENC_KEY",
})!;

const token = fc.oneof(
  fc.string({ unit: "grapheme", maxLength: 200 }),
  fc.stringMatching(/^[A-Za-z0-9_-]{20,64}$/),
);

describe("шифрування токена Monobank", () => {
  it("round-trip будь-якого токена під поточним ключем", () => {
    fc.assert(
      fc.property(token, (t) => {
        const enc = encryptTokenWithRing(t, ring);
        expect(decryptTokenWithRing(enc, ring, enc.keyVersion)).toBe(t);
      }),
      { numRuns: 300 },
    );
  });

  it("будь-який зіпсований біт шифротексту, IV чи тегу дає відмову, а не інший токен", () => {
    fc.assert(
      fc.property(
        token,
        fc.constantFrom("ciphertext", "iv", "tag") as fc.Arbitrary<
          "ciphertext" | "iv" | "tag"
        >,
        fc.nat(),
        fc.integer({ min: 0, max: 7 }),
        (t, part, at, bit) => {
          const enc = encryptTokenWithRing(t, ring);
          const buf = Buffer.from(enc[part]);
          fc.pre(buf.length > 0);
          const i = at % buf.length;
          buf[i] = buf[i]! ^ (1 << bit);
          expect(() =>
            decryptTokenWithRing({ ...enc, [part]: buf }, ring, enc.keyVersion),
          ).toThrow();
        },
      ),
      { numRuns: 300 },
    );
  });

  it("шифротекст під одним ключем не розшифровується іншою версією кільця", () => {
    fc.assert(
      fc.property(token, (t) => {
        const enc = encryptTokenWithRing(t, ring);
        expect(() => decryptTokenWithRing(enc, ring, 1)).toThrow();
      }),
      { numRuns: 100 },
    );
  });

  it("хеш секрету вебхука: 64 hex, детермінований, різний для різних секретів", () => {
    fc.assert(
      fc.property(
        fc.string({ unit: "grapheme" }),
        fc.string({ unit: "grapheme" }),
        (a, b) => {
          expect(webhookSecretHash(a)).toMatch(/^[0-9a-f]{64}$/);
          expect(webhookSecretHash(a)).toBe(webhookSecretHash(a));
          if (a !== b)
            expect(webhookSecretHash(a)).not.toBe(webhookSecretHash(b));
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe("гривнева сума за курсом НБУ", () => {
  const amount = fc.integer({ min: -1e12, max: 1e12 });
  const code = fc.oneof(
    fc.constantFrom(980, 840, 978, 985, 826, 0, 9_999),
    fc.integer({ min: 0, max: 9_999 }),
  );
  const rate = fc.option(fc.double({ min: 0.0001, max: 500, noNaN: true }), {
    nil: null,
  });

  it("гривнева операція бере точну суму операції, інакше округлений добуток або null", () => {
    fc.assert(
      fc.property(amount, amount, code, code, rate, (a, op, cc, acc, r) => {
        const out = computeAmountUah(
          {
            amount: a,
            operationAmount: op,
            currencyCode: cc,
            accountCurrencyCode: acc,
          },
          r,
        );
        if (cc === 980) {
          expect(out).toBe(op);
          return;
        }
        if (r === null || !convertibleAccountCurrency(acc)) {
          expect(out).toBeNull();
          return;
        }
        expect(Number.isSafeInteger(out)).toBe(true);
        expect(Math.abs(out! - a * r)).toBeLessThanOrEqual(
          0.5 + Math.abs(a * r) * 1e-15,
        );
      }),
      { numRuns: 500 },
    );
  });
});

describe("категорія за MCC", () => {
  it("тотальна на 0..99999: null або відомий id категорії", () => {
    const known = new Set(MCC_CATEGORIES.map((c) => c.id));
    for (let mcc = 0; mcc <= 99_999; mcc++) {
      const slug = categorizeMcc(mcc);
      if (slug !== null && !known.has(slug))
        throw new Error(`MCC ${mcc} -> ${slug}`);
    }
    expect(categorizeMcc(0)).toBeNull();
  });

  it("жоден MCC не належить двом категоріям (інакше перемагає порядок у масиві)", () => {
    const owner = new Map<number, string>();
    const clashes: string[] = [];
    for (const cat of MCC_CATEGORIES) {
      for (const mcc of cat.mccs ?? []) {
        const prev = owner.get(mcc);
        if (prev !== undefined && prev !== cat.id)
          clashes.push(`${mcc}: ${prev}/${cat.id}`);
        owner.set(mcc, cat.id);
      }
    }
    expect(clashes).toEqual([]);
  });
});
