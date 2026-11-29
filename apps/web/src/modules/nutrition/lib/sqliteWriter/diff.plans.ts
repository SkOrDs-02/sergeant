/**
 * Плани харчування (`nutrition_plans`, міграція 180) у dual-write diff.
 *
 * Окремий файл, а не ще один блок у `diff.ts` (він вже за ліміт Hard Rule #18):
 * той самий поділ, що в `diff.pantryEvents.ts`.
 *
 * Рядок = ВЕСЬ план одним JSON-документом (`{ plan, raw?, savedAt? }`), LWW за
 * `updated_at` на рівні рядка. Конфліктів полів немає: план - разовий AI-вихід.
 * Очищення плану - це НЕ видалення рядка, а запис порожнього документа
 * (`plan: null`): так воно їде тим самим LWW, що й генерація.
 */
import type { NutritionDualWriteOp, NutritionDualWriteState } from "./diff.js";

export type NutritionPlanKind = "day" | "week";

export interface NutritionPlanSnapshot {
  readonly kind: NutritionPlanKind;
  /**
   * Device-local `YYYY-MM-DD` (ADR-0078): день, для якого згенеровано денний
   * план, або понеділок тижня для тижневого. `null` - план перенесено зі
   * старого localStorage без ключа.
   */
  readonly planKey: string | null;
  /** Документ плану, серіалізований у JSON для `data_json`. */
  readonly dataJson: string;
  /**
   * Мітка LWW цього запису (ISO) замість «зараз» прогону dual-write. Лише для
   * перенесення зі старого localStorage: мітка = коли план згенеровано, тож
   * сервер не віддає перемогу застарілому плану над новішим з іншого пристрою.
   */
  readonly clientTs?: string;
}

export interface PlanSetOp {
  readonly kind: "plan-set";
  readonly plan: NutritionPlanSnapshot;
}

/**
 * Емітує `plan-set` для кожного плану з `next.plans`, чий документ або ключ
 * відрізняється від `prev.plans`. Відсутність плану в `next` НЕ є видаленням
 * (порожній план пишеться явним документом).
 */
export function diffPlanOps(
  prev: NutritionDualWriteState,
  next: NutritionDualWriteState,
  ops: NutritionDualWriteOp[],
): void {
  const nextPlans = next.plans ?? [];
  if (nextPlans.length === 0) return;
  const prevByKind = new Map((prev.plans ?? []).map((p) => [p.kind, p]));
  const sorted = [...nextPlans].sort((a, b) =>
    a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0,
  );
  for (const plan of sorted) {
    const before = prevByKind.get(plan.kind);
    if (
      before &&
      before.dataJson === plan.dataJson &&
      before.planKey === plan.planKey
    ) {
      continue;
    }
    ops.push({ kind: "plan-set", plan });
  }
}
