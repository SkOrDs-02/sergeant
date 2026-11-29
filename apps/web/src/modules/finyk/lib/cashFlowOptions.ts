/**
 * Last validated: 2026-11-29
 * Status: Scaffolded
 *
 * Опції руху готівки «у зворотний бік» (IW3 п.6): «Внесення на картку
 * зменшує готівку» і «Часткова видача банкомата». Обидві вимкнені за
 * замовчуванням (`CashFlowOptions` у домені).
 *
 * AI-CONTEXT: UI-заготовка за прапорцем, ВИМКНЕНА. Причина: стан готівки
 * (`CashOnHandState`, `sanitizeCashOnHand`) не має поля для цих опцій, а
 * `sanitize` викидає будь-які невідомі ключі, тож перемикач нічого б не
 * зберіг. Щоб увімкнути: у домені `CashOnHandState.flowOptions?:
 * { countDeposits?: boolean; countPartialReversals?: boolean }` + рядок у
 * `sanitizeCashOnHand` (зберігати лише `true`-значення), потім у
 * `useStorage.ts` прокинути `cash.cashFlowOptions` / `cash.cashDepositTxIds` /
 * `cash.toggleCashIgnoreDeposit` / `cash.setCashFlowOption` і додати
 * `cash.cashFlowExcludedTxIds` у `excludedTxIds`, і лише тоді поставити
 * `true` нижче й прибрати прапорець.
 */
import type { CashFlowOptions } from "@sergeant/finyk-domain/domain/cashOnHand";

export const CASH_FLOW_OPTIONS_ENABLED = false as boolean;

export type CashFlowOptionKey = keyof CashFlowOptions;

/** Опції зі стану готівки; без прапорця чи поля повертає `undefined`. */
export function readCashFlowOptions(
  cash: object | null | undefined,
): CashFlowOptions | undefined {
  if (!CASH_FLOW_OPTIONS_ENABLED || !cash) return undefined;
  const raw = (cash as { flowOptions?: unknown }).flowOptions;
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  return {
    countDeposits: r["countDeposits"] === true,
    countPartialReversals: r["countPartialReversals"] === true,
  };
}
