/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Чисті хелпери показу підписок: період, підпис наступного списання, ключ і
 * свіжість повідомлення про зміну ціни. Без React і без доступу до сховища.
 */
import {
  normalizeBillingMonth,
  normalizeSubscriptionPeriod,
  type SubscriptionPeriod,
} from "@sergeant/finyk-domain/domain/subscriptionUtils";
import { toKyivISODate } from "@sergeant/shared";
import { formatDayMonth } from "@shared/lib/time/formatDate";
import { messages } from "@shared/i18n";

const t = messages.finyk.subscriptionPlan;

/** Далі цього порогу «Через N днів» читається гірше за календарну дату. */
export const SUBSCRIPTION_RELATIVE_DAYS_MAX = 45;

/** Скільки діб повідомлення про нову ціну лишається актуальним. */
export const PRICE_CHANGE_FRESH_DAYS = 60;

export const SUBSCRIPTION_PERIOD_LABEL: Record<SubscriptionPeriod, string> = {
  monthly: t.monthly,
  quarterly: t.quarterly,
  yearly: t.yearly,
};

/** Період і якірний місяць із запису підписки (відсутнє поле = щомісяця). */
export function readSubscriptionCadence(sub: {
  period?: unknown;
  billingMonth?: unknown;
}): { period: SubscriptionPeriod; billingMonth: number | undefined } {
  return {
    period: normalizeSubscriptionPeriod(sub.period),
    billingMonth: normalizeBillingMonth(sub.billingMonth),
  };
}

/**
 * Поля запису підписки для періоду. Місячна не пише нічого: старі записи й
 * нові місячні лишаються байт-в-байт однаковими. Для квартальної й річної
 * `billingMonth` пишеться, лише коли він валідний.
 */
export function subscriptionCadencePatch(
  period: SubscriptionPeriod,
  billingMonth: number | undefined,
): { period?: SubscriptionPeriod; billingMonth?: number } {
  if (period === "monthly") return {};
  const month = normalizeBillingMonth(billingMonth);
  return month === undefined ? { period } : { period, billingMonth: month };
}

/** `12 березня 2027`: рік завжди, бо дата далеко. Поля дати читаються локально. */
export function formatFarDate(date: Date): string {
  const day = formatDayMonth(date);
  if (!day) return "";
  const year = new Intl.DateTimeFormat("uk-UA", { year: "numeric" }).format(
    date,
  );
  return `${day} ${year.replace(/\D+$/, "")}`;
}

/** Дата з роком для unix-секунд (час транзакції), за київським календарем. */
export function formatSecondsDate(sec: number): string {
  const [y, m, d] = toKyivISODate(sec * 1000)
    .split("-")
    .map(Number);
  return formatFarDate(new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1));
}

/**
 * Підпис наступного списання: поруч («Сьогодні», «Завтра», «Через N днів»)
 * або календарна дата, коли до списання більше {@link SUBSCRIPTION_RELATIVE_DAYS_MAX}.
 * `relative` отримує кількість днів і повертає поблизький підпис.
 */
export function describeNextCharge(
  days: number,
  dueDate: Date,
  relative: (days: number) => string,
): string {
  return days > SUBSCRIPTION_RELATIVE_DAYS_MAX
    ? formatFarDate(dueDate)
    : relative(days);
}

/** Ключ «переглянуто» для зміни ціни: підписка плюс момент останнього списання. */
export function priceChangeDismissKey(
  subId: string,
  changedAt: number,
): string {
  return `finyk:sub-price-change:${subId}:${changedAt}`;
}

/** Зміна вважається свіжою, якщо їй не більше {@link PRICE_CHANGE_FRESH_DAYS} діб. */
export function isPriceChangeFresh(
  changedAtSec: number,
  nowMs: number,
): boolean {
  if (!changedAtSec) return false;
  return nowMs / 1000 - changedAtSec <= PRICE_CHANGE_FRESH_DAYS * 86400;
}
