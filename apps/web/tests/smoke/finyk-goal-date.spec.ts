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

const goalName = "Резерв на ремонт";

async function openCreateGoal(page: Page) {
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await page.goto("/finyk/budgets", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");
  await page
    .getByTestId("nav-action")
    .getByRole("button", { name: "Додати", exact: true })
    .click();
  await page
    .getByTestId("add-sources")
    .getByRole("button", { name: /^Ціль/ })
    .click();
  const form = page.getByRole("form", { name: "Нова ціль бюджету" });
  await form.getByLabel("Назва цілі", { exact: true }).fill(goalName);
  await form.getByLabel("Сума цілі", { exact: true }).fill("5000");
  return form;
}

async function reloadGoalEditor(page: Page) {
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");
  const card = page.getByRole("article", { name: goalName, exact: true });
  await card.getByRole("button", { name: new RegExp(`^${goalName}`) }).click();
  await card.getByRole("button", { name: "Редагувати ціль" }).click();
  return card;
}

test("@extended створення фінансової цілі перевіряє верхню межу дати", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const form = await openCreateGoal(page);
  const date = form.getByLabel("Дата завершення", { exact: true });
  const submit = form.getByRole("button", { name: "Додати", exact: true });

  await date.fill("2100-01-02");
  await expect(
    form
      .getByRole("alert")
      .filter({ hasText: "Дата поза допустимим діапазоном." }),
  ).toBeVisible();
  await expect(submit).toBeDisabled({ timeout: 2500 });

  await date.fill("2100-01-01");
  await expect(submit).toBeEnabled();
  await waitForSqliteRefreshAfter(page, "finyk", () => submit.click());
  await expect(form).toBeHidden();
  const card = await reloadGoalEditor(page);
  await expect(card.getByLabel("Дата завершення", { exact: true })).toHaveValue(
    "2100-01-01",
  );
});

test("@extended редагування фінансової цілі перевіряє нижню межу і зберігає очищення", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const form = await openCreateGoal(page);
  await waitForSqliteRefreshAfter(page, "finyk", () =>
    form.getByRole("button", { name: "Додати", exact: true }).click(),
  );
  await expect(form).toBeHidden();
  const card = await reloadGoalEditor(page);
  const date = card.getByLabel("Дата завершення", { exact: true });
  const save = card.getByRole("button", { name: "Зберегти", exact: true });
  await expect(date).toHaveValue("");

  await date.fill("1969-12-31");
  await expect(
    card
      .getByRole("alert")
      .filter({ hasText: "Дата поза допустимим діапазоном." }),
  ).toBeVisible();
  await expect(save).toBeDisabled({ timeout: 2500 });

  await date.fill("1970-01-01");
  await expect(save).toBeEnabled();
  await waitForSqliteRefreshAfter(page, "finyk", () => save.click());
  await expect(date).toBeHidden();
  await reloadGoalEditor(page);
  await expect(date).toHaveValue("1970-01-01");

  await date.fill("");
  await waitForSqliteRefreshAfter(page, "finyk", () => save.click());
  await expect(date).toBeHidden();
  await reloadGoalEditor(page);
  await expect(date).toHaveValue("");
});
