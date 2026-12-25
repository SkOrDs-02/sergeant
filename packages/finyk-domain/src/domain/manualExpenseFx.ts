/**
 * Last validated: 2026-12-25
 * Status: Active
 *
 * Валюта ручного запису (спека `docs/work/specs/finyk-manual-expense-currency.md`).
 *
 * AI-CONTEXT: канонічна сума запису лишається в гривні (`amount`), а валюта
 * їде поруч у `fx`. Тому ліміти, підсумки, експорт і старі клієнти рахують
 * запис як звичайний гривневий, і нічого про курс не знають.
 */
import { CURRENCY } from "../constants.js";

/** Валюти форми в порядку вибору; коди збігаються з курсами НБУ сервера. */
export const MANUAL_FX_CURRENCY_CODES = {
  USD: CURRENCY.USD as 840,
  EUR: CURRENCY.EUR as 978,
  PLN: 985,
  GBP: 826,
  CHF: 756,
  CZK: 203,
} as const;

export type ManualFxCurrency = keyof typeof MANUAL_FX_CURRENCY_CODES;

export interface ManualExpenseFx {
  currency: ManualFxCurrency;
  /** Сума у валюті, одиниці (12.5 = 12 доларів 50 центів), без знака. */
  amount: number;
  uahPerUnit: number;
  /** День курсу НБУ, `YYYY-MM-DD`. Відсутній, коли курс вписала людина. */
  asOf?: string;
}

export function isManualFxCurrency(value: unknown): value is ManualFxCurrency {
  return (
    typeof value === "string" && Object.hasOwn(MANUAL_FX_CURRENCY_CODES, value)
  );
}

/**
 * Гривні за курсом, з копійками. `toFixed(6)` прибирає похибку двійкового
 * множення: `100 × 1.005` дає 100.49999999999999 і без нього губить копійку.
 */
export function manualFxToUah(amount: number, uahPerUnit: number): number {
  const kopiykas = Math.round(amount * 100) * uahPerUnit;
  return Math.round(Number(kopiykas.toFixed(6))) / 100;
}

const isPositive = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n > 0;

/** Валюта запису зі сховища; `null` для гривневого чи пошкодженого. */
export function readManualFx(value: unknown): ManualExpenseFx | null {
  if (!value || typeof value !== "object") return null;
  const { currency, amount, uahPerUnit, asOf } = value as Partial<
    Record<keyof ManualExpenseFx, unknown>
  >;
  if (
    !isManualFxCurrency(currency) ||
    !isPositive(amount) ||
    !isPositive(uahPerUnit)
  ) {
    return null;
  }
  return {
    currency,
    amount,
    uahPerUnit,
    ...(typeof asOf === "string" && asOf !== "" ? { asOf } : {}),
  };
}
