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
  timezoneId: "Europe/Kyiv",
});

test("@storage retries a rejected water history edit for yesterday without changing today", async ({
  page,
}) => {
  test.setTimeout(75_000);
  await page.clock.install({ time: new Date("2026-12-28T12:00:00+02:00") });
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

    const openHistory = page.getByRole("button", { name: /^Історія води:/ });
    await openHistory.click();
    const history = page.getByRole("dialog", {
      name: "Історія води",
      exact: true,
    });
    const editYesterday = page.getByRole("button", {
      name: "Змінити воду за Вчора",
      exact: true,
    });
    const amount = history.getByRole("textbox", {
      name: "Скільки мл води за Вчора",
    });
    const save = history.getByRole("button", { name: "Зберегти", exact: true });
    await expect(editYesterday).toBeVisible({ timeout: 20_000 });
    await editYesterday.click();
    await expect(amount).toHaveValue("0");
    await amount.fill("480");
    await save.click();

    await expect(amount).toHaveValue("480");
    await expect(history.getByRole("alert")).toContainText(
      /^Воду не збережено/,
    );
    await expect(
      history.getByText("Води ще не записано. Можна внести за минулі дні."),
    ).toBeVisible();

    writer.resolve();
    const todayTotal = page.getByRole("button", {
      name: /^Історія води: 0 мл із /,
      includeHidden: true,
    });
    await expect(todayTotal).toBeVisible({ timeout: 20_000 });
    await waitForSqliteRefreshAfter(page, "nutrition", () => save.click());
    await expect(amount).toHaveCount(0);
    await expect(history.getByRole("alert")).toHaveCount(0);

    const yesterdayRow = history
      .getByRole("listitem")
      .filter({ has: editYesterday });
    const todayRow = history.getByRole("listitem").filter({
      has: page.getByRole("button", {
        name: "Змінити воду за Сьогодні",
        exact: true,
      }),
    });
    await expect(yesterdayRow.getByText(/^480 мл(?: ·|$)/)).toBeVisible();
    await expect(todayRow.getByText(/^0 мл(?: ·|$)/)).toBeVisible();

    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForInitialSqliteRefresh(page, "nutrition");
    await expect(todayTotal).toBeVisible();
    await openHistory.click();
    await expect(yesterdayRow).toHaveCount(1);
    await expect(yesterdayRow.getByText(/^480 мл(?: ·|$)/)).toBeVisible();
    await expect(todayRow.getByText(/^0 мл(?: ·|$)/)).toBeVisible();
    expect(errors, "Uncaught page errors").toEqual([]);
  } finally {
    writer.resolve();
  }
});
