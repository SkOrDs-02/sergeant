// Status: Active

import { expect, test } from "@playwright/test";
import type {
  NutritionShoppingListResponse,
  SyncV2PullResponse,
} from "@sergeant/api-client";
import { getWorld, QA_USER } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForSqliteRefreshAfter } from "../utils/sqliteRefresh";
import { collectPageErrors, waitForInitialSqliteRefresh } from "./smokeHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

test("@storage generated shopping preview remains open when SQLite declines confirmation", async ({
  page,
}) => {
  test.setTimeout(75_000);
  await installWorld(page, { ...getWorld("empty"), user: QA_USER });
  await seedFTUX(page, "post-ftux", {
    extra: {
      [`hub_anon_migration_deferred_v1:${QA_USER.id}`]: "1",
      nutrition_week_plan_v1: JSON.stringify({
        plan: {
          days: [
            {
              day: "Понеділок",
              meals: [{ title: "Каша", ingredients: ["Кускус 300 г"] }],
            },
          ],
        },
        raw: "",
        savedAt: 1793602800000,
      }),
    },
  });
  const errors = await collectPageErrors(page);
  // Hold the normal initial storage readiness boundaries until the first confirmation.
  const writer = Promise.withResolvers<void>();
  let deferredWriters = 0;
  await page.route(/\/assets\/dualWriteBoot-[\w-]+\.js$/, async (route) => {
    deferredWriters++;
    await writer.promise;
    await route.continue();
  });
  const persisted = {
    id: "qa-existing-salt",
    name: "Сіль",
    quantity: "50 г",
    note: "",
    checked: false,
    source: "manual",
  };
  const timestamp = new Date(Date.now() - 86_400_000).toISOString();
  const pulled: SyncV2PullResponse = {
    ops: [
      {
        id: 1,
        table: "nutrition_shopping_list",
        op: "insert",
        client_ts: timestamp,
        server_ts: timestamp,
        origin_device_id: null,
        row: {
          user_id: QA_USER.id,
          data_json: JSON.stringify({
            categories: [{ name: "Інше", items: [persisted] }],
          }),
          updated_at: timestamp,
        },
      },
    ],
    next_cursor: null,
  };
  let initialPull = true;
  await page.route(/\/api\/v2\/sync\/pull(?:\?|$)/, async (route) => {
    await writer.promise;
    const response: SyncV2PullResponse = initialPull
      ? pulled
      : { ops: [], next_cursor: null };
    initialPull = false;
    await route.fulfill({ json: response });
  });

  const shoppingResponse: NutritionShoppingListResponse = {
    categories: [
      {
        name: "Крупи",
        items: [
          {
            id: "si_1793602800000_qa-preview-1",
            name: "Кускус",
            quantity: "300 г",
            checked: false,
            note: "",
          },
        ],
      },
    ],
    rawText: null,
  };
  let generated = 0;
  await page.route(
    /\/api(?:\/v\d+)?\/nutrition\/shopping-list$/,
    async (route) => {
      expect(route.request().method()).toBe("POST");
      expect(route.request().postDataJSON()).toMatchObject({
        weekPlan: { days: [{ day: "Понеділок" }] },
      });
      generated++;
      await route.fulfill({ json: shoppingResponse });
    },
  );

  try {
    await page.goto("/nutrition/pantry", { waitUntil: "domcontentloaded" });
    await expect.poll(() => deferredWriters).toBeGreaterThan(0);
    await page.getByRole("tab", { name: "Покупки", exact: true }).click();
    await page.getByRole("radio", { name: /Тижневий план/ }).click();
    await page
      .getByRole("button", { name: "Згенерувати список покупок", exact: true })
      .click();

    const preview = page.getByRole("dialog", {
      name: "Перевір список покупок",
    });
    await expect(preview).toBeVisible();
    expect(generated).toBe(1);
    await expect(preview.getByText(/Кускус.*300 г/i)).toBeVisible();
    const save = preview.getByRole("button", {
      name: "Зберегти список",
      exact: true,
    });
    await expect(save).toBeEnabled({ timeout: 20_000 });
    await save.click();
    await expect(preview).toBeVisible();
    await expect(preview.getByRole("alert")).toContainText(
      /^Список не збережено/,
    );
    await expect(preview.getByText(/Кускус.*300 г/i)).toBeVisible();
    writer.resolve();
    const manual = page.getByRole("textbox", {
      name: "Назва товару для списку покупок",
      includeHidden: true,
    });
    await expect(manual).toBeEnabled({ timeout: 20_000 });
    await expect(preview.getByText(/Сіль.*50 г/i)).toBeVisible({
      timeout: 20_000,
    });
    await waitForSqliteRefreshAfter(page, "nutrition", () => save.click());
    await expect(preview).toBeHidden();
    const purchase = page.getByRole("button", { name: /^Кускус/i });
    await expect(purchase.getByText("300 г", { exact: true })).toBeVisible();

    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForInitialSqliteRefresh(page, "nutrition");
    await page.getByRole("tab", { name: "Покупки", exact: true }).click();
    await expect(preview).toBeHidden();
    await expect(purchase).toHaveCount(1);
    await expect(purchase.getByText("300 г", { exact: true })).toBeVisible();
    expect(generated).toBe(1);
    expect(errors, "Uncaught page errors").toEqual([]);
  } finally {
    writer.resolve();
  }
});
