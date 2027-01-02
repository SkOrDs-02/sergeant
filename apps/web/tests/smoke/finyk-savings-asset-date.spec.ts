// Status: Active
import { expect, test } from "@playwright/test";

import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { settleToasts, waitForInitialSqliteRefresh } from "./smokeHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

test("@storage депозит зберігається лише після виправлення дати початку", async ({
  page,
  browserName,
}) => {
  const name = "Депозит на ремонт";
  const row = page.getByRole("button", { name: /^Депозит на ремонт/ });
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
  await page.goto("/finyk/assets", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");

  await page.getByRole("button", { name: "Додати актив", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Новий актив" });
  await form.getByRole("radio", { name: /^Депозит/ }).click();
  await form.getByRole("textbox", { name: "Назва активу" }).fill(name);
  await form.getByRole("textbox", { name: "Скільки вклав" }).fill("1000");
  await form.getByLabel("Ставка, % річних", { exact: true }).fill("10");

  const start = form.getByLabel("Відсотки з", { exact: true });
  const submit = form.getByRole("button", { name: "Додати", exact: true });
  await start.fill("1969-12-31");
  await expect(
    form
      .getByRole("alert")
      .filter({ hasText: "Дата поза допустимим діапазоном." }),
  ).toBeVisible();
  await expect(submit).toBeDisabled();
  await expect(row).toHaveCount(0);

  await start.fill("2026-04-01");
  await expect(form.getByLabel("Кінець строку", { exact: true })).toHaveValue(
    "",
  );
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(form).toBeHidden();
  await expect(row).toBeVisible();
  // Chromium also exercises persistence through the OPFS SAH path.
  if (browserName === "chromium") {
    await settleToasts(page);
    await page.reload();
    await waitForInitialSqliteRefresh(page, "finyk");
  }
  await row.click();
  await page.getByRole("button", { name: `Історія активу «${name}»` }).click();
  await expect(page.getByText(/^01\.04\.2026 · Внесок/)).toBeVisible();
});
