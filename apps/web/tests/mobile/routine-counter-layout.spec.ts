/** Status: Active */
import { expect, test } from "@playwright/test";
import { applyScenario } from "../utils/scenario";

// Вузьке вікно з мишею залишає поряд з лічильником ще й дію свайпу.
test.use({
  hasTouch: false,
  isMobile: false,
  viewport: { width: 768, height: 900 },
});

test("лічильник не стискає назву до колонки літер і додає по одиниці", async ({
  page,
}) => {
  await applyScenario(page, "routine-streaks", "/routine");
  await page.getByRole("tab", { name: "Звички", exact: true }).click();
  await page.getByRole("button", { name: "Нова звичка", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Нова звичка" });
  const title = "Склянки води";
  await dialog.getByLabel("Назва звички").fill(title);
  await dialog.getByText("Більше опцій", { exact: true }).click();
  await dialog.getByLabel("Ціль на день").fill("3");
  await dialog
    .getByRole("button", { name: "Додати звичку", exact: true })
    .click();
  await expect(dialog).toBeHidden();
  await page.getByRole("tab", { name: "Огляд", exact: true }).click();

  const add = page.getByRole("button", {
    name: `Додати: ${title}`,
    exact: true,
  });
  await add.click();
  await expect(page.getByText("1 з 3", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 780 });
  await page.evaluate(async () => {
    document.documentElement.style.fontSize = "200%";
    await document.fonts.ready;
  });
  const name = page
    .getByRole("button", { name: `Деталі: ${title}` })
    .getByText(title, { exact: true });
  await expect
    .poll(() =>
      name.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getClientRects().length;
      }),
    )
    .toBeLessThanOrEqual(2);
  await add.click();
  await expect(page.getByText("2 з 3", { exact: true })).toBeVisible();
});
