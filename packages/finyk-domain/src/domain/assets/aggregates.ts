/**
 * Pure aggregation helpers for the Finyk Assets page.
 *
 * Mirrors the hand-rolled reductions that
 * `apps/web/src/modules/finyk/pages/Assets.tsx` performs inline. Moving
 * the math here keeps the web + mobile ports bit-for-bit identical and
 * lets us unit-test rollups (networth, total-assets, total-liabilities)
 * without spinning up React.
 *
 * Everything is deterministic, DOM-free, and safe for `useMemo` /
 * server-side use.
 */

import { calcDebtRemaining, calcReceivableRemaining } from "../debtEngine.js";
import {
  getMonoTotals,
  filterVisibleAccounts,
  monoMinorToUahMinor,
} from "../../lib/accounts.js";
import { CURRENCY, CURRENCY_SYMBOL } from "../../constants.js";
import type { FxRates } from "../subscriptionUtils.js";
import type { Transaction } from "../types.js";
import {
  assetValueMinor,
  isAssetClosed,
  localTodayKey,
  toUahMinor,
} from "./valuation.js";
import type {
  AssetsDebt,
  AssetsReceivable,
  AssetsSummary,
  AssetsSummaryInput,
  ManualAsset,
  MonoJarLike,
} from "./types.js";

/**
 * Сума ручних активів у гривнях (основні одиниці). Вартість кожного —
 * `assetValueMinor` (старий актив без типу — `amount`; депозит, ОВДП, фонд —
 * розрахунок за спекою `finyk-savings-assets.md`); негривневий входить за
 * курсом, який ввів користувач, а без курсу — ні (його мусить назвати
 * `countExcludedManualAssets`: банер на Огляді й картка капіталу в Активах).
 * Закриті активи не входять.
 */
export function sumManualAssetsUAH(
  manualAssets: readonly ManualAsset[] | null | undefined,
  today: string = localTodayKey(),
): number {
  if (!manualAssets) return 0;
  let minor = 0;
  for (const a of manualAssets) {
    if (!a || isAssetClosed(a)) continue;
    const uah = toUahMinor(a, assetValueMinor(a, today));
    if (uah !== null) minor += uah;
  }
  return minor / 100;
}

/** Активи, що не входять у капітал через валюту без курсу (не закриті). */
export function countExcludedManualAssets(
  manualAssets: readonly ManualAsset[] | null | undefined,
): number {
  if (!manualAssets) return 0;
  return manualAssets.filter(
    (a) => a && !isAssetClosed(a) && toUahMinor(a, 0) === null,
  ).length;
}

/**
 * Sum the "remaining" (still-owed) amount across a list of debts. Each
 * debt's own remaining amount is clamped to `≥ 0` inside
 * {@link calcDebtRemaining}.
 */
export function sumDebtsRemaining(
  debts: readonly AssetsDebt[] | null | undefined,
  transactions: readonly Transaction[] = [],
): number {
  if (!debts) return 0;
  return debts.reduce(
    (sum, d) => sum + calcDebtRemaining(d, transactions as Transaction[]),
    0,
  );
}

/**
 * Sum the "remaining" amount owed to the user across receivables. Same
 * clamp semantics as {@link sumDebtsRemaining}.
 */
export function sumReceivablesRemaining(
  receivables: readonly AssetsReceivable[] | null | undefined,
  transactions: readonly Transaction[] = [],
): number {
  if (!receivables) return 0;
  return receivables.reduce(
    (sum, r) => sum + calcReceivableRemaining(r, transactions as Transaction[]),
    0,
  );
}

/**
 * Сума банок Monobank у гривнях. Гривнева банка йде як є, валютна за
 * курсом НБУ з `fxRates` (рішення власника 2026-12-16), а без курсу в суму
 * не входить. Банка без коду валюти вважається гривневою. `balance` на DTO
 * може бути `null` (Monobank ще не віддав) і рахується як `0`; відʼємний
 * баланс теж `0`, щоб банка ніколи не зменшувала підсумок.
 */
export function sumJarsUAH(
  jars: readonly MonoJarLike[] | null | undefined,
  fxRates?: FxRates | null,
): number {
  if (!jars) return 0;
  let minor = 0;
  for (const j of jars) {
    minor +=
      monoMinorToUahMinor(
        Math.max(0, j.balance ?? 0),
        j.currencyCode ?? (CURRENCY.UAH as number),
        fxRates,
      ) ?? 0;
  }
  return minor / 100;
}

// `filterVisibleAccounts` re-exported for callers that already import the
// Assets rollup helpers from here (§2.22: the canonical body now lives in
// `../../lib/accounts.js`, which `getMonoTotals` also uses internally).
export { filterVisibleAccounts };

/**
 * Map an ISO-4217 numeric currency code to its symbol. Defaults to `₴`
 * so unknown / missing codes render as the local currency — same
 * behaviour as `apps/web/src/modules/finyk/pages/Assets.tsx`.
 */
export function getAccountCurrencySymbol(
  currencyCode: number | null | undefined,
): string {
  if (currencyCode == null) return "₴";
  return CURRENCY_SYMBOL[currencyCode] ?? "₴";
}

/**
 * Map an ISO-4217 alpha code (manual-asset `currency` field) to its
 * symbol. Unknown codes round-trip back as the input so the UI can
 * still display them without crashing.
 */
export function getManualAssetCurrencySymbol(currency: string): string {
  if (currency === "UAH") return "₴";
  if (currency === "USD") return "$";
  if (currency === "EUR") return "€";
  return currency;
}

/**
 * Compute the complete Assets-page rollup in a single pass. Consumers
 * (mobile `AssetsPage`, web `Assets.tsx`) can spread the result straight
 * into the networth header without re-running any of the individual
 * sub-selectors.
 */
export function computeAssetsSummary(input: AssetsSummaryInput): AssetsSummary {
  const {
    accounts,
    hiddenAccounts = [],
    manualAssets,
    manualDebts,
    receivables,
    transactions,
    jars,
    cashOnHandMinor,
    today,
    fxRates,
  } = input;

  const { balance: monoBalance, debt: monoDebt } = getMonoTotals(
    accounts,
    hiddenAccounts,
    fxRates,
  );

  const manualAssetTotal = sumManualAssetsUAH(manualAssets, today);
  const jarsTotal = sumJarsUAH(jars, fxRates);
  const manualDebtTotal = sumDebtsRemaining(manualDebts, transactions);
  const receivableTotal = sumReceivablesRemaining(receivables, transactions);
  // «Готівка на руках» входить у капітал (Р2.8); зняття його не змінює,
  // бо картка тратить рівно стільки, скільки отримує готівка.
  const cashOnHandTotal = (cashOnHandMinor ?? 0) / 100;

  const totalAssets =
    monoBalance +
    manualAssetTotal +
    receivableTotal +
    jarsTotal +
    cashOnHandTotal;
  const totalLiabilities = monoDebt + manualDebtTotal;
  const networth = totalAssets - totalLiabilities;

  return {
    monoBalance,
    monoDebt,
    manualAssetTotal,
    jarsTotal,
    manualDebtTotal,
    receivableTotal,
    cashOnHandTotal,
    totalAssets,
    totalLiabilities,
    networth,
  };
}
