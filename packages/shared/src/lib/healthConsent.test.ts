/** Status: Active. Спільна класифікація метрики для виконавця й гейта згоди. */
import { expect, it } from "vitest";
import { habitCorrelationMetric } from "./healthConsent";

it.each(["workouts", " Workouts ", "  ТРЕНУВАННЯ ", "Fizruk"])(
  "класифікує %j як метрику тренувань",
  (input) => expect(habitCorrelationMetric(input)).toBe("workouts"),
);

it.each([
  "spending",
  "workout",
  "",
  null,
  undefined,
  1,
  { metric: "workouts" },
])("застосовує метрику витрат для %j", (input) =>
  expect(habitCorrelationMetric(input)).toBe("spending"),
);
