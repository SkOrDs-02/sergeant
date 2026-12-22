import { Money } from "@shared/components/ui/Money";
import { messages } from "@shared/i18n/uk";
import { CURRENCY } from "@sergeant/finyk-domain/constants";
import { monoMinorToUahMinor } from "@sergeant/finyk-domain/lib/accounts";
import type { FxRates } from "@sergeant/finyk-domain/domain/subscriptionUtils";

const t = messages.finyk.monoFx;

/**
 * Рядок під сумою валютної картки чи банки Monobank: гривневий еквівалент
 * за курсом НБУ або пояснення, що без курсу сума в капітал не входить.
 *
 * AI-CONTEXT: еквівалент рахує та сама `monoMinorToUahMinor`, що й
 * `getMonoTotals` / `sumJarsUAH`, тож рядки сходяться з підсумком капіталу
 * до копійки. Гривневий рахунок рядка не має.
 */
export function AssetsMonoFxLine({
  minor,
  currencyCode,
  fxRates,
  showBalance,
}: {
  /** Сума рядка в копійках/центах валюти рахунку. */
  minor: number;
  currencyCode: number | undefined;
  fxRates: FxRates | null | undefined;
  showBalance: boolean;
}) {
  if (currencyCode === undefined || currencyCode === (CURRENCY.UAH as number)) {
    return null;
  }
  const uahMinor = monoMinorToUahMinor(Math.abs(minor), currencyCode, fxRates);
  if (uahMinor === null) {
    return (
      <div className="text-right text-style-caption text-subtle">
        {t.noRate}
      </div>
    );
  }
  // Під прихованим балансом еквівалент така сама приватна цифра.
  if (!showBalance || minor === 0) return null;
  return (
    <div className="text-right text-style-caption text-subtle">
      {t.approx}{" "}
      <Money
        amount={(Math.sign(minor) * uahMinor) / 100}
        kopecks
        tone="inherit"
      />{" "}
      {t.byNbu}
    </div>
  );
}
