// Status: Active
import { expect, test, type Page } from "@playwright/test";

import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForInitialSqliteRefresh } from "./smokeHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

async function openAssets(page: Page) {
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await page.goto("/finyk/assets", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");
}

const dateError = "Дата поза допустимим діапазоном.";

test("@storage журнал фонду відхиляє дату за верхньою межею", async ({
  page,
}) => {
  const name = "Резерв на відпустку";
  await openAssets(page);
  await page.getByRole("button", { name: "Додати актив", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Новий актив" });
  await form.getByRole("radio", { name: /^Фонд/ }).click();
  await form.getByRole("textbox", { name: "Назва активу" }).fill(name);
  await form.getByRole("textbox", { name: "Скільки вклав" }).fill("1000");
  await form.getByRole("button", { name: "Додати", exact: true }).click();
  await expect(form).toBeHidden();

  await page.getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await page.getByRole("button", { name: `Історія активу «${name}»` }).click();
  await page.getByRole("radio", { name: "Внесок", exact: true }).click();
  await page.getByRole("textbox", { name: "Сума", exact: true }).fill("125,50");
  const date = page.getByLabel("Дата", { exact: true });
  const submit = page.getByRole("button", { name: "Записати", exact: true });
  await date.fill("2100-01-02");
  await expect(page.getByText(dateError, { exact: true })).toBeVisible();
  await expect(submit).toBeDisabled();
  await expect(page.getByText(/^02\.01\.2100 · Внесок/)).toHaveCount(0);

  await date.fill("2026-08-19");
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(page.getByText(/19\.08\.2026 · Внесок · 125,50/)).toBeVisible();
});

test("@storage платіж по боргу відхиляє дату за нижньою межею", async ({
  page,
}) => {
  const name = "Борг за велосипед";
  await openAssets(page);
  await page
    .getByRole("button", { name: "Додати борг: я винен", exact: true })
    .click();
  const form = page.getByRole("dialog", { name: "Новий борг" });
  await form
    .getByLabel("Назва боргу (кредит, позика)", { exact: true })
    .fill(name);
  await form
    .getByLabel("Початкова сума боргу у гривнях", { exact: true })
    .fill("1000");
  await form.getByRole("button", { name: "Додати", exact: true }).click();
  await expect(form).toBeHidden();

  const debt = page.getByRole("article", { name, exact: true });
  await debt.getByRole("button", { name: /^Борг за велосипед/ }).click();
  await debt
    .getByRole("button", { name: `Внести платіж по «${name}»` })
    .click();
  const payment = page.getByRole("dialog", { name: "Внести платіж" });
  await payment.getByLabel("Сума, ₴", { exact: true }).fill("52,75");
  const date = payment.getByLabel("Дата", { exact: true });
  const today = await date.inputValue();
  const submit = payment.getByRole("button", { name: "Внести", exact: true });
  await date.fill("1969-12-31");
  await expect(payment.getByText(dateError, { exact: true })).toBeVisible();
  await expect(submit).toBeDisabled();

  await date.fill(today);
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(payment).toBeHidden();
  await expect(debt).toContainText(/Сплачено\s+52,75/);
});
