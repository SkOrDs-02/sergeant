import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { normalizeFinykBackup } from "../backup";
import {
  calcDebtRemaining,
  calcReceivableRemaining,
  getDebtEffectiveTotal,
  type Debt,
  type LinkedTxRole,
  type Receivable,
} from "./debtEngine";
import { manualLinkKey } from "./debtLinkKeys";

const ROLE = fc.constantFrom<LinkedTxRole>("source", "increase", "payment");
// Гривні з копійками, як у знімку привʼязки.
const UAH = fc.integer({ min: 0, max: 50_000_000 }).map((k) => k / 100);

const linksArb = fc.uniqueArray(
  fc.record({
    id: fc.string({ minLength: 1, maxLength: 5 }),
    role: ROLE,
    amount: UAH,
  }),
  { selector: (l) => l.id, maxLength: 12 },
);

function debtOf(
  total: number,
  links: { id: string; role: LinkedTxRole; amount: number }[],
): Debt {
  return {
    id: "d",
    amount: 0,
    totalAmount: total,
    linkedTxIds: links.map((l) => l.id),
    txLinks: Object.fromEntries(
      links.map((l) => [l.id, { role: l.role, amount: l.amount }]),
    ),
  };
}

function oracleMinor(
  total: number,
  links: { role: LinkedTxRole; amount: number }[],
): number {
  const sum = (r: LinkedTxRole) =>
    links
      .filter((l) => l.role === r)
      .reduce((s, l) => s + Math.round(l.amount * 100), 0);
  const effective =
    Math.max(Math.round(total * 100), sum("source")) + sum("increase");
  return Math.max(0, effective - sum("payment"));
}

describe("debtEngine: залишок за каноном § 4a", () => {
  it("max(база, Σ source) + Σ increase − Σ payment, не нижче нуля, до копійки", () => {
    fc.assert(
      fc.property(UAH, linksArb, (total, links) => {
        const remaining = calcDebtRemaining(debtOf(total, links));
        expect(Number.isFinite(remaining)).toBe(true);
        expect(Object.is(remaining, -0)).toBe(false);
        expect(Math.round(remaining * 100)).toBe(oracleMinor(total, links));
      }),
    );
  });

  it("порядок привʼязок не впливає на суму", () => {
    fc.assert(
      fc.property(UAH, linksArb, (total, links) => {
        const a = calcDebtRemaining(debtOf(total, links));
        const b = calcDebtRemaining(debtOf(total, [...links].reverse()));
        expect(b).toBe(a);
      }),
    );
  });

  it("ручний запис під двома ключами (X і manual_X) гасить борг один раз", () => {
    fc.assert(
      fc.property(UAH, UAH, (total, pay) => {
        const once: Debt = {
          id: "d",
          amount: 0,
          totalAmount: total,
          linkedTxIds: [manualLinkKey("e1")],
          txLinks: { [manualLinkKey("e1")]: { role: "payment", amount: pay } },
        };
        const twice: Debt = {
          ...once,
          linkedTxIds: ["e1", manualLinkKey("e1")],
          txLinks: {
            e1: { role: "payment", amount: pay },
            [manualLinkKey("e1")]: { role: "payment", amount: pay },
          },
        };
        expect(calcDebtRemaining(twice)).toBe(calcDebtRemaining(once));
      }),
    );
  });

  it("дебіторка: та сама формула з базою `amount`", () => {
    fc.assert(
      fc.property(UAH, linksArb, (base, links) => {
        const r: Receivable = {
          id: "r",
          amount: base,
          linkedTxIds: links.map((l) => l.id),
          txLinks: Object.fromEntries(
            links.map((l) => [l.id, { role: l.role, amount: l.amount }]),
          ),
        };
        expect(Math.round(calcReceivableRemaining(r) * 100)).toBe(
          oracleMinor(base, links),
        );
      }),
    );
  });
});

describe("debtEngine: запис, що пройшов імпорт бекапу", () => {
  // Бекап перевіряє в боргах лише `id`; сума лишається такою, як у файлі.
  // Нечислова сума не має перетворювати залишок і розклад на NaN.
  it.each([
    ["рядок з пробілом", "1 500"],
    ["нечислове", "abc"],
    ["обʼєкт", { uah: 10 }],
  ])("totalAmount %s: залишок скінченний", (_label, raw) => {
    const backup = normalizeFinykBackup({
      manualDebts: [{ id: "d", totalAmount: raw }],
    });
    const debt = (backup.manualDebts ?? [])[0] as Debt;
    expect(Number.isFinite(getDebtEffectiveTotal(debt))).toBe(true);
    expect(Number.isFinite(calcDebtRemaining(debt))).toBe(true);
  });

  it("дебіторка з нечисловою сумою: залишок скінченний", () => {
    const backup = normalizeFinykBackup({
      receivables: [{ id: "r", amount: "сто" }],
    });
    const r = (backup.receivables ?? [])[0] as Receivable;
    expect(Number.isFinite(calcReceivableRemaining(r))).toBe(true);
  });

  it("знімок привʼязки з нечисловою сумою не отруює залишок", () => {
    const debt = {
      id: "d",
      amount: 0,
      totalAmount: 100,
      linkedTxIds: ["t"],
      txLinks: { t: { role: "payment", amount: "x" as unknown as number } },
    } as Debt;
    expect(calcDebtRemaining(debt)).toBe(100);
  });
});
