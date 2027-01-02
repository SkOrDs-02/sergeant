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
  ).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole("button", { name: "Пошук", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Глобальний пошук" });
  await dialog.getByPlaceholder("Пошук по всіх модулях").fill(term);
  return dialog.getByRole("option", { name: new RegExp(`^${term}`) });
}

test("@storage пошук Хаба показує оновлену суму тієї самої витрати", async ({
  page,
}) => {
  test.setTimeout(75_000);
  const name = "Ремонт старого тостера";
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await page.goto("/finyk/transactions", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");
  const documentStart = await page.evaluate(() => performance.timeOrigin);

  await page.getByRole("button", { name: "Додати", exact: true }).click();
  await page
    .getByTestId("add-sources")
    .getByRole("button", { name: /^Вручну/ })
    .click();
  const add = page.getByRole("dialog", { name: "Додати витрату" });
  await add.getByLabel("Сума ₴", { exact: true }).fill("150");
  await add.getByRole("textbox", { name: /^Назва/ }).fill(name);
  await waitForSqliteRefreshAfter(page, "finyk", () =>
    add.getByRole("button", { name: "Додати витрату", exact: true }).click(),
  );
  await expect(add).toBeHidden();

  const firstResult = await searchFromHub(page, name);
  await expect(firstResult).toContainText(/150\s*₴/);
  await firstResult.click();

  const edit = page.getByRole("dialog", { name, exact: true });
  await edit.getByLabel("Сума ₴", { exact: true }).fill("180");
  await waitForSqliteRefreshAfter(page, "finyk", () =>
    edit.getByRole("button", { name: "Зберегти", exact: true }).click(),
  );
  await expect(edit).toBeHidden();
  await expect(page.getByText(name, { exact: true })).toBeVisible();

  const updatedResult = await searchFromHub(page, name);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);
  await expect(updatedResult).toContainText(/180\s*₴/);
});
