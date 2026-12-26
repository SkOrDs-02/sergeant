/**
 * Живі маршрути для перевірок готового екрана: `screen-rules.spec.ts` і
 * `large-text.spec.ts` ходять тими самими.
 *
 * Status: Active
 */
import { expect, type Page } from "@playwright/test";
import type { applyScenario } from "./scenario";

type World = Parameters<typeof applyScenario>[1];

export const ROUTES: ReadonlyArray<readonly [World, string]> = [
  ["finyk-month", "/"],
  ["finyk-month", "/?tab=reports"],
  ["finyk-month", "/finyk"],
  ["finyk-month", "/finyk/transactions"],
  ["finyk-month", "/finyk/analytics"],
  ["finyk-month", "/finyk/budgets"],
  ["finyk-month", "/finyk/assets"],
  ["nutrition-day", "/nutrition"],
  ["nutrition-day", "/nutrition/log"],
  ["nutrition-day", "/nutrition/pantry"],
  ["nutrition-day", "/nutrition/menu"],
  ["routine-streaks", "/routine"],
  ["routine-streaks", "/routine/habits"],
  ["routine-streaks", "/routine/stats"],
  ["fizruk-active-session", "/fizruk"],
  ["fizruk-active-session", "/fizruk/workouts"],
  ["fizruk-active-session", "/fizruk/progress"],
  ["finyk-month", "/chat"],
  ["empty", "/?tab=reports"],
  ["empty", "/finyk"],
  ["empty", "/finyk/assets"],
  ["empty", "/nutrition"],
  ["empty", "/nutrition/log"],
  ["empty", "/routine"],
  ["empty", "/routine/stats"],
  ["empty", "/fizruk/progress"],
];

/** Чекаємо, доки текст екрана не зміниться двічі поспіль: ліниві секції стали. */
export async function waitForSettledText(page: Page) {
  let previous = "";
  await expect
    .poll(
      async () => {
        const text = await page.locator("body").innerText();
        const same = text === previous;
        previous = text;
        return same;
      },
      { intervals: [700], timeout: 15_000 },
    )
    .toBe(true);
}
