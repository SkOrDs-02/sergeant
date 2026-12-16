import { CURRENCY_SYMBOL } from "@sergeant/finyk-domain/constants";

const ALPHA_SYMBOL: Readonly<Record<string, string>> = {
  UAH: "₴",
  USD: "$",
  EUR: "€",
};

/**
 * Символ валюти банківського рахунку чи банки в Активах. Числовий код
 * (Monobank) перемагає; рахунок ПриватБанку несе літерний `currency`.
 * Невідома валюта лишається без символу або зі своїм кодом: раніше все, що
 * не гривня й не долар, підписувалось «€» (злотий, долар у Приваті).
 */
export function accountCurrencySymbol(
  code: number | undefined,
  alpha?: unknown,
): string {
  if (code !== undefined) return CURRENCY_SYMBOL[code] ?? "";
  if (typeof alpha === "string" && alpha !== "") {
    return ALPHA_SYMBOL[alpha.toUpperCase()] ?? alpha.toUpperCase();
  }
  return "";
}
