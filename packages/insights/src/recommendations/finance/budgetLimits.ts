// Rule: попередження/перевищення бюджетних лімітів (categoryId + limit).
//
// Стан ліміту береться з `ctx.limitUsage` (`calcLimitUsages` у finyk-domain):
// те саме вікно періоду, ті самі кошики категорій і той самий відсоток, що
// на картці ліміту в Плануванні та в хаб-картці перевищення. Своєї
// арифметики тут немає навмисно: дві формули для одного числа і дали
// «використано 162 %» поруч із «перевищень немає» (Р5 спеки аналітики v2).

import type { Rec, Rule } from "../types.js";
import type { FinanceContext } from "../financeContext.js";
import { formatNumberUk } from "@sergeant/shared";
import { MCC_CATEGORIES } from "@sergeant/finyk-domain/constants";

/** Ціла сума без копійок, дробова з двома цифрами (як операції на Головній). */
function money(amount: number): string {
  const rounded = Math.round(amount * 100) / 100;
  const digits = Number.isInteger(rounded) ? 0 : 2;
  return `${formatNumberUk(rounded, { minimumFractionDigits: digits, maximumFractionDigits: digits })}\u202F₴`;
}

function resolveLabel(
  categoryId: string,
  customCategories: { id: string; label: string }[],
): string {
  const custom = customCategories.find((c) => c.id === categoryId);
  if (custom) return custom.label;
  const canonical = MCC_CATEGORIES.find((c) => c.id === categoryId);
  return canonical?.label || categoryId;
}

export const budgetLimitsRule: Rule<FinanceContext> = {
  id: "finyk.budget_limits",
  module: "finyk",
  evaluate(ctx) {
    const recs: Rec[] = [];
    for (const usage of ctx.limitUsage) {
      const { budget, categoryIds: catIds, key: catKey } = usage;
      const catId = catIds[0];
      if (!catId) continue;

      const catLabel =
        budget.label?.trim() ||
        catIds.map((id) => resolveLabel(id, ctx.customCategories)).join(" + ");
      // Глибокий лінк на сторінку Планування з підсвіткою картки, про яку
      // говорить інсайт: комбо-картка зареєстрована під кожною своєю
      // категорією, тож першої вистачає.
      const actionHash = `budgets?cat=${encodeURIComponent(catId)}`;

      if (usage.overLimit) {
        recs.push({
          // Ключ рекомендації — весь набір, щоб два ліміти зі спільною
          // першою категорією не злипались в один rec.
          id: `budget_over_${catKey}`,
          module: "finyk" as const,
          priority: 90,
          severity: "danger" as const,
          icon: "flag",
          // Перевищення названо один раз, у заголовку; під ним лише ліміт, від
          // якого воно рахується. Вузький нерозривний пробіл не дає «₴»
          // переноситись окремим рядком.
          title: `Бюджет «${catLabel}» перевищено на ${money(usage.spent - usage.limit)}`,
          body: `Ліміт ${money(usage.limit)}`,
          // Дія веде на картку ліміту в Плануванні, не у форму витрати.
          // AI-CONTEXT (повторний аудит слопу 2026-12-15, 5 моделей з 5):
          // «Додати витрату» під повідомленням про перевитрату читалось як
          // заклик витратити ще. Дописати витрату лишається в hero хабу.
          action: "finyk",
          actionHash,
        });
      } else if (usage.warnLimit) {
        // Поріг попередження — спільна шкала ліміту з finyk-domain
        // (`LIMIT_THRESHOLDS.warn`, 80%), а не власні 90%: рішення власника
        // 2026-11-18 (PR-F8), щоб хаб, Огляд і Планування починали
        // попереджати на тому самому відсотку; той самий намір закрила й
        // OD-26 Ф-4 (хаб як картка ліміту в модулі).
        recs.push({
          id: `budget_warn_${catKey}`,
          module: "finyk" as const,
          priority: 60,
          severity: "warning" as const,
          icon: "alert-triangle",
          title: `Ліміт «${catLabel}» майже вичерпано`,
          body: `${Math.round(usage.pctRaw)}% бюджету витрачено цього місяця`,
          action: "finyk",
          actionHash,
        });
      }
    }
    return recs;
  },
};
