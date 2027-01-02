/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Збирає запис підписки з полів форми СТВОРЕННЯ. Чиста логіка, винесена з
 * `pages/AssetsForm.tsx` заради Hard Rule #18.
 */
import type { SubscriptionPeriod } from "@sergeant/finyk-domain/domain/subscriptionUtils";
import { parseAmountToMinor } from "@shared/lib/format/amount";
import { subscriptionCadencePatch } from "./subscriptionDisplay";

export interface NewSubscriptionFields {
  name: string;
  emoji: string;
  keyword: string;
  billingDay: string | number;
  currency: string;
  /** Очікувана сума як у полі. Не `amount`: те імʼя читає стара форма запису. */
  expected?: string | undefined;
  period?: SubscriptionPeriod | undefined;
  billingMonth?: number | undefined;
}

/** Порожній стан форми створення підписки. */
export const EMPTY_NEW_SUBSCRIPTION: NewSubscriptionFields = {
  name: "",
  emoji: "\u{1F4F1}",
  keyword: "",
  billingDay: "",
  currency: "UAH",
  period: "monthly",
  billingMonth: undefined,
};

/** Сума для плану в мінорних одиницях; порожнє чи хибне поле нічого не пише. */
export function expectedAmountPatch(raw: string | undefined): {
  expectedAmount?: number;
} {
  const parsed = parseAmountToMinor(raw ?? "");
  return parsed.ok ? { expectedAmount: parsed.minor } : {};
}

/**
 * Запис підписки або `null`, коли поля невалідні. День списання `<input
 * type="number">` має min/max лише як підказки браузера: клавіатура, вставка
 * й програмний ввід їх оминають, тож тут лишаються тільки цілі дні 1-31 (інакше
 * зберегли б 0/99/NaN і намалювали «Через 18 днів · 0-го»). Для не місячної
 * періодичності обовʼязковий місяць списання. Місячна підписка не пише
 * `period`/`billingMonth`, тож нові місячні записи байт-в-байт як раніше.
 */
export function buildSubscriptionFromForm(
  fields: NewSubscriptionFields,
  id: string,
): Record<string, unknown> | null {
  if (!fields.name || !fields.billingDay) return null;
  const parsedDay = Math.trunc(Number(fields.billingDay));
  if (!Number.isFinite(parsedDay) || parsedDay < 1 || parsedDay > 31) {
    return null;
  }
  const { period = "monthly", billingMonth, expected, ...base } = fields;
  if (period !== "monthly" && billingMonth === undefined) return null;
  return {
    ...base,
    ...subscriptionCadencePatch(period, billingMonth),
    ...expectedAmountPatch(expected),
    id,
    billingDay: parsedDay,
  };
}
