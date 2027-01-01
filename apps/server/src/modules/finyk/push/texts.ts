/**
 * Тексти push Фініка (Ф-4 (б)).
 *
 * Тон за `docs/product/copy/style-guide.uk.md`: без крапки в заголовку,
 * лапки «…», без довгого тире, ₴ після числа. Суми є, бо їх показує й
 * сусідній push Monobank (спека § Уже вирішено, «Тексти»). Коли людина
 * ввімкнула «Приховувати суми», їх тут немає (`amountsHidden`). Заголовок
 * дзеркалить рядок «Зараз» на хабі («Завтра спишеться «…»»), щоб push і
 * рядок читались однаково.
 *
 * Відкриття веде на Планування (`/finyk/budgets`): там і картка ліміту, і
 * «Найближчі платежі». Шлях, а не `/?module=finyk`: легасі-параметр хаб
 * перенаправляє на корінь модуля і губить сторінку.
 */

import { formatMoneyFromKopecks } from "@sergeant/shared";
import {
  formatLimitBudgetLabel,
  formatLimitUsedLabel,
} from "@sergeant/finyk-domain/domain/budget";
import type { FinykDueCharge } from "@sergeant/finyk-domain/domain/flowSchedule";
import {
  finykLimitRoute,
  type FinykLimitThreshold,
} from "@sergeant/finyk-domain/domain/limitPush";
import type { LimitBudget } from "@sergeant/finyk-domain/domain/types";
import { resolveExpenseCategoryMeta } from "@sergeant/finyk-domain/lib/categories";

import type { PushPayload } from "../../../push/types.js";

export const FINYK_PLANNING_URL = "/finyk/budgets";

/** Скільки платежів називаємо в тілі, решта «ще N». */
const DUE_NAMES_MAX = 3;

/** Підпис ліміту так само, як на картці Планування. */
export function finykLimitLabel(
  budget: Pick<LimitBudget, "label" | "categoryId" | "categoryIds">,
  customCategories: readonly unknown[],
): string {
  return formatLimitBudgetLabel(
    budget,
    (id) => resolveExpenseCategoryMeta(id, customCategories)?.label ?? null,
  );
}

export interface FinykLimitPushInput {
  budgetId: string;
  label: string;
  threshold: FinykLimitThreshold;
  spentMinor: number;
  limitMinor: number;
  pctRaw: number;
  periodKey: string;
}

export function buildFinykLimitPush(
  input: FinykLimitPushInput,
  amountsHidden: boolean,
): PushPayload {
  const difference = input.spentMinor - input.limitMinor;
  const status =
    difference > 0
      ? "перевищено"
      : difference === 0
        ? "вичерпано"
        : "майже вичерпано";
  const title = `Ліміт «${input.label}» ${status}`;
  const used = formatLimitUsedLabel(input.pctRaw);
  const money = (minor: number) =>
    formatMoneyFromKopecks(minor, {
      minFractionDigits: minor % 100 === 0 ? 0 : 2,
    });
  const body = amountsHidden
    ? used
    : difference > 0
      ? `Перевищення на ${money(difference)}, ${used}`
      : `${money(input.spentMinor)} з ${money(input.limitMinor)}, ${used}`;
  return {
    title,
    body,
    // Тег на бюджет і період: 100 % замінює на екрані банер про 80 %.
    tag: `finyk-limit-${input.budgetId}-${input.periodKey}`,
    url: `/finyk/${finykLimitRoute(input.budgetId, input.periodKey)}`,
    data: { module: "finyk", kind: "finyk_limit", threshold: input.threshold },
  };
}

const PAYMENT_PLURAL = new Intl.PluralRules("uk-UA");

function paymentsWord(count: number): string {
  const form = PAYMENT_PLURAL.select(count);
  if (form === "one") return "платіж";
  if (form === "few") return "платежі";
  return "платежів";
}

function dueName(charge: FinykDueCharge): string {
  const name = charge.name?.trim();
  if (name) return name;
  return charge.kind === "debt" ? "Борг" : "Підписка";
}

function dueAmount(charge: FinykDueCharge): string | null {
  if (charge.amountMinor === null) return null;
  // Порожня валюта = домен не знає, у чому сума (мінорні одиниці картки, не
  // гривня): без символу сума вводила б в оману, а «₴» за замовчуванням
  // прибрехав би. Показуємо лише те, що знаємо.
  const symbol = charge.currency.trim();
  if (!symbol) return null;
  return formatMoneyFromKopecks(charge.amountMinor, { symbol });
}

/**
 * Push «завтра спишеться». Один платіж: назва в заголовку, сума в тілі.
 * Кілька: кількість у заголовку, назви з сумами в тілі (перші три, далі
 * «ще N»). Платежі вже відсортовані доменом: більша сума першою.
 */
export function buildFinykDuePush(
  charges: readonly FinykDueCharge[],
  dueDayKey: string,
  amountsHidden: boolean,
): PushPayload {
  const [first] = charges;
  const common = {
    tag: `finyk-due-${dueDayKey}`,
    url: FINYK_PLANNING_URL,
    data: { module: "finyk", kind: "finyk_due" },
  };
  if (charges.length === 1 && first) {
    const amount = dueAmount(first);
    const amountLine = amount ? `Сума ${amount}` : "Сума поки невідома";
    return {
      ...common,
      title: `Завтра спишеться «${dueName(first)}»`,
      body: amountsHidden ? "Суму приховано" : amountLine,
    };
  }
  const named = charges.slice(0, DUE_NAMES_MAX).map((c) => {
    const amount = amountsHidden ? null : dueAmount(c);
    return amount ? `«${dueName(c)}» ${amount}` : `«${dueName(c)}»`;
  });
  const rest = charges.length - named.length;
  return {
    ...common,
    title: `Завтра спишеться ${charges.length} ${paymentsWord(charges.length)}`,
    body: rest > 0 ? `${named.join(", ")}, ще ${rest}` : named.join(", "),
  };
}
