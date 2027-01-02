// Status: Active

import { expect, test, type Page } from "@playwright/test";
import { seedFTUX } from "../utils/seedFTUX";
import { collectPageErrors } from "./smokeHelpers";

test.use({ storageState: { cookies: [], origins: [] } });

async function openSearch(page: Page) {
  await page.getByRole("button", { name: "Пошук", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Глобальний пошук" });
  await expect(dialog).toBeVisible();
  return dialog;
}

test("@hub-search returns from a result and clears recent queries across reload", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux");
  const errors = await collectPageErrors(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });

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
