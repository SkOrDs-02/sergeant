// Status: Active

import { expect, test, type Page } from "@playwright/test";
import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForSqliteRefreshAfter } from "../utils/sqliteRefresh";
import { collectPageErrors, waitForInitialSqliteRefresh } from "./smokeHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

const shoppingTab = (page: Page) =>
  page.getByRole("tab", { name: "Покупки", exact: true });
const pantryTab = (page: Page) =>
  page.getByRole("tab", { name: "Комора", exact: true });

test("@storage checked purchases survive reload and only transfer once their units are known", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux");
  const errors = await collectPageErrors(page);
  await page.goto("/nutrition/pantry", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "nutrition");

  const rice = page.getByRole("button", {
    name: "Редагувати рис",
    exact: true,
  });
  const pantryInput = page.getByRole("textbox", { name: "Назва продукту" });
  const addProducts = page.getByRole("button", {
    name: "Додати продукти",
    exact: true,
  });
  await expect(pantryInput.or(addProducts).first()).toBeVisible();
  if (!(await pantryInput.isVisible())) await addProducts.click();
  await pantryInput.fill("рис 200 г");
  await waitForSqliteRefreshAfter(page, "nutrition", () =>
    page.getByRole("button", { name: "Додати", exact: true }).click(),
  );
  const addSheet = page.getByRole("dialog", { name: "Додати продукти" });
  if (await addSheet.isVisible()) {
    await addSheet
      .getByRole("button", { name: "Закрити", exact: true })
      .click();
  }
  await expect(rice).toContainText("200 г");

  const amountKnown = page.getByRole("button", { name: /^кускус/i });
  const amountAmbiguous = page.getByRole("button", { name: /^тахіні/i });
  const couscous = page.getByRole("button", {
    name: "Редагувати кускус",
    exact: true,
  });
  const tahini = page.getByRole("button", {
    name: "Редагувати тахіні",
    exact: true,
  });
  const input = page.getByRole("textbox", {
    name: "Назва товару для списку покупок",
  });
  const resolveGrams = page.getByRole("button", { name: "350 г", exact: true });

  await shoppingTab(page).click();
  await input.fill("кускус 300 г");
  await input.press("Enter");
  await amountKnown.click();
  await expect(amountKnown).toHaveAttribute("aria-pressed", "true");
  await input.fill("тахіні 350");
  await input.press("Enter");
  await waitForSqliteRefreshAfter(page, "nutrition", () =>
    amountAmbiguous.click(),
  );
  await expect(amountAmbiguous).toHaveAttribute("aria-pressed", "true");

  await expect(page.getByText(/^Список не збережено/)).toHaveCount(0);
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "nutrition");
  await pantryTab(page).click();
  await expect(rice).toContainText("200 г");
  await expect(couscous).toHaveCount(0);
  await expect(tahini).toHaveCount(0);
  await shoppingTab(page).click();
  await expect(amountKnown).toHaveAttribute("aria-pressed", "true");
  await expect(amountAmbiguous).toHaveAttribute("aria-pressed", "true");

  await waitForSqliteRefreshAfter(page, "nutrition", () =>
    page
      .getByRole("button", { name: "Покласти 2 у комору", exact: true })
      .click(),
  );
  await expect(amountKnown).toHaveCount(0);
  await expect(amountAmbiguous).toHaveAttribute("aria-pressed", "true");
  await expect(amountAmbiguous).toContainText("Чекає відповіді: шт чи г?");
  await expect(resolveGrams).toBeVisible();

  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "nutrition");
  await pantryTab(page).click();
  await expect(couscous).toContainText("300 г");
  await expect(tahini).toHaveCount(0);
  await shoppingTab(page).click();
  await expect(amountKnown).toHaveCount(0);
  await expect(amountAmbiguous).toHaveAttribute("aria-pressed", "true");

  await page
    .getByRole("button", { name: "Покласти 1 у комору", exact: true })
    .click();
  await waitForSqliteRefreshAfter(page, "nutrition", () =>
    resolveGrams.click(),
  );
  await expect(amountAmbiguous).toHaveCount(0);
  await pantryTab(page).click();
  await expect(couscous).toContainText("300 г");
  await expect(tahini).toContainText("350 г");

  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "nutrition");
  await pantryTab(page).click();
  await expect(couscous).toHaveCount(1);
  await expect(couscous.getByText("300 г", { exact: true })).toBeVisible();
  await expect(tahini).toHaveCount(1);
  await expect(tahini.getByText("350 г", { exact: true })).toBeVisible();
  await shoppingTab(page).click();
  await expect(amountKnown).toHaveCount(0);
  await expect(amountAmbiguous).toHaveCount(0);
  expect(errors, "Uncaught page errors").toEqual([]);
});
