/** Status: Active */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CORRELATION_MIN_N, CORRELATION_NOTABLE_R } from "@sergeant/shared";
import { ConnectionExamples } from "./HomeSections";

// Одна перевірка, щодня заплановано чотири звички. Перший стовпець —
// частка виконаних, другий — ккал. Скорочений зріз має зберегти напрямок
// і силу збігу, щоб приклад змінював висновок саме через кількість днів.
const days = [
  [0.25, 2100],
  [1, 1750],
  [0.5, 1920],
  [0.75, 1900],
  [0.5, 2050],
  [1, 1850],
  [0.75, 2000],
  [0.25, 2020],
  [1, 1900],
  [0.5, 1960],
  [0.25, 2180],
  [0.75, 1840],
] as const;
const shortened = days.slice(0, -3);

function pearson(rows: readonly (typeof days)[number][]) {
  const x = rows.reduce((sum, [v]) => sum + v, 0) / rows.length;
  const y = rows.reduce((sum, [, v]) => sum + v, 0) / rows.length;
  const covariance = rows.reduce((sum, [a, b]) => sum + (a - x) * (b - y), 0);
  return (
    covariance /
    Math.sqrt(
      rows.reduce((sum, [a]) => sum + (a - x) ** 2, 0) *
        rows.reduce((sum, [, b]) => sum + (b - y) ** 2, 0),
    )
  );
}

describe("Приклад звʼязку їжі та звичок", () => {
  it("після вилучення трьох днів бракує тільки кількості спостережень", () => {
    for (const sample of [days, shortened]) {
      expect(pearson(sample)).toBeLessThanOrEqual(-CORRELATION_NOTABLE_R);
    }
    expect(days.length).toBeGreaterThanOrEqual(CORRELATION_MIN_N);
    expect(shortened.length).toBeLessThan(CORRELATION_MIN_N);
  });

  it("залишає обидва зрізи доступними у статичному HTML", () => {
    const html = renderToStaticMarkup(createElement(ConnectionExamples));
    expect(html).toContain(`поки що збіг · ${days.length} спільних днів`);
    expect(html).toMatch(
      /<details[^>]*><summary[^>]*>Порівняти без останніх 3 днів<\/summary>/,
    );
    expect(html).toContain(
      `${shortened.length} спільних днів.</strong> Поки рано порівнювати`,
    );
    expect(html).toContain(`хоча б ${CORRELATION_MIN_N} днів`);
  });
});
