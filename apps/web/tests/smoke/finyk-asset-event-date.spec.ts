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

async function openAssets(page: Page) {
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await page.goto("/finyk/assets", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");
}

async function reloadAssets(page: Page) {
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");
}

const dateError = "Дата поза допустимим діапазоном.";

test("@extended журнал фонду зберігає внесок після виправлення дати", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const name = "Резерв на відпустку";
  await openAssets(page);
  await page.getByRole("button", { name: "Додати актив", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Новий актив" });
  await form.getByRole("radio", { name: /^Фонд/ }).click();
  await form.getByRole("textbox", { name: "Назва активу" }).fill(name);
  await form.getByRole("textbox", { name: "Скільки вклав" }).fill("1000");
  await waitForSqliteRefreshAfter(page, "finyk", () =>
    form.getByRole("button", { name: "Додати", exact: true }).click(),
  );
  await expect(form).toBeHidden();

  const expand = page.getByRole("button", { name: new RegExp(`^${name}`) });
  const journal = page.getByRole("button", {
    name: `Історія активу «${name}»`,
    exact: true,
  });
  await expand.click();
  await journal.click();
  await page.getByRole("radio", { name: "Внесок", exact: true }).click();
  await page.getByRole("textbox", { name: "Сума", exact: true }).fill("125,50");
  const date = page.getByLabel("Дата", { exact: true });
  const submit = page.getByRole("button", { name: "Записати", exact: true });
  const entry = page.getByText(/^01\.01\.2100 · Внесок · 125,50/);
  const invalidEntry = page.getByText(/^02\.01\.2100 · Внесок/);

  await date.fill("2100-01-02");
  await expect(page.getByText(dateError, { exact: true })).toBeVisible();
  await expect(submit).toBeDisabled({ timeout: 2500 });
  await expect(invalidEntry).toHaveCount(0);

  await date.fill("2100-01-01");
  await expect(submit).toBeEnabled();
  await waitForSqliteRefreshAfter(page, "finyk", () => submit.click());
  await expect(entry).toHaveCount(1);

  await reloadAssets(page);
  await expand.click();
  await journal.click();
  await expect(entry).toHaveCount(1);
  await expect(invalidEntry).toHaveCount(0);
});

test("@extended платіж за боргом зберігається після виправлення дати", async ({
  page,
}) => {
  test.setTimeout(90_000);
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
  await waitForSqliteRefreshAfter(page, "finyk", () =>
    form.getByRole("button", { name: "Додати", exact: true }).click(),
  );
  await expect(form).toBeHidden();

  const debt = page.getByRole("article", { name, exact: true });
  const expand = debt.getByRole("button", { name: new RegExp(`^${name}`) });
  await expand.click();
  await debt
    .getByRole("button", { name: `Внести платіж по «${name}»`, exact: true })
    .click();
  const payment = page.getByRole("dialog", { name: "Внести платіж" });
  const amount = payment.getByLabel("Сума, ₴", { exact: true });
  await amount.fill("52,75");
  const date = payment.getByLabel("Дата", { exact: true });
  const submit = payment.getByRole("button", { name: "Внести", exact: true });

  await date.fill("1969-12-31");
  await expect(payment.getByText(dateError, { exact: true })).toBeVisible();
  await expect(submit).toBeDisabled({ timeout: 2500 });
  await amount.press("Enter");
  await expect(payment).toBeVisible();

  await date.fill("2099-01-01");
  await expect(payment.getByText(/Дата в майбутньому/)).toBeVisible();
  await expect(submit).toBeDisabled();
  await amount.press("Enter");
  await expect(payment).toBeVisible();

  await date.fill("1970-01-01");
  await expect(submit).toBeEnabled();
  await waitForSqliteRefreshAfter(page, "finyk", () => amount.press("Enter"));
  await expect(payment).toBeHidden();
  await expect(debt).toContainText(/Сплачено\s+52,75/);

  await reloadAssets(page);
  await expand.click();
  await expect(debt).toContainText(/Сплачено\s+52,75/);
});
