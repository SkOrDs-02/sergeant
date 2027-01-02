/** Last validated: 2027-01-02. Status: Active. Якому модулю належить метрика. */
import type { DailyMetric } from "../lib/chatActions/crossActions/dailySeries";
import type { CrossModuleLinkModule } from "./CrossModuleLinkCard";

/**
 * Метрика → модуль, якому вона належить. Тримає module-accent containment:
 * полюс фарбується акцентом СВОГО модуля, тож зіставлення має бути одне на
 * весь продукт, а не вгадуватись на місці рендеру.
 *
 * AI-CONTEXT: `wellbeing` спершу було записано в Рутину — помилково.
 * Самопочуття пишеться і читається зі ЩОДЕННИКА ФІЗРУКА (`readFizrukDaily`
 * у `dailySeries.ts`, запис через `fizrukActions/wellbeing.ts`) — того
 * самого, звідки береться вага. Помилка була не косметична: вона
 * перевертала фільтр `isCrossModule` на двох парах — `habit_rate ×
 * wellbeing` дарма відкидалась як внутрішньомодульна, а `workout_volume ×
 * wellbeing` дарма вважалась крос-модульною.
 *
 * Наслідок, який варто знати: Рутина має рівно ОДНУ метрику —
 * `habit_rate`. Усі її крос-модульні пари йдуть тільки через неї.
 */
const METRIC_MODULE: Record<DailyMetric, CrossModuleLinkModule> = {
  spending: "finyk",
  income: "finyk",
  kcal: "nutrition",
  protein: "nutrition",
  water: "nutrition",
  workout_volume: "fizruk",
  workouts: "fizruk",
  weight: "fizruk",
  wellbeing: "fizruk",
  habit_rate: "routine",
  // Витрати за категорією — Фінік, як і будь-які інші гроші. Саме тому
  // пари «алкоголь × самопочуття/калорії/звички» рахуються крос-модульними
  // (`isCrossModule`), а «алкоголь × spending» — ні, і це правильно: обидва
  // полюси там з одного модуля й одних даних.
  alcohol_spending: "finyk",
  smoking_spending: "finyk",
  sleep: "fizruk",
  energy: "fizruk",
  eating_out_spending: "finyk",
  last_meal_eve: "nutrition",
  alcohol_eve: "finyk",
};

/** Метрики, чиє значення записано напередодні дня, під яким воно стоїть. */
export function isEveMetric(metric: DailyMetric | undefined): boolean {
  return metric === "last_meal_eve" || metric === "alcohol_eve";
}

/** Модуль, якому належить метрика (для F-5 і моментів звʼязку). */
export function metricModule(metric: DailyMetric): CrossModuleLinkModule {
  return METRIC_MODULE[metric];
}
