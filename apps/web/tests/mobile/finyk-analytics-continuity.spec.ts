// Status: Active
import { expect, test } from "@playwright/test";
import {
  getWorld,
  monoAccounts,
  monoSyncState,
  monoTransactionsPage,
} from "../fixtures/worlds";
import { applyScenario, installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";

test.beforeEach(async ({ page }) => {
  await seedFTUX(page, "post-ftux", { theme: "dark" });
});

test("Аналіз → Операції зберігає рахунок та категорію, їх можна зняти окремо", async ({
  page,
}) => {
  const world = getWorld("finyk-month");
  // На білій картці тільки ці два таксі. Заправка WOG є у тій самій категорії на чорній.
  await installWorld(page, world);
  await page.context().route("**/mono/**", async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname.endsWith("/accounts")) {
      const [black] = monoAccounts(world);
      return route.fulfill({
        json: [
          black,
          {
            ...black,
            monoAccountId: "e2e-second",
            type: "white",
            maskedPan: ["537541******6767"],
          },
        ],
      });
    }
    if (pathname.endsWith("/transactions")) {
      const json = monoTransactionsPage(world, {
        from: searchParams.get("from"),
        to: searchParams.get("to"),
      });
      for (const tx of json.data) {
        if (tx.description === "Uklon" || tx.description === "Bolt")
          tx.monoAccountId = "e2e-second";
        // Після скидання фільтра минулі дні згортаються. Контрольну
        // операцію лишаємо в розгорнутому дні, щоб перевіряти саме рахунок.
        if (tx.description === "WOG") tx.time = new Date().toISOString();
      }
      return route.fulfill({ json });
    }
    if (pathname.endsWith("/sync-state"))
      return route.fulfill({
        json: { ...monoSyncState(world), accountsCount: 2 },
      });
    return route.fallback();
  });
  await page.goto("/finyk/analytics");
  const card = page.getByRole("button", { name: /Біла картка/ });
  await expect(card).toBeVisible({ timeout: 15000 });
  await card.click();
  const row = page.getByRole("button", { name: /Транспорт/ }).first();
  await expect(row).toContainText("539");
  await row.click();
  await expect(page).toHaveURL(/transactions\?.*acc=e2e-second/);
  await expect(page.getByText("Uklon", { exact: true })).toBeVisible();
  await expect(page.getByText("Bolt", { exact: true })).toBeVisible();
  await expect(page.getByText("WOG", { exact: true })).toHaveCount(0);
  const category = page.getByRole("button", {
    name: /Прибрати фільтр за категорією/,
  });
  await expect(category).toBeVisible();
  await page.getByRole("button", { name: "Скинути фільтри" }).click();
  await expect(page.getByText("WOG", { exact: true })).toBeVisible();
  await expect(category).toBeVisible();
  await category.click();
  await expect(page).not.toHaveURL(/[?&](acc|f)=/);
});

test("Enter відкриває продовження списку, Назад повертає до вибраної категорії", async ({
  page,
}) => {
  await applyScenario(page, "finyk-month", "/finyk/analytics");
  const toggle = page.getByTestId("finyk-analytics-bars-toggle");
  await toggle.focus();
  await page.keyboard.press("Enter");
  const seventh = page.getByRole("button", { name: /Транспорт/ }).first();
  await expect(seventh).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/transactions\?.*f=transport/);
  await page.goBack();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(seventh).toBeFocused();
  await expect(seventh).toBeInViewport();
});
