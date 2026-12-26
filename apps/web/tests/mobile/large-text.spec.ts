/**
 * Великий шрифт системи (200%) на живих маршрутах: жоден напис не лягає на
 * інший, не ріжеться без трьох крапок і не виходить за край екрана. Знахідка
 * огляду 2026-12-26: `low-vision.spec.ts` міряє лише висоту й підписи меню,
 * тож «Завтра» поверх «Сьогодні» лишалось зеленим.
 *
 * Status: Active
 */
import { expect, test } from "@playwright/test";
import { findLargeTextProblems } from "../utils/largeText";
import { applyScenario } from "../utils/scenario";
import { ROUTES, waitForSettledText } from "../utils/screenRoutes";
import { seedFTUX } from "../utils/seedFTUX";

const WIDTHS = [320, 390] as const;

test.describe("великий шрифт", () => {
  test("перевірка ловить накладання, обрізку й вихід за край", async ({
    page,
  }) => {
    await page.setContent(`
      <meta name="viewport" content="width=device-width">
      <div style="position:relative;height:40px">
        <span style="position:absolute;left:0">Сьогодні</span>
        <span style="position:absolute;left:20px">Завтра</span>
      </div>
      <div style="width:30px;overflow:hidden;white-space:nowrap">Надходження</div>
      <div style="position:absolute;left:90vw;top:200px;white-space:nowrap">Вуглеводи за день</div>
      <p>Рядок без дефекту</p>`);
    expect(await findLargeTextProblems(page)).toEqual([
      "обрізано: «Надходження»",
      "за краєм екрана: «Вуглеводи за день»",
      "накладання: «Сьогодні» і «Завтра»",
    ]);
  });

  for (const width of WIDTHS)
    for (const [world, path] of ROUTES)
      test(`${world} ${path} @ ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.addInitScript(() => {
          document.addEventListener("DOMContentLoaded", () => {
            document.documentElement.style.fontSize = "200%";
          });
        });
        await seedFTUX(page, "post-ftux");
        await applyScenario(page, world, path);
        await waitForSettledText(page);
        // Екран помилки теж «без накладань», тож сам по собі пройшов би.
        await expect(
          page.getByRole("button", { name: "Оновити сторінку" }),
        ).toHaveCount(0);
        if (process.env["LT_OUT"])
          await page.screenshot({
            path: `${process.env["LT_OUT"]}/${world}${path.replace(/\W/g, "_")}-${width}.png`,
          });
        expect(await findLargeTextProblems(page)).toEqual([]);
      });
});
