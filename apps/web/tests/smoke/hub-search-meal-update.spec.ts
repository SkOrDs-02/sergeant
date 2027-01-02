// Status: Active
import { expect, test, type Page } from "@playwright/test";

import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForSqliteRefreshAfter } from "../utils/sqliteRefresh";
import { waitForInitialSqliteRefresh } from "./smokeHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

async function searchFromHub(page: Page, term: string) {
  await page.getByRole("button", { name: "На хаб", exact: true }).click();
  await expect(
    page.getByRole("navigation", { name: "Розділи хабу" }),
  ).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Пошук", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Глобальний пошук" });
  await dialog.getByPlaceholder("Пошук по всіх модулях").fill(term);
  return dialog.getByRole("option", { name: new RegExp(`^${term}`) });
}

test("@storage пошук Хаба показує оновлену калорійність того самого прийому їжі", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const mealName = "Булгур з айвою";
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux");
  await page.goto("/nutrition/log", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "nutrition");
  const documentStart = await page.evaluate(() => performance.timeOrigin);

  await page.getByRole("button", { name: "Додати: Сніданок" }).click();
  const add = page.getByRole("dialog", { name: "Додати прийом їжі" });
  await add.getByRole("button", { name: "Ввести вручну" }).click();
  await add.getByRole("button", { name: /^За всю порцію/ }).click();
  await add.getByLabel("Назва страви", { exact: true }).fill(mealName);
  await add.getByLabel("Ккал", { exact: true }).fill("250");
  await waitForSqliteRefreshAfter(page, "nutrition", () =>
    add.getByRole("button", { name: "Додати прийом", exact: true }).click(),
  );
  await expect(add).toBeHidden();

  const firstResult = await searchFromHub(page, mealName);
  await expect(firstResult).toContainText("250 ккал");
  await firstResult.click();
  await page
    .getByRole("navigation", { name: "Розділи Їжі" })
    .getByRole("button", { name: "Журнал", exact: true })
    .click();

  const meal = page.getByRole("button", { name: new RegExp(`^${mealName}`) });
  await meal.click();
  const edit = page.getByRole("dialog", { name: "Редагувати прийом їжі" });
  await edit.getByLabel("Ккал", { exact: true }).fill("360");
  await waitForSqliteRefreshAfter(page, "nutrition", () =>
    edit.getByRole("button", { name: "Зберегти зміни", exact: true }).click(),
  );
  await expect(edit).toBeHidden();
  await expect(meal).toContainText(/360\s*ккал/);

  const updatedResult = await searchFromHub(page, mealName);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);
  await expect(updatedResult).toContainText("360 ккал");
});
