/** Статус Active. Порожній ліміт у цілі заощаджень не є числом. */
import { clientToolInput } from "./clientToolInput.js";
import { expect, it } from "vitest";
import { schemaViolations } from "./toolEval/argChecks.js";

it("не передає null як числовий ліміт цілі та зберігає оригінал для моделі", () => {
  const raw = {
    scope: "goal",
    name: "Відпустка",
    target_amount: 20000,
    limit: null,
  };
  const check = (input: unknown) =>
    schemaViolations([{ type: "tool_use", name: "update_budget", input }]);
  expect(check(raw)).toHaveLength(1);
  const delivered = clientToolInput("update_budget", raw);
  expect(check(delivered)).toEqual([]);
  expect(raw.limit).toBeNull();
});

it("не приховує некоректні ліміти та не змінює інші інструменти", () => {
  const limit = { scope: "limit", limit: null };
  const goal = { scope: "goal", limit: 0 };
  const other = { scope: "goal", limit: null };
  expect(clientToolInput("update_budget", limit)).toBe(limit);
  expect(clientToolInput("update_budget", goal)).toBe(goal);
  expect(clientToolInput("another", other)).toBe(other);
});
