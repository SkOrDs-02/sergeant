// Status: Active

import { expect, test, type Page } from "@playwright/test";
import { getWorld, QA_USER } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { gotoWithAbortRetry } from "./routineHelpers";
import { collectPageErrors } from "./smokeHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

async function openSearch(page: Page) {
  await page.getByRole("button", { name: "Пошук", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Глобальний пошук" });
  await expect(dialog).toBeVisible();
  return dialog;
}

test("@extended @hub-search returns from a result and clears recent queries across reload", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await installWorld(page, { ...getWorld("empty"), user: QA_USER });
  await seedFTUX(page, "post-ftux");
  const errors = await collectPageErrors(page);
  await gotoWithAbortRetry(page, "/");

  const dialog = await openSearch(page);
  const search = dialog.getByRole("combobox");
  await search.fill("жим");
  const result = dialog.getByRole("option", { name: /Жим/ }).first();
  await expect(result).toBeVisible();
  await result.click();
  await expect(page.getByTestId("module-header-title")).toHaveText("Фізрук");
  await expect(dialog).toBeHidden();

  await page.goBack();
  await expect(
    page.getByRole("navigation", { name: "Розділи хабу" }),
  ).toBeVisible();
  await expect(dialog).toBeHidden();

  await openSearch(page);
  await expect(
    dialog.getByText("Недавні запити", { exact: true }),
  ).toBeVisible();
  const recent = dialog.getByRole("button", { name: "жим", exact: true });
  await recent.click();
  await expect(search).toHaveValue("жим");
  await expect(result).toBeVisible();

  await dialog
    .getByRole("button", { name: "Очистити пошук", exact: true })
    .click();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(recent).toBeVisible();
  await dialog.getByRole("button", { name: "Очистити", exact: true }).click();
  await expect(recent).toHaveCount(0);

  await page.reload({ waitUntil: "domcontentloaded" });
  await openSearch(page);
  await expect(
    dialog.getByRole("option", { name: /Додати витрату/ }),
  ).toBeVisible();
  await expect(dialog.getByText("Недавні запити", { exact: true })).toHaveCount(
    0,
  );
  await expect(recent).toHaveCount(0);
  expect(errors, "Uncaught page errors").toEqual([]);
});
