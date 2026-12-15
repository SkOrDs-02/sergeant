// @vitest-environment node
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ReceiptDraft } from "@sergeant/api-client";

import {
  fixLeadingDecimalAmount,
  isExpenseDayPlaceholder,
  toExpenseInstant,
} from "./manualExpenseForm";
import { draftDateKey, updateDraftDate } from "./receiptDraftEdit";
import { manualExpenseDayKey } from "../pages/transactions/transactionsLib";

const kyivDay = (ms: number) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Kyiv",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));

const nowArb = fc
  .integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2030, 11, 31) })
  .map((ms) => new Date(ms));
const dayArb = fc
  .integer({ min: 0, max: 365 * 12 })
  .map((d) =>
    new Date(Date.UTC(2019, 0, 1) + d * 86_400_000).toISOString().slice(0, 10),
  );

describe("день ручного запису: обраний день не зсувається", () => {
  it("будь-який день і будь-яке «зараз»: запис групується саме в обраний київський день", () => {
    fc.assert(
      fc.property(dayArb, nowArb, (day, now) => {
        const iso = toExpenseInstant(day, now);
        expect(manualExpenseDayKey(iso)).toBe(day);
        expect(kyivDay(Date.parse(iso))).toBe(day);
      }),
      { numRuns: 500 },
    );
  });

  it("сьогодні зберігає справжню мить, інший день стає плейсхолдером без часу", () => {
    fc.assert(
      fc.property(nowArb, dayArb, (now, other) => {
        const today = kyivDay(now.getTime());
        expect(toExpenseInstant(today, now)).toBe(now.toISOString());
        fc.pre(other !== today);
        expect(
          isExpenseDayPlaceholder(Date.parse(toExpenseInstant(other, now))),
        ).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  it("дата чека: зміна дня на review-екрані й читання назад дають той самий день", () => {
    const draft = {
      store: "",
      totalKopiykas: 0,
      items: [],
      purchasedAt: "2026-01-01T10:00:00.000Z",
      source: "vision",
    } as unknown as ReceiptDraft;
    fc.assert(
      fc.property(dayArb, (day) => {
        expect(draftDateKey(updateDraftDate(draft, day))).toBe(day);
      }),
      { numRuns: 300 },
    );
  });

  it("сміттєва дата не стає днем: null, а не Invalid Date чи 1970", () => {
    for (const bad of ["", "not-a-date", "2026-13-45", undefined, null]) {
      expect(manualExpenseDayKey(bad)).toBeNull();
    }
  });
});

describe("сума з UA-клавіатури", () => {
  it("«,5» і «.5» стають «0.5», а будь-який інший рядок не змінюється, крім нормалізації", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("", "+", "-"),
        fc.constantFrom(",", "."),
        fc.integer({ min: 0, max: 99 }),
        (sign, sep, frac) => {
          const raw = `${sign}${sep}${frac}`;
          const fixed = fixLeadingDecimalAmount(raw);
          expect(fixed.startsWith(`${sign}0`)).toBe(true);
          expect(fixed.endsWith(String(frac))).toBe(true);
        },
      ),
    );
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 9 }),
        fc.string({ maxLength: 12 }),
        (d, tail) => {
          const raw = `${d}${tail}`;
          expect(fixLeadingDecimalAmount(raw)).toBe(raw);
        },
      ),
    );
  });
});
