// Status: Active

import { expect, test } from "@playwright/test";
import type { SyncV2PullResponse } from "@sergeant/api-client";
import { getWorld, QA_USER } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForSqliteRefreshAfter } from "../utils/sqliteRefresh";
import { collectPageErrors } from "./smokeHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

const pullPath = /\/api\/v2\/sync\/pull(?:\?|$)/;
const timestamp = "2026-12-28T12:00:00Z";

const partialPull: SyncV2PullResponse = {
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
          categories: [
            {
              name: "Інше",
              items: [
                {
                  id: "qa-nut",
                  name: "Нут",
                  quantity: "275 г",
                  note: "",
                  checked: true,
                },
              ],
            },
          ],
        }),
        updated_at: timestamp,
      },
    },
  ],
  next_cursor: null,
  held_back: true,
};

test("@storage retains a checked purchase when the memory pantry is still waiting for its first pull", async ({
  page,
  baseURL,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "Для ліміту сховища потрібен Chromium CDP.",
  );
  test.setTimeout(75_000);
  if (!baseURL) throw new Error("A local preview baseURL is required.");

  await page.clock.install({ time: new Date("2026-12-28T15:00:00Z") });
  await installWorld(page, { ...getWorld("empty"), user: QA_USER });
  await seedFTUX(page, "post-ftux", {
    extra: { [`hub_anon_migration_deferred_v1:${QA_USER.id}`]: "1" },
  });
  const errors = await collectPageErrors(page);

  // A fresh browser origin with a tiny quota cannot open persistent SQLite.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Storage.overrideQuotaForOrigin", {
    origin: new URL(baseURL).origin,
    quotaSize: 1,
  });

  let firstPull = true;
  let finishPull = false;
  await page.route(pullPath, async (route) => {
    const response: SyncV2PullResponse = firstPull
      ? partialPull
      : {
          ops: [],
          next_cursor: null,
          ...(finishPull ? {} : { held_back: true }),
        };
    firstPull = false;
    await route.fulfill({ json: response });
  });

  await page.goto("/nutrition/pantry", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByText("Нові записи можуть зникнути", { exact: true }),
  ).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole("tab", { name: "Покупки", exact: true }).click();

  const purchase = page.getByRole("button", { name: /^Нут/i });
  const transfer = page.getByRole("button", {
    name: "Покласти 1 у комору",
    exact: true,
  });
  await expect(purchase).toHaveAttribute("aria-pressed", "true", {
    timeout: 20_000,
  });
  await expect(purchase.getByText("275 г", { exact: true })).toBeVisible();
  await transfer.click();

  await expect(purchase).toHaveAttribute("aria-pressed", "true");
  await expect(transfer).toBeVisible();
  const toasts = page.getByTestId("toast-tray");
  await expect(
    toasts.getByText(
      "Не вдалося покласти покупки в комору. Спробуй ще раз після синхронізації.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    toasts.getByText("1 позиція у коморі", { exact: true }),
  ).toHaveCount(0);

  const settled = page.waitForResponse(async (response) => {
    if (!pullPath.test(response.url()) || !response.ok()) return false;
    const body: SyncV2PullResponse = await response.json();
    return body.next_cursor === null && !body.held_back;
  });
  finishPull = true;
  await page.clock.fastForward(80_000);
  await settled;

  await waitForSqliteRefreshAfter(page, "nutrition", () => transfer.click());
  await expect(purchase).toHaveCount(0);
  await page.getByRole("tab", { name: "Комора", exact: true }).click();
  const pantryItem = page.getByRole("button", {
    name: "Редагувати Нут",
    exact: true,
  });
  await expect(pantryItem).toHaveCount(1);
  await expect(pantryItem.getByText("275 г", { exact: true })).toBeVisible();
  expect(errors, "Uncaught page errors").toEqual([]);
});
