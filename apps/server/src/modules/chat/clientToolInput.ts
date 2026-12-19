/** Статус Active. Змінюємо тільки копію аргументів для клієнта. */
export function clientToolInput(name: unknown, input: unknown): unknown {
  if (
    name !== "update_budget" ||
    !input ||
    typeof input !== "object" ||
    !("scope" in input) ||
    input.scope !== "goal" ||
    !("limit" in input) ||
    input.limit !== null
  )
    return input;
  const { limit: _limit, ...goal } = input;
  return goal;
}
