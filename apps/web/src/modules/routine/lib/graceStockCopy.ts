/**
 * Запас заморозок у герої картки звички (Р-4 (а), рішення власника
 * 2026-11-18): скільки лишилось зі стелі й коли зʼявиться наступна.
 */
import type { FlexibleStreakBreakdown } from "@sergeant/routine-domain";
import { pluralUa } from "@sergeant/shared";
import { messages } from "@shared/i18n/uk";

const T = messages.routine.streakCanvas;

const DONE_FORMS = {
  one: T.doneFormOne,
  few: T.doneFormFew,
  many: T.doneFormMany,
};

const STOCK_FORMS = {
  one: T.graceFormOne,
  few: T.graceFormFew,
  many: T.graceFormMany,
};

/** Підставляє `{key}`-плейсхолдери шаблону каталогу. */
export function fillTemplate(
  template: string,
  vars: Record<string, string | number>,
): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in vars ? String(vars[key]) : match,
  );
}

/** «2 заморозки з 4 · наступна через 2 виконання». Для разової події порожньо. */
export function graceStockLine(b: FlexibleStreakBreakdown): string {
  if (b.graceBudget === 0) return "";
  const next =
    b.daysToNextGrace === null
      ? T.graceAtCap
      : fillTemplate(T.graceNext, {
          days: b.daysToNextGrace,
          doneForm: pluralUa(b.daysToNextGrace, DONE_FORMS),
        });
  return `${fillTemplate(T.graceStock, {
    remaining: b.graceRemaining,
    form: pluralUa(b.graceRemaining, STOCK_FORMS),
    max: b.graceMax,
  })} · ${next}`;
}
