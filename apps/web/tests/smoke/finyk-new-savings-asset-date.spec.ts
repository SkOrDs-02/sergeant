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

test("@extended фонд зберігається після виправлення дати внеску", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const name = "Фонд відкладень";
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await page.goto("/finyk/assets", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");

  await page.getByRole("button", { name: "Додати актив", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Новий актив" });
  await form.getByRole("radio", { name: /^Фонд/ }).click();
  await form.getByRole("textbox", { name: "Назва активу" }).fill(name);
  await form.getByRole("textbox", { name: "Скільки вклав" }).fill("1000");
  const date = form.getByLabel("Дата внеску", { exact: true });
  const add = form.getByRole("button", { name: "Додати", exact: true });

  await date.fill("2100-01-02");
  await expect(
    form.getByText("Дата поза допустимим діапазоном.", { exact: true }),
  ).toBeVisible();
  await expect(add).toBeDisabled({ timeout: 2500 });

  await date.fill("2100-01-01");
  await expect(add).toBeEnabled();
  await waitForSqliteRefreshAfter(page, "finyk", () => add.click());
  await expect(form).toBeHidden();

  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");
  await page.getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await page
    .getByRole("button", { name: `Історія активу «${name}»`, exact: true })
    .click();
  await expect(page.getByText(/^01\.01\.2100 · Внесок/)).toHaveCount(1);
  await expect(page.getByText(/^02\.01\.2100 · Внесок/)).toHaveCount(0);
});
