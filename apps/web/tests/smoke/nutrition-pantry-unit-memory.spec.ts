// Status: Active
import { expect, test, type Page } from "@playwright/test";
import { seedFTUX } from "../utils/seedFTUX";
import {
  deferAnonymousMigration,
  waitForInitialSqliteRefresh,
} from "./smokeHelpers";

async function addProduct(page: Page, name: string, amount: number | string) {
  const input = page.getByRole("textbox", { name: "Назва продукту" });
  const open = page.getByRole("button", {
    name: "Додати продукти",
    exact: true,
  });
  await expect(input.or(open).first()).toBeVisible();
  if (!(await input.isVisible())) {
    await open.click();
  }
  await input.fill(`${name} ${amount}`);
  await page.getByRole("button", { name: "Додати", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Додати продукти" });
  if (await sheet.isVisible()) {
    await sheet.getByRole("button", { name: "Закрити", exact: true }).click();
  }
}

test("@storage комора памʼятає обрану одиницю в SQLite", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Сценарію потрібен робочий OPFS SAH.");
  test.setTimeout(60_000);
  const product = `какао ${crypto.randomUUID().slice(0, 8)}`;
  const row = page.getByRole("button", {
    name: `Редагувати ${product}`,
    exact: true,
  });
  await seedFTUX(page, "post-ftux");
  await deferAnonymousMigration(page);
  await page.goto("/nutrition/pantry");
  await waitForInitialSqliteRefresh(page, "nutrition");

  await addProduct(page, product, 350);
  await page.getByRole("button", { name: "350 г", exact: true }).click();
  await expect(row).toContainText("350 г");

  await addProduct(page, product, 200);
  await expect(row).toContainText("550 г");
  await expect(
    page.getByRole("button", { name: "200 г", exact: true }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      localStorage.getItem("nutrition_pantry_ambiguous_unit_memory_v1"),
    ),
  ).toBeNull();

  await page.reload();
  await waitForInitialSqliteRefresh(page, "nutrition");
  await expect(row).toContainText("550 г");
  await addProduct(page, product, 120);
  await expect(row).toContainText("670 г");
  await expect(
    page.getByRole("button", { name: "120 г", exact: true }),
  ).toHaveCount(0);
});

test("@storage повернення покупки без кількості відновлює обидва списки", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Сценарію потрібен робочий OPFS SAH.");
  test.setTimeout(60_000);
  const product = `печиво QA-${crypto.randomUUID().slice(0, 8)}x`;
  const row = page.getByRole("button", {
    name: `Редагувати ${product}`,
    exact: true,
  });
  await seedFTUX(page, "post-ftux");
  await deferAnonymousMigration(page);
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
  await input.press("Enter");
  await purchase.click();
  await transfer.click();
  await expect(purchase).toHaveCount(0);
  await page.getByRole("button", { name: "Повернути", exact: true }).click();
  await expect(purchase).toBeVisible();
  await page.getByRole("tab", { name: "Комора", exact: true }).click();
  await expect(row).toContainText("2 шт");

  await page.reload();
  await waitForInitialSqliteRefresh(page, "nutrition");
  await page.getByRole("tab", { name: "Комора", exact: true }).click();
  await expect(row).toContainText("2 шт");
  await page.getByRole("tab", { name: "Покупки" }).click();
  await expect(purchase).toBeVisible();
});

test("@storage розкладання комори зберігає обидві несумісні одиниці після перезавантаження", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Сценарію потрібен робочий OPFS SAH.");
  test.setTimeout(90_000);
  const suffix = crypto.randomUUID().slice(0, 8);
  const product = `кава ${suffix}`;
  const temporaryName = `запас ${suffix}`;
  const place = page.getByRole("combobox", { name: "Місце зберігання" });
  const rows = page.getByRole("button", {
    name: `Редагувати ${product}`,
    exact: true,
  });
  const bags = rows.filter({ hasText: /2\s*уп/ });
  const grams = rows.filter({ hasText: /200\s*г/ });
  await seedFTUX(page, "post-ftux");
  await deferAnonymousMigration(page);
  await page.goto("/nutrition/pantry");
  await waitForInitialSqliteRefresh(page, "nutrition");

  await place.selectOption("home");
  await addProduct(page, product, "2 уп");
  await expect(bags).toBeVisible();
  await place.selectOption("fridge");
  await addProduct(page, temporaryName, "200 г");
  await page
    .getByRole("button", { name: `Редагувати ${temporaryName}`, exact: true })
    .click();
  const edit = page.getByRole("dialog", { name: temporaryName });
  await edit.getByRole("button", { name: /Назва й одиниця/ }).click();
  await edit.getByRole("textbox", { name: "Назва", exact: true }).fill(product);
  await page
    .getByRole("dialog", { name: product, exact: true })
    .getByRole("button", { name: "Зберегти", exact: true })
    .click();
  await expect(grams).toBeVisible();
  await expect(bags).toHaveCount(0);

  await place.selectOption({ label: "Керувати місцями…" });
  const manager = page.getByRole("dialog", { name: "Місця зберігання" });
  const move = manager.getByRole("listitem").filter({ hasText: product });
  await expect(move).toContainText("Холодильник → Комора");
  await manager
    .getByRole("button", { name: "Розкласти по місцях", exact: true })
    .click();
  await expect(move).toHaveCount(0);
  await manager.getByRole("button", { name: "Закрити", exact: true }).click();
  await expect(rows).toHaveCount(0);
  await place.selectOption("home");
  await expect(bags).toBeVisible();
  await expect(grams).toBeVisible();

  await page.reload();
  await waitForInitialSqliteRefresh(page, "nutrition");
  await place.selectOption("home");
  await expect(bags).toBeVisible();
  await expect(grams).toBeVisible();
});

test("@storage примітка до покупки підсумовує залишки в різних місцях", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const product = `цукор ${crypto.randomUUID().slice(0, 8)}x`;
  const place = page.getByRole("combobox", { name: "Місце зберігання" });
  const row = page.getByRole("button", {
    name: `Редагувати ${product}`,
    exact: true,
  });
  await seedFTUX(page, "post-ftux");
  await deferAnonymousMigration(page);
  await page.goto("/nutrition/pantry");
  await waitForInitialSqliteRefresh(page, "nutrition");

  await place.selectOption("home");
  await addProduct(page, product, "400 г");
  await expect(row).toContainText("400 г");
  await place.selectOption("fridge");
  const temporaryName = `запас ${crypto.randomUUID().slice(0, 8)}x`;
  await addProduct(page, temporaryName, "600 г");
  await page
    .getByRole("button", { name: `Редагувати ${temporaryName}`, exact: true })
    .click();
  const edit = page.getByRole("dialog", { name: temporaryName });
  await edit.getByRole("button", { name: /Назва й одиниця/ }).click();
  await edit.getByRole("textbox", { name: "Назва", exact: true }).fill(product);
  await page
    .getByRole("dialog", { name: product, exact: true })
    .getByRole("button", { name: "Зберегти", exact: true })
    .click();
  await expect(row).toContainText("600 г");

  await page.getByRole("tab", { name: "Покупки" }).click();
  const input = page.getByRole("textbox", {
    name: "Назва товару для списку покупок",
  });
  await input.fill(product);
  await input.press("Enter");
  await expect(page.getByText(`вдома є: ${product} 1000 г`)).toBeVisible();
});
