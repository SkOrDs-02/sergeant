/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Курси до гривні для валютних підписок («Можна сьогодні» і підсумок
 * підписок, OD-29-5, рішення власника 2026-11-29).
 *
 * AI-CONTEXT: окремого джерела курсів у застосунку немає, нового мережевого
 * запиту рішення забороняє. Є курс, який сервер уже віддав разом з операціями
 * валютних карток Monobank (`fxRate: { uahPerUnit, date }` + валюта рахунку
 * `accountCurrencyCode`, finyk-fx-nbu.md): це курс НБУ на день операції, а не
 * біржовий курс Monobank. Для кожної валюти беремо ОСТАННІЙ за датою. Хто не
 * має валютної картки, курсу не має, і така підписка лишається поза нормою.
 */
import type { FxRates } from "@sergeant/finyk-domain/domain/subscriptionUtils";

/** Останній за датою придатний курс кожної валюти з наявних операцій. */
export function latestFxRatesFromTransactions(
  transactions: readonly unknown[] | null | undefined,
): FxRates {
  const best = new Map<number, { rate: number; date: string }>();
  for (const raw of transactions ?? []) {
    if (!raw || typeof raw !== "object") continue;
    const tx = raw as { accountCurrencyCode?: unknown; fxRate?: unknown };
    const code = tx.accountCurrencyCode;
    const fx = tx.fxRate as { uahPerUnit?: unknown; date?: unknown } | null;
    if (typeof code !== "number" || !Number.isInteger(code)) continue;
    if (
      !fx ||
      typeof fx.uahPerUnit !== "number" ||
      typeof fx.date !== "string"
    ) {
      continue;
    }
    if (!Number.isFinite(fx.uahPerUnit) || fx.uahPerUnit <= 0) continue;
    const prev = best.get(code);
    if (!prev || fx.date > prev.date) {
      best.set(code, { rate: fx.uahPerUnit, date: fx.date });
    }
  }
  const out: Record<number, number> = {};
  for (const [code, { rate }] of best) out[code] = rate;
  return out;
}
