/**
 * Правила екрана на живих маршрутах (`docs/design/design/screen-rules.md`):
 * одна суцільна кнопка, заголовок один раз, без «Видалити» біля кожного
 * запису, без «–» замість головного числа й без дати машинним форматом.
 *
 * Status: Active
 */
import { expect, test, type Page } from "@playwright/test";
import { applyScenario } from "../utils/scenario";
import { findScreenRuleViolations } from "../utils/screenRules";
import { seedFTUX } from "../utils/seedFTUX";

type World = Parameters<typeof applyScenario>[1];

const ROUTES: ReadonlyArray<readonly [World, string]> = [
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
async function waitForSettledText(page: Page) {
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

test.describe("правила екрана", () => {
  test("перевірка ловить кожне з пʼяти порушень", async ({ page }) => {
    const ink = "background: rgb(28, 28, 30); color: white";
    await page.setContent(`
      <h2>Борги</h2><h2>Борги</h2>
      <p class="text-style-display">–</p>
      <p>Дата 2026-12-21</p>
      <button style="${ink}">Додати</button>
      <button style="${ink}">Зберегти</button>
      <button>Видалити</button><button>Видалити запис</button>
    `);
    const found = await findScreenRuleViolations(page);
    expect(found.map((v) => v.match(/правило \d+/)?.[0])).toEqual([
      "правило 1",
      "правило 2",
      "правило 5",
      "правило 9",
      "правило 15",
    ]);
  });

  test("прихований текст не вважається порушенням", async ({ page }) => {
    await page.setContent(`
      <p>Дата <span style="opacity: 0">2026-12-21</span></p>
      <div style="opacity: 0"><p>2026-12-22</p></div>
      <p hidden>2026-12-23</p>
    `);
    expect(await findScreenRuleViolations(page)).toEqual([]);
  });

  for (const [world, path] of ROUTES) {
    test(`${world} ${path}`, async ({ page }) => {
      await page.emulateMedia({
        colorScheme: "light",
        reducedMotion: "reduce",
      });
      await seedFTUX(page, "post-ftux", { theme: "light" });
      await applyScenario(page, world, path);
      await expect(page.locator("main, #main").first()).toBeVisible();
      await expect(page.getByText(/^Завантажую/)).toHaveCount(0);
      await waitForSettledText(page);
      expect(await findScreenRuleViolations(page)).toEqual([]);
    });
  }
});
