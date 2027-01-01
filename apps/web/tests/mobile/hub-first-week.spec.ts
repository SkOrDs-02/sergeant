// Status: Active
import { expect, test } from "@playwright/test";
import { getWorld } from "../fixtures/worlds";
import { applyScenario, installWorld } from "../utils/scenario";
import finykMonth from "../fixtures/worlds/finyk-month.json" with { type: "json" };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "sergeant.analytics_consent_decision.v1",
      JSON.stringify({ v: "denied" }),
    );
  });
  await installWorld(page, getWorld("empty"));
  await page.goto("/");
});
test("після омлету й перезавантаження немає сторонніх кроків", async ({
  page,
}) => {
  await page.getByText(/Омлет/).first().click();
  await page.getByRole("button", { name: "Записати їжу" }).click();
  await expect(page.getByText("Їжу записано")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Зараз", { exact: true })).toBeVisible();
  await expect(page.getByTestId("checklist-now-row")).toHaveCount(0);
});
test("крок до Аналізу з’являється після ліміту, Назад повертає на Головну", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Приклад «Кава»" }).click();
  await page.getByLabel("Сума, ₴").fill("87");
  await page.getByRole("button", { name: "Записати витрату" }).click();
  const heading = page.getByText("Зараз", { exact: true });
  await expect(page.getByText("Витрату записано")).toBeVisible();
  await page.reload();
  await expect(heading).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId("checklist-now-row")).toHaveCount(0);
  // Міст записує лише локальні ліміти. Гість лишається без банку.
  const empty = getWorld("empty");
  const budget = finykMonth.local.finykBudgets;
  await applyScenario(page, "empty", "/", {
    ...empty,
    local: { scenario: "empty", finykBudgets: budget },
  });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  const steps = page.getByText(/Перші кроки у Фініку/);
  await expect(steps).toBeVisible({ timeout: 10000 });
  await steps.click();
  const action = page.getByRole("button", { name: "Переглянути аналітику" });
  await expect(action).toBeVisible();
  expect(
    await action.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await action.click();
  await expect(page).toHaveURL(/\/finyk\/analytics$/);
  await expect(
    page.getByRole("heading", { name: "Аналіз", exact: true }),
  ).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL((url) => url.pathname === "/");
  await expect(heading).toBeFocused();
  await expect(page.getByTestId("checklist-now-row")).toHaveCount(0);
});
