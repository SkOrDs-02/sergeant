/** Canonical day plan at the start of the Kyiv day (ADR-0079).
 * Inputs and result are minor units. Today's spending is deducted only by
 * the caller when displaying the amount still available today.
 * Owner decision 2026-10-09: reserve scheduled outflows, add inflows,
 * preserve fractional results; no floor.
 * Owner decision 2026-12-14: a deficit is clamped to 0. Once the monthly plan
 * is spent, today has nothing left to spend, so «План дня 0 ₴» and every
 * expense today is over budget. The raw negative («План дня −16 184 ₴») read
 * as nonsense on the hero and the hub.
 */
export function calculateFinykDayPlan({
  planExpenseMinor,
  spentBeforeTodayMinor,
  recurringOutMinor,
  recurringInMinor,
  remainingDays,
}: {
  planExpenseMinor: number;
  spentBeforeTodayMinor: number;
  recurringOutMinor: number;
  recurringInMinor: number;
  remainingDays: number;
}): number | null {
  if (planExpenseMinor <= 0) return null;
  const perDay =
    (planExpenseMinor -
      spentBeforeTodayMinor -
      recurringOutMinor +
      recurringInMinor) /
    Math.max(1, remainingDays);
  return Math.max(0, perDay);
}
