/** Status: Active
 * Коротка форма нового звіту. До збережених тижнів ці правила не застосовуємо.
 */
import { pluralDays } from "@sergeant/shared";
import type {
  WeeklyDigestReport,
  WeeklyDigestRequest,
} from "../../http/schemas.js";

type Section = WeeklyDigestReport["finyk"];

function fact(summary: string, comment = ""): Section {
  return { summary, comment, recommendations: [] };
}

function food(nutrition: WeeklyDigestRequest["nutrition"]): Section {
  if (!nutrition) return null;
  const days = nutrition.daysLogged ?? 0;
  const meals = nutrition.daysWithMeals ?? days;
  if (!meals) return null;
  const coverage = `Їжу записано за ${meals} ${pluralDays(meals)}.`;
  // Немає додатного підсумку. Агрегат не розрізняє явний нуль і невідому калорійність.
  if (!days || nutrition.avgKcal == null) return fact(coverage);
  const kcal = Math.round(nutrition.avgKcal);
  const average =
    days === 1
      ? `За цей день записано ${kcal} ккал.`
      : `У середньому записано ${kcal} ккал за день.`;
  if (meals !== days) {
    return fact(
      `${coverage} Калорії враховано за ${days} ${pluralDays(days)}.`,
      average,
    );
  }
  return fact(
    days === 1
      ? `За один день записано ${kcal} ккал.`
      : `За ${days} ${pluralDays(days)} записано в середньому ${kcal} ккал на день.`,
  );
}

function habits(routine: WeeklyDigestRequest["routine"]): Section {
  if (!routine?.habitCount) return null;
  if (routine.overallRate == null)
    return fact(`Активних звичок: ${routine.habitCount}.`);
  if (routine.overallRate === 0) {
    // За відсутності плану або самих «Не зміг» знаменник може бути порожнім.
    if (
      !routine.habits?.some((h) => h.total) ||
      routine.habits.some((h) => h.done || h.completionRate)
    ) {
      return fact(`Активних звичок: ${routine.habitCount}.`);
    }
    return fact("За цей тиждень немає позначок виконання.");
  }
  return fact(`Виконано ${routine.overallRate}% плану.`);
}

/** Для тижня без відповіді моделі та для окремих пропущених секцій. */
export function buildTemplateReport(
  data: WeeklyDigestRequest,
): WeeklyDigestReport {
  const { finyk, fizruk, routine } = data;
  const count = fizruk?.workoutsCount;
  return {
    finyk: finyk?.txCount
      ? fact(
          finyk.totalSpent != null
            ? `У витратах записано ${finyk.totalSpent.toLocaleString("uk-UA", { useGrouping: true, maximumFractionDigits: 2 })} грн.`
            : `Кількість операцій за тиждень: ${finyk.txCount}.`,
        )
      : null,
    fizruk:
      count == null
        ? null
        : fact(
            count === 0
              ? "У журналі немає завершених тренувань за цей тиждень."
              : `Завершено тренувань: ${count}.`,
          ),
    nutrition: food(data.nutrition),
    routine: habits(routine),
    overallRecommendations: [],
  };
}

/** Після перевірки спільною схемою. Довгий текст не обрізаємо посеред числа. */
export function shortGeneratedReport(
  report: WeeklyDigestReport,
  template: WeeklyDigestReport,
  data: WeeklyDigestRequest,
): WeeklyDigestReport {
  const section = (
    key: keyof Omit<WeeklyDigestReport, "overallRecommendations">,
  ) => {
    const baseline = template[key];
    const block = report[key];
    if (!baseline || !block) return baseline;
    const summary = block.summary.trim();
    const comment = block.comment.trim();
    if (!summary || summary.length > 160) return baseline;
    return fact(
      summary,
      comment === summary || comment.length > 180 ? "" : comment,
    );
  };
  const action = report.overallRecommendations
    .map((s) => s.trim())
    .find(Boolean);
  const hasActivity =
    data.finyk?.txCount ||
    data.fizruk?.workoutsCount ||
    data.nutrition?.daysLogged ||
    data.routine?.overallRate;
  return {
    finyk: section("finyk"),
    fizruk: data.fizruk?.workoutsCount ? section("fizruk") : template.fizruk,
    // Знаменник середнього залишається поруч із фактом у памʼяті коуча.
    nutrition: template.nutrition,
    routine: data.routine?.overallRate ? section("routine") : template.routine,
    overallRecommendations:
      hasActivity && action && action.length <= 180 ? [action] : [],
  };
}
