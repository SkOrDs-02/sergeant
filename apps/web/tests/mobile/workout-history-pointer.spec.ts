/** Status: Active */
import { expect, test } from "@playwright/test";
import { applyScenario } from "../utils/scenario";

// Навіть у вузькому вікні миша має відкривати рядок за тривалістю.
test.use({
  hasTouch: false,
  isMobile: false,
  viewport: { width: 768, height: 900 },
});

test("клік по тривалості відкриває тренування, а не видаляє його", async ({
  page,
}) => {
  await applyScenario(page, "fizruk-active-session", "/fizruk/history");
  const row = page.getByRole("button", { name: /Присідання зі штангою/ });
  const duration = row.getByText(/^1\s*год$/);
  await expect(duration).toBeVisible();
  const box = await duration.boundingBox();
  if (!box) throw new Error("Не видно тривалості");
  // Реальні координати, бо locator.click() перечекає перекриття кнопкою.
  await page.mouse.click(box.x + box.width * 0.7, box.y + box.height / 2);
  await expect(page).toHaveURL(/\/fizruk\/workout\/e2e-workout-legs$/);
  await page.goBack();
  await expect(row).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page
      .getByRole("button", { name: "Видалити", exact: true })
      .and(page.locator(":focus")),
  ).toBeVisible();
});
