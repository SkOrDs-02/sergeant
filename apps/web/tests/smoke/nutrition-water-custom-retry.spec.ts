// Status: Active

import { expect, test } from "@playwright/test";
import { getWorld, QA_USER } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForSqliteRefreshAfter } from "../utils/sqliteRefresh";
import { collectPageErrors, waitForInitialSqliteRefresh } from "./smokeHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

test("@storage keeps the custom water amount available to retry after a rejected save", async ({
  page,
}) => {
  test.setTimeout(75_000);
  await installWorld(page, { ...getWorld("empty"), user: QA_USER });
  await seedFTUX(page, "post-ftux", {
    extra: { [`hub_anon_migration_deferred_v1:${QA_USER.id}`]: "1" },
  });
  const errors = await collectPageErrors(page);

  const writer = Promise.withResolvers<void>();
  let deferredWriters = 0;
  await page.route(/\/assets\/dualWriteBoot-[\w-]+\.js$/, async (route) => {
    deferredWriters++;
    await writer.promise;
    await route.continue();
  });
  await page.route(/\/api\/v2\/sync\/pull(?:\?|$)/, async (route) => {
    await writer.promise;
    await route.fulfill({ json: { ops: [], next_cursor: null } });
  });

  try {
    await page.goto("/nutrition", { waitUntil: "domcontentloaded" });
    await waitForInitialSqliteRefresh(page, "nutrition");
    await expect.poll(() => deferredWriters).toBeGreaterThan(0);

    await page.getByRole("button", { name: "Додати", exact: true }).click();
    await page
      .getByRole("dialog", { name: "Додати", exact: true })
      .getByRole("button", { name: /^Вода/ })
      .click();

    const sheet = page.getByRole("dialog", { name: "Вода", exact: true });
    const amount = sheet.getByRole("textbox", { name: "Свій обʼєм у мл" });
    const save = sheet.getByRole("button", { name: "Записати", exact: true });
    await amount.fill("350");
    await expect(save).toBeEnabled({ timeout: 20_000 });
    await save.click();

    await expect(sheet).toBeVisible();
    await expect(amount).toHaveValue("350");
    await expect(sheet.getByRole("alert")).toContainText(/^Воду не збережено/);
    await expect(page.getByText(/^Воду не збережено/)).toHaveCount(1);
    await expect(
      page.getByRole("button", {
        name: /^Історія води: 350 мл/,
        includeHidden: true,
      }),
    ).toHaveCount(0);

    writer.resolve();
    await expect(
      page.getByRole("button", {
        name: /^Історія води: 0 мл/,
        includeHidden: true,
      }),
    ).toBeVisible({ timeout: 20_000 });
    await waitForSqliteRefreshAfter(page, "nutrition", () => save.click());
    await expect(sheet).toBeHidden();

    const recorded = page.getByRole("button", {
      name: /^Історія води: 350 мл із /,
    });
    await expect(recorded).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForInitialSqliteRefresh(page, "nutrition");
    await expect(recorded).toBeVisible();
    expect(errors, "Uncaught page errors").toEqual([]);
  } finally {
    writer.resolve();
  }
});
