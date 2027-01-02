// Status: Active
import { expect, test } from "@playwright/test";
import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForInitialSqliteRefresh } from "./smokeHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

test("Аналітика Фініка віднімає повернення від витрат за рахунком", async ({
  page,
}) => {
  test.setTimeout(75_000);
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await page.clock.setFixedTime(new Date("2026-12-27T12:00:00Z"));
  await page.goto("/?tab=settings#settings-privacy", {
    waitUntil: "domcontentloaded",
  });
  await expect(
    page.getByRole("button", { name: "Відновити з файлу" }),
  ).toBeEnabled({ timeout: 20_000 });
  await page
    .locator('input[type="file"][accept*="application/json"]')
    .setInputFiles({
      name: "account-refund.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          kind: "hub-backup",
          schemaVersion: 1,
          finyk: {
            version: 3,
            manualExpenses: [
              {
                id: "cash",
                amount: 200,
                kind: "expense",
                account: "cash",
                category: "food",
                date: "2026-12-08",
                description: "Продукти за готівку",
              },
              {
                id: "other",
                amount: 50,
                kind: "expense",
                category: "food",
                date: "2026-12-09",
                description: "Продукти без рахунку",
              },
              {
                id: "refund",
                amount: 40,
                kind: "income",
                account: "cash",
                date: "2026-12-10",
                description: "Повернення готівкою",
              },
            ],
            excludedStatTxIds: ["manual_refund"],
            txCategories: { manual_refund: "refund:food" },
          },
        }),
      ),
    });
  await Promise.all([
    page.waitForEvent("framenavigated", {
      predicate: (frame) => frame === page.mainFrame(),
    }),
    page.getByRole("button", { name: "Додати відсутнє" }).click(),
  ]);
  await page.goto("/finyk/analytics", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");
  await expect(page.getByRole("region", { name: /^Витрати/ })).toContainText(
    /210/,
  );
  const accounts = page.getByTestId("finyk-analytics-accounts");
  await expect(
    accounts.getByRole("button", { name: /Готівка на руках/ }),
  ).toContainText(/160/);
  await expect(
    accounts.getByRole("button", { name: /Без рахунку/ }),
  ).toContainText(/50/);
});
