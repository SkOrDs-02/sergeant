// Status: Active
import { expect, test, type Page } from "@playwright/test";
import { getWorld, QA_USER } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForSqliteRefreshAfter } from "../utils/sqliteRefresh";
import { collectPageErrors, waitForInitialSqliteRefresh } from "./smokeHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

async function addProduct(page: Page, name: string, amount: number | string) {
  const input = page.getByRole("textbox", { name: "Назва продукту" });
  const open = page.getByRole("button", {
    name: "Додати продукти",
    exact: true,
  });
  await expect(input.or(open).first()).toBeVisible({ timeout: 15_000 });
  if (!(await input.isVisible())) {
    await open.click();
  }
  await input.fill(`${name} ${amount}`);
  await input.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Додати продукти" });
  if (await sheet.isVisible()) {
    await sheet.getByRole("button", { name: "Закрити", exact: true }).click();
  }
}

test("@extended повернення покупки без кількості відновлює обидва списки", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Сценарію потрібен робочий OPFS SAH.");
  test.setTimeout(85_000);
  const product = "Вівсяне печиво";
  const row = page.getByRole("button", {
    name: `Редагувати ${product}`,
    exact: true,
  });
  await installWorld(page, { ...getWorld("empty"), user: QA_USER });
  await seedFTUX(page, "post-ftux", {
    extra: { ["hub_anon_migration_deferred_v1:" + QA_USER.id]: "1" },
  });
  await page.route(/\/api\/v2\/sync\/pull(?:\?|$)/, (route) =>
    route.fulfill({ json: { ops: [], next_cursor: null } }),
  );
  const errors = await collectPageErrors(page);
  await page.goto("/nutrition/pantry");
  await waitForInitialSqliteRefresh(page, "nutrition");

  await addProduct(page, product, "2 шт");
  await expect(row).toContainText("2 шт");
  await page.getByRole("tab", { name: "Покупки" }).click();
  const input = page.getByRole("textbox", {
    name: "Назва товару для списку покупок",
  });
  const purchase = page.getByRole("button", {
    name: new RegExp(`^${product}`),
  });
  const transfer = page.getByRole("button", {
    name: "Покласти 1 у комору",
    exact: true,
  });
  await input.fill(product);
  await waitForSqliteRefreshAfter(page, "nutrition", () =>
    input.press("Enter"),
  );
  await purchase.click();
  await waitForSqliteRefreshAfter(page, "nutrition", () => transfer.click());
  await expect(purchase).toHaveCount(0);
  await page.getByRole("tab", { name: "Комора", exact: true }).click();
  await expect(row).toContainText("3 шт");
  await waitForSqliteRefreshAfter(page, "nutrition", () =>
    page.getByRole("button", { name: "Повернути", exact: true }).click(),
  );
  await expect(row).toContainText("2 шт");
  await page.getByRole("tab", { name: "Покупки", exact: true }).click();
  await expect(purchase).toBeVisible();

  await page.reload();
  await waitForInitialSqliteRefresh(page, "nutrition");
  await page.getByRole("tab", { name: "Комора", exact: true }).click();
  await expect(row).toContainText("2 шт");
  await page.getByRole("tab", { name: "Покупки" }).click();
  await expect(purchase).toBeVisible();
  expect(errors).toEqual([]);
});
