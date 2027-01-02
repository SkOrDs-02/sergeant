// Status: Active. Перевірка форми з локальними даними й фіксованими курсами.
import { expect, test, type Page } from "@playwright/test";
import { seedFTUX } from "../utils/seedFTUX";
import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";

async function openExpense(page: Page) {
  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await page.goto("/finyk/transactions");
  const add = page
    .getByTestId("corner-action")
    .getByRole("button", { name: "Додати" });
  await expect(add).toBeVisible({ timeout: 30_000 });
  await add.click();
  await page
    .getByTestId("add-sources")
    .getByRole("button", { name: /^Вручну/ })
    .click();
  const dialog = page.getByRole("dialog", { name: "Додати витрату" });
  await dialog.getByRole("textbox", { name: /^Сума/ }).fill("12");
  await dialog.getByLabel("Валюта", { exact: true }).selectOption("USD");
  return dialog;
}

test("Фінік зберігає ручний курс, якщо НБУ не повернув даних", async ({
  page,
}) => {
  await installWorld(page, {
    ...getWorld("empty"),
    user: getWorld("finyk-month").user,
  });
  const preferences = page.waitForResponse(
    (response) =>
      response.url().endsWith("/me/preferences") &&
      response.request().method() === "GET" &&
      response.ok(),
    { timeout: 45_000 },
  );
  let calls = 0;
  await page.route("**/finyk/nbu-rates", async (route) => {
    const { date, currencyCode } = route.request().postDataJSON().pairs[0];
    calls++;
    await route.fulfill({
      json: {
        rates:
          calls === 2
            ? []
            : [{ date, currencyCode, sourceDate: date, uahPerUnit: 44.75 }],
      },
    });
  });
  const dialog = await openExpense(page);
  const preferencesResponse = await preferences;
  expect(await preferencesResponse.json()).toMatchObject({
    analytics: false,
    aiMemory: false,
    pushNotifications: false,
  });
  const quote = dialog.getByText(/44,75.*НБУ на/);
  await expect(quote).toBeVisible();
  await expect(dialog.getByText(/≈.*537/)).toBeVisible();
  await dialog.getByRole("button", { name: "Змінити курс" }).click();
  const rate = dialog.getByLabel("Гривень за 1 $");
  await rate.fill("45,2");
  const retry = dialog.getByRole("button", { name: "Курс НБУ" });
  await retry.click();
  await expect(rate).toHaveValue("45,2");
  await expect(dialog.getByText(/45,20.*твій курс/)).toBeVisible();
  await retry.click();
  await expect(quote).toBeVisible();
  expect(calls).toBe(3);
});

test("Гість бачить точний курс і обидві суми після зміни валюти й перезавантаження", async ({
  page,
}) => {
  await installWorld(page, getWorld("empty"));
  const dialog = await openExpense(page);
  const save = dialog.getByRole("button", {
    name: "Додати витрату",
    exact: true,
  });
  const rate = dialog.getByLabel("Гривень за 1 $");
  await expect(rate).toBeVisible();
  await save.click();
  await expect(dialog.getByText("Вкажи курс, більший за 0")).toBeVisible();
  await rate.fill("45,123456");
  await expect(dialog.getByText("45,123456 ₴ за 1 $, твій курс")).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Курс НБУ", exact: true }),
  ).toHaveCount(0);
  await dialog.getByLabel("Валюта", { exact: true }).selectOption("EUR");
  const eur = dialog.getByLabel("Гривень за 1 €");
  await expect(eur).toHaveValue("");
  await eur.fill("50");
  await save.click();
  await expect(dialog).toBeHidden();
  const original = page.getByText(/12,00\s*€/);
  await expect(original).toBeVisible();
  await page.reload({ waitUntil: "commit" });
  await expect(original).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/600\s*₴/).first()).toBeVisible();
});
