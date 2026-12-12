// Сума витрат вікна `[start, end)` для карток темпу (`spendingVelocity`,
// `dailyVsWeeklyPace`).
//
// Без підтверджених повернень: банк через канонічний агрегатор (спліти,
// виключені id), ручні витрати окремо сирою сумою, числа ті самі, що були.
//
// З поверненнями: кредит знімає кошик своєї категорії, а кошик спільний для
// банку й ручних, як в Огляді і Плані (`txForStats = bank + manual`). Тож ручні
// витрати перетворюються тим самим `manualExpenseToTransaction` і йдуть в один
// агрегат разом із банком, з тим самим фільтром виключених. Інакше кредит
// повернення від ручної покупки шукав банківський кошик, не знаходив і
// пропадав, а ручна частина лишалась сирою.

import { calcFinykPeriodAggregate } from "@sergeant/finyk-domain/lib/spending";
import { manualExpenseToTransaction } from "@sergeant/finyk-domain/domain/transactions";
import {
  isManualExpenseExcluded,
  refundNetOptions,
  type FinanceContext,
} from "../financeContext.js";

export function paceWindowSpend(
  ctx: FinanceContext,
  excludedTxIds: Set<string>,
  start: number,
  end: number,
): number {
  const hasCredits = (ctx.refundCredits?.length ?? 0) > 0;
  const manual = ctx.manualExpenses.filter(
    (me) => !isManualExpenseExcluded(excludedTxIds, me),
  );

  if (hasCredits) {
    const universe = [
      ...ctx.transactions,
      ...manual.map((me) =>
        manualExpenseToTransaction({ ...me, id: me.id ?? "" }),
      ),
    ];
    return calcFinykPeriodAggregate(universe, {
      start,
      end,
      excludedTxIds,
      txSplits: ctx.txSplits ?? {},
      ...refundNetOptions(ctx),
    }).totalSpent;
  }

  const bank = calcFinykPeriodAggregate(ctx.transactions, {
    start,
    end,
    excludedTxIds,
    txSplits: ctx.txSplits ?? {},
  }).totalSpent;
  let manualSum = 0;
  for (const me of manual) {
    const ts = new Date(me.date).getTime();
    if (Number.isFinite(ts) && ts >= start && ts < end) {
      manualSum += Math.abs(Number(me.amount) || 0);
    }
  }
  return bank + manualSum;
}
