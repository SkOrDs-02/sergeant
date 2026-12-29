// Status: Active
import { expect, test } from "@playwright/test";

import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForSqliteRefreshAfter } from "../utils/sqliteRefresh";
import { waitForInitialSqliteRefresh } from "./smokeHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

test("@extended прийом їжі повертається на початковий день після скасування на хабі", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const name = "Вівсянка з яблуком";
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux");
  await page.goto("/nutrition/log", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "nutrition");

  await page.getByRole("button", { name: "Додати: Сніданок" }).click();
  const add = page.getByRole("dialog", { name: "Додати прийом їжі" });
  await add.getByRole("button", { name: "Ввести вручну" }).click();
  await add.getByRole("button", { name: /^За всю порцію/ }).click();
  await add.getByLabel("Назва страви", { exact: true }).fill(name);
  await add.getByLabel("Ккал", { exact: true }).fill("250");
  await waitForSqliteRefreshAfter(page, "nutrition", () =>
    add.getByRole("button", { name: "Додати прийом", exact: true }).click(),
  );
  await expect(add).toBeHidden();

  await page.getByRole("button", { name: new RegExp(`^${name}`) }).click();
  const edit = page.getByRole("dialog", { name: "Редагувати прийом їжі" });
  const date = edit.getByLabel("Дата запису", { exact: true });
  const sourceDay = await date.inputValue();
  const destinationDate = new Date(`${sourceDay}T00:00:00Z`);
  destinationDate.setUTCDate(destinationDate.getUTCDate() - 1);
  const destinationDay = destinationDate.toISOString().slice(0, 10);
  const source = page.getByRole("region", { name: `Записи за ${sourceDay}` });
  const destination = page.getByRole("region", {
    name: `Записи за ${destinationDay}`,
  });
  const moveToast = page.getByRole("alert").filter({
    hasText: "Страву перенесено на",
  });

  await date.fill(destinationDay);
  await waitForSqliteRefreshAfter(page, "nutrition", async () => {
    await edit
      .getByRole("button", { name: "Зберегти зміни", exact: true })
      .click();
    await moveToast.hover();
  });
  await expect(edit).toBeHidden();
  await expect(source.getByText(name, { exact: true })).toHaveCount(0);
  await expect(source).toBeVisible();

  await page.getByRole("button", { name: "На хаб", exact: true }).click();
  await expect(
    page.getByRole("navigation", { name: "Розділи хабу" }),
  ).toBeVisible();
  await expect(source).toHaveCount(0);
  await waitForSqliteRefreshAfter(page, "nutrition", () =>
    moveToast.getByRole("button", { name: "Скасувати", exact: true }).click(),
  );

  await page.goto("/nutrition/log", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "nutrition");
  await expect(source.getByText(name, { exact: true })).toHaveCount(1);
  await page
    .getByRole("button", { name: "Попередній день", exact: true })
    .click();
  await expect(destination).toBeVisible();
  await expect(destination.getByText(name, { exact: true })).toHaveCount(0);
});
