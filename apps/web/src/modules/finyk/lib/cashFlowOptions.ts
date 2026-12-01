/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Опції руху готівки «у зворотний бік» (IW3 п.6): «Внесення на картку
 * зменшує готівку» і «Часткова видача банкомата». Обидві вимкнені за
 * замовчуванням (`CashFlowOptions` у домені).
 *
 * AI-CONTEXT: стан живе в `CashOnHandState.flowOptions` (домен зберігає лише
 * `true`, дельта синку - LWW-скаляри на прапорець). `CASH_FLOW_OPTIONS_ENABLED`
 * лишився аварійним вимикачем читання: з `false` опції нічого не змінюють.
 */
import type { CashFlowOptions } from "@sergeant/finyk-domain/domain/cashOnHand";

export const CASH_FLOW_OPTIONS_ENABLED = true as boolean;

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
