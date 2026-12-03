// Rule: тренд витрат — цей календарний тиждень (пн–нд за Києвом) проти того
// самого відрізка минулого: на початку тижня пн–ср стоять проти пн–ср, а не
// неповний тиждень проти повного (`weekSliceWindows`, рішення власника
// 2026-10-01, f1). Спрацьовує тільки з середи, щоб не блимати у пн/вт із
// мінімумом даних.
//
// Одна картка про темп за раз (f2): коли спрацювала денна «Сьогодні вище
// середнього» (`evaluateDailyPace`), ця мовчить в обох гілках. Інакше поруч
// стояли б «вище середнього» і «Чудовий темп» про ті самі гроші.
//
// «Відкрити» веде в «Звіт тижня» на хабі (`WEEK_REPORT_ACTION`), а не в огляд
// Фініка за місяць, де тижневого порівняння немає ніде (f3).

import type { Rule } from "../types.js";
import {
  financeExcludedTxIds,
  type FinanceContext,
} from "../financeContext.js";
import { formatNumberUk } from "@sergeant/shared";
import { weekSliceWindows } from "@sergeant/finyk-domain/domain/weekSlices";
import { paceWindowSpend } from "./paceSpend.js";
import { evaluateDailyPace } from "./dailyVsWeeklyPace.js";
import {
  WEEK_REPORT_ACTION,
  WEEKLY_PACE_HIGH_REC_ID,
  WEEKLY_PACE_LOW_REC_ID,
} from "./paceSignals.js";

/** Мінімум прожитих днів тижня (пн = 1), з якого порівняння має сенс: з середи. */
const MIN_DAYS_ELAPSED = 3;

export const spendingVelocityRule: Rule<FinanceContext> = {
  id: "finyk.spending_velocity",
  module: "finyk",
  evaluate(ctx) {
    const { daysElapsed, current, previous } = weekSliceWindows(ctx.now);
    if (daysElapsed < MIN_DAYS_ELAPSED) return [];
    if (evaluateDailyPace(ctx)) return [];

    const excludedTxIds = financeExcludedTxIds(ctx);

    // Банк і ручні витрати, з кредитами повернень в одному агрегаті (paceSpend).
    const sumSpending = (startMs: number, endMs: number): number =>
      paceWindowSpend(ctx, excludedTxIds, startMs, endMs);

    const thisSpend = sumSpending(current.startMs, current.endMs);
    const prevSpend = sumSpending(previous.startMs, previous.endMs);
    if (prevSpend < 500 || thisSpend <= 0) return [];

    const ratio = thisSpend / prevSpend;
    if (ratio >= 1.4) {
      const pctMore = Math.round((ratio - 1) * 100);
      return [
        {
          id: WEEKLY_PACE_HIGH_REC_ID,
          module: "finyk" as const,
          priority: 75,
          icon: "trending-up",
          title: `Витрати на ${pctMore}% вище ніж минулого тижня`,
          body: `За такий же проміжок: ${formatNumberUk(Math.round(thisSpend))} ₴ vs ${formatNumberUk(Math.round(prevSpend))} ₴`,
          action: WEEK_REPORT_ACTION,
        },
      ];
    }
    if (ratio <= 0.6) {
      const pctLess = Math.round((1 - ratio) * 100);
      return [
        {
          id: WEEKLY_PACE_LOW_REC_ID,
          module: "finyk" as const,
          priority: 45,
          icon: "award",
          title: `Витрати на ${pctLess}% нижче ніж минулого тижня`,
          body: `Чудовий темп: ${formatNumberUk(Math.round(thisSpend))} ₴ vs ${formatNumberUk(Math.round(prevSpend))} ₴`,
          action: WEEK_REPORT_ACTION,
        },
      ];
    }
    return [];
  },
};
