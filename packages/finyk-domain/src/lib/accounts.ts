import { CURRENCY } from "../constants";
import { usableFxRate, type FxRates } from "../domain/subscriptionUtils";

export interface MonoAccount {
  id?: string | undefined;
  // The Mono webhook may surface accounts before balance has propagated
  // (and the privatbank merge in `useUnifiedFinanceData` reuses this
  // shape with optional balance), so this field is optional. Helpers
  // below treat a missing balance as `0`.
  balance?: number | undefined;
  creditLimit?: number | undefined;
  currencyCode?: number | undefined;
  type?: string | undefined;
  [k: string]: unknown;
}

/** Борг рахунку в копійках/центах його валюти. */
function getMonoDebtMinor(acc: MonoAccount): number {
  const creditLimit = acc.creditLimit ?? 0;
  const balance = acc.balance ?? 0;
  if (creditLimit > 0) return Math.max(0, creditLimit - balance);
  if (balance < 0) return Math.abs(balance);
  return 0;
}

export function getMonoDebt(acc: MonoAccount): number {
  return getMonoDebtMinor(acc) / 100;
}

/**
 * "Власні кошти" на рахунку — те, що лишається понад кредитний ліміт.
 * Для звичайних карток (без `creditLimit`) дорівнює `balance` без змін;
 * для кредиток — `max(0, balance - creditLimit)`, тобто 0, доки картка
 * "в мінусі" відносно ліміту (сам борг тоді живе окремо в
 * `getMonoDebt`/`isMonoDebt` і потрапляє в «Пасиви», не в «Активи»).
 * Одиниці — копійки (як і `balance`), не ділені на 100.
 */
export function getMonoOwnFunds(acc: MonoAccount): number {
  const creditLimit = acc.creditLimit ?? 0;
  const balance = acc.balance ?? 0;
  if (creditLimit > 0) return Math.max(0, balance - creditLimit);
  return balance;
}

export function isMonoDebt(acc: MonoAccount): boolean {
  const creditLimit = acc.creditLimit ?? 0;
  const balance = acc.balance ?? 0;
  if (creditLimit > 0) return creditLimit - balance > 0;
  // Дебетова картка у мінусі (овердрафт / реверс комісії) — теж борг.
  // До фіксу ця гілка `getMonoDebt` була недосяжна з `getMonoTotals`,
  // бо `isMonoDebt` вимагав `creditLimit > 0`, і відʼємні дебетові
  // баланси мовчки не йшли у networth.
  return balance < 0;
}

/** Рахунок у гривні: курс йому не потрібен. */
export function isUahAccount(acc: MonoAccount): boolean {
  return acc.currencyCode === (CURRENCY.UAH as number);
}

/**
 * Сума рахунку чи банки (копійки/центи її валюти) у гривневих копійках за
 * курсом НБУ (рішення власника 2026-12-16). Гривня йде як є; валюта без
 * придатного курсу дає `null`, і така сума в капітал не входить: інакше
 * центи пішли б у підсумок копійками 1:1 (аудит logic-46). Округлення одне,
 * на рахунок, як у `toUahMinor` ручного активу.
 */
export function monoMinorToUahMinor(
  minor: number,
  currencyCode: number | null | undefined,
  rates?: FxRates | null,
): number | null {
  if (currencyCode === (CURRENCY.UAH as number)) return minor;
  const rate = usableFxRate(rates, currencyCode);
  return rate === null ? null : Math.round(minor * rate);
}

/**
 * Курси для балансів рахунків і банок Monobank: поточний курс НБУ, який
 * сервер дописав валютному рахунку чи банці (`fxRate`). Запис без курсу
 * валюті курсу не дає, і її баланси лишаються поза капіталом.
 */
export function monoHoldingFxRates(
  holdings: ReadonlyArray<{
    currencyCode?: number | null | undefined;
    fxRate?: unknown;
  }>,
): FxRates {
  const out: Record<number, number> = {};
  for (const h of holdings) {
    const rate = (h.fxRate as { uahPerUnit?: unknown } | null | undefined)
      ?.uahPerUnit;
    if (typeof h.currencyCode === "number" && typeof rate === "number") {
      out[h.currencyCode] = rate;
    }
  }
  return out;
}

export function getMonthStart(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

/**
 * Hide-list-aware filter for Mono accounts. Canonical (§2.22 audit
 * finding merged the `domain/assets/aggregates.ts` `Set`-based mirror
 * into this one, which `getMonoTotals` below already used).
 */
export function filterVisibleAccounts(
  accounts: readonly MonoAccount[],
  hiddenAccountIds: readonly string[] = [],
): MonoAccount[] {
  const hidden = new Set(hiddenAccountIds);
  return accounts.filter((a) => !(a.id !== undefined && hidden.has(a.id)));
}

export function getMonoTotals(
  accounts: readonly MonoAccount[],
  hiddenAccountIds: readonly string[] = [],
  /** Курси НБУ за кодом валюти; без них валютні рахунки поза сумою. */
  fxRates?: FxRates | null,
): { balance: number; debt: number } {
  // Приховані рахунки виключаємо і з balance, і з debt -
  // інакше при схованій кредитці `networth = balance - debt` займає
  // її борг, а сама кредитка не видна у списку.
  const visible = filterVisibleAccounts(accounts, hiddenAccountIds);
  let balanceMinor = 0;
  let debtMinor = 0;
  for (const a of visible) {
    // Кредитки не виключені з balance: власні кошти зверху ліміту
    // (getMonoOwnFunds) враховуються в капітал, а сам борг (creditLimit -
    // balance, коли додатний) лишається виключно в debt/«Пасиви».
    const ownFunds = monoMinorToUahMinor(
      Math.max(0, getMonoOwnFunds(a)),
      a.currencyCode,
      fxRates,
    );
    // Борг, як і баланс, лише в гривневому еквіваленті: інакше мінус на
    // USD/EUR-рахунку йшов у пасиви 1:1 як гривні (аудит logic-46).
    const debt = monoMinorToUahMinor(
      getMonoDebtMinor(a),
      a.currencyCode,
      fxRates,
    );
    balanceMinor += ownFunds ?? 0;
    debtMinor += debt ?? 0;
  }
  return { balance: balanceMinor / 100, debt: debtMinor / 100 };
}
