/**
 * Last validated: 2026-12-25
 * Status: Active
 *
 * Курс НБУ для форми ручного запису: сам підтягується за валютою й датою.
 *
 * Кладе курс у поля `rate` і `rateOn`. Коли курсу взяти нема звідки (гість,
 * офлайн, збій НБУ), перемикає поле на свій курс: запис не чекає мережі.
 */
import { useEffect, useRef, useState } from "react";
import type { UseFormSetValue } from "react-hook-form";
import { toKyivISODate } from "@sergeant/shared";
import {
  MANUAL_FX_CURRENCY_CODES,
  isManualFxCurrency,
  type ManualFxCurrency,
} from "@sergeant/finyk-domain/domain/manualExpenseFx";
import { shiftDayKey } from "@sergeant/finyk-domain/domain/weekSlices";
import { useAuthOptional } from "../../../core/auth/AuthContext";
import {
  OWN_RATE,
  type ExpenseFormValues,
} from "../components/manualExpenseForm";

export type ManualRateProblem = "unavailable" | "signedOut" | null;

interface FoundRate {
  rate: string;
  rateOn: string;
}

async function loadRate(
  currency: ManualFxCurrency,
  day: string,
): Promise<FoundRate | null> {
  const currencyCode = MANUAL_FX_CURRENCY_CODES[currency];
  // Сьогоднішній курс НБУ ставить не з опівночі, тож питаємо й учорашній.
  // Для минулих дат сервер сам відступає до робочого дня.
  const dates = day === toKyivISODate() ? [day, shiftDayKey(day, -1)] : [day];
  try {
    const { apiClient } = await import("@shared/api");
    const { rates } = await apiClient.finyk.getNbuRates({
      pairs: dates.map((date) => ({ currencyCode, date })),
    });
    const found = dates
      .map((date) => rates.find((r) => r.date === date))
      .find((r) => r !== undefined);
    return found
      ? { rate: String(found.uahPerUnit), rateOn: found.sourceDate }
      : null;
  } catch {
    return null;
  }
}

export function useManualExpenseRate({
  currency,
  date,
  rate,
  rateOn,
  setValue,
}: Pick<ExpenseFormValues, "currency" | "date" | "rate" | "rateOn"> & {
  setValue: UseFormSetValue<ExpenseFormValues>;
}): ManualRateProblem {
  const auth = useAuthOptional();
  // Поки сесія гідрується, гостем нікого не називаємо.
  const authLoading = Boolean(auth?.isLoading);
  const signedOut = !authLoading && !auth?.user;
  const [problem, setProblem] = useState<ManualRateProblem>(null);
  /** Валюта й день, для яких у формі стоїть (або вже спитаний) курс. */
  const askedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isManualFxCurrency(currency) || rateOn === OWN_RATE) {
      askedRef.current = null;
      return;
    }
    const day = date || toKyivISODate();
    const key = `${currency}:${day}`;
    if (askedRef.current === key) return;
    // Курс прийшов разом із записом (редагування, чернетка): він і лишається,
    // доки не змінять валюту чи дату.
    if (askedRef.current === null && rate !== "") {
      askedRef.current = key;
      return;
    }
    if (authLoading) return;
    askedRef.current = key;
    if (rate !== "") {
      setValue("rate", "");
      setValue("rateOn", "");
    }
    const lookup = signedOut ? Promise.resolve(null) : loadRate(currency, day);
    void lookup.then((found) => {
      // Валюту чи дату вже змінили: відповідь чужа.
      if (askedRef.current !== key) return;
      setProblem(found ? null : signedOut ? "signedOut" : "unavailable");
      setValue("rate", found?.rate ?? "", { shouldValidate: found !== null });
      setValue("rateOn", found?.rateOn ?? OWN_RATE);
    });
  }, [currency, date, rate, rateOn, authLoading, signedOut, setValue]);

  return rateOn === OWN_RATE ? problem : null;
}
