/**
 * Last validated: 2026-12-27
 * Status: Active
 *
 * Прогноз витрат на місяць: уже витрачене плюс решта місяця за темпом і
 * планові платежі. Стеля (наявні гроші й очікувані надходження) обмежує лише
 * майбутню частину, тож прогноз ніколи не менший за факт.
 */
import {
  filterVisibleAccounts,
  monoMinorToUahMinor,
} from "@sergeant/finyk-domain/lib/accounts";

type FxRates = NonNullable<Parameters<typeof monoMinorToUahMinor>[2]>;

/**
 * Чи відомі всі гроші, з яких людина платить. Неповна сума занижує стелю:
 * рахунок без балансу чи курсу або готівкові записи без рахунку готівки.
 */
export function areFundsKnown({
  accounts,
  hiddenAccounts,
  fxRates,
  cashBalanceMinor,
  hasManualRecords,
}: {
  accounts: Parameters<typeof filterVisibleAccounts>[0];
  hiddenAccounts: readonly string[];
  fxRates: FxRates;
  cashBalanceMinor: number | null | undefined;
  hasManualRecords: boolean;
}): boolean {
  const cashTracked = cashBalanceMinor != null;
  if (hasManualRecords && !cashTracked) return false;
  const visible = filterVisibleAccounts(accounts, hiddenAccounts);
  if (visible.length === 0) return cashTracked;
  return visible.every(
    (a) =>
      typeof a.balance === "number" &&
      (a.balance === 0 ||
        monoMinorToUahMinor(a.balance, a.currencyCode, fxRates) !== null),
  );
}

export function forecastMonthSpend({
  spent,
  daysPassed,
  recordedDays = daysPassed,
  daysInMonth,
  plannedOut,
  expectedIn,
  funds,
  fundsKnown,
}: {
  spent: number;
  daysPassed: number;
  /** Дні місяця, які охоплюють записи (`getRecordedDays`): з них темп. */
  recordedDays?: number;
  daysInMonth: number;
  /** Планові платежі до кінця місяця, гривні. */
  plannedOut: number;
  /** Очікувані надходження до кінця місяця, гривні. */
  expectedIn: number;
  /** Гроші на рахунках і готівка зараз, гривні. */
  funds: number;
  fundsKnown: boolean;
}): { projectedSpend: number; capped: boolean; reliable: boolean } {
  const pace =
    recordedDays > 0 ? (spent / recordedDays) * (daysInMonth - daysPassed) : 0;
  const future = Math.max(0, pace) + plannedOut;
  const available = Math.max(0, funds + expectedIn);
  const capped = future > available;
  return {
    projectedSpend: spent + (capped ? available : future),
    capped,
    // Невідомі гроші можуть лише підняти стелю: поки вона не спрацювала,
    // прогноз правильний і без них.
    reliable: daysPassed > 0 && (fundsKnown || !capped),
  };
}
