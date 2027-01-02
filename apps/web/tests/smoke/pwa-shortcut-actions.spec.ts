// Status: Active
import { expect, test } from "@playwright/test";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForInitialSqliteRefresh } from "./smokeHelpers";

test("@critical ярлик їжі відкриває форму один раз на запуск", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux");
  const shortcut = "/?module=nutrition&action=add_meal";
  const dialog = page
    .getByRole("dialog")
    .filter({ hasText: /Джерело страви|Додати прийом їжі/ });
  const navigation = page.getByRole("navigation", { name: "Розділи Їжі" });

  await page.goto(shortcut);
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(/\/nutrition\/log$/);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.reload();
  await waitForInitialSqliteRefresh(page, "nutrition");
  await expect(navigation).toBeVisible();
  await expect(dialog).toHaveCount(0);

  await page.goto(shortcut);
  await expect(dialog).toBeVisible({ timeout: 15_000 });
});

test("@critical пряме посилання на журнал прибирає виконану дію з URL", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux");
  const dialog = page
    .getByRole("dialog")
    .filter({ hasText: /Джерело страви|Додати прийом їжі/ });
  await page.goto("/nutrition/log?action=add_meal&source=pwa");
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(/\/nutrition\/log\?source=pwa$/);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.reload();
  await waitForInitialSqliteRefresh(page, "nutrition");
  await expect(
    page.getByRole("navigation", { name: "Розділи Їжі" }),
  ).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/nutrition\/log\?source=pwa$/);
});
