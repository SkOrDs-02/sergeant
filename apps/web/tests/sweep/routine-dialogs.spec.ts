// Status: Active. Локальна браузерна перевірка редагування звички.
import { expect, test } from "@playwright/test";
import { mockApi } from "../mobile/audit";
import { seedFTUX } from "../utils/seedFTUX";

import { seedRichBackup } from "../utils/richBackup";
test.skip(
  process.env["SWEEP_RICH"] !== "1",
  "Потрібен Vite dev з імпортом резервної копії",
);
test.use({ serviceWorkers: "block" });

test("rich routine profile saves a renamed habit after reload", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(210000);
  if (!baseURL || new URL(baseURL).hostname !== "127.0.0.1") {
    throw Error("Local preview required");
  }
  await page
    .context()
    .route("**/*", (route) =>
      new URL(route.request().url()).origin === baseURL &&
      !new URL(route.request().url()).pathname.startsWith("/api/")
        ? route.continue()
        : route.abort(),
    );
  await mockApi(page);
  await seedFTUX(page, "post-ftux");
  const seed = await seedRichBackup(page);
  expect(seed.ok, seed.stage + " " + seed.detail).toBe(true);
  await page.goto("/routine/habits");
  const row = (name: string) =>
    page
      .locator("#routine-panel-habits")
      .getByRole("button", { name: new RegExp("^" + name) });
  await row("Вода 2 л").click({ timeout: 20000 });
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Редагувати", exact: true })
    .click({ timeout: 5000 });
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").first().fill("Вода після прогулянки");
  await dialog.getByRole("button", { name: "Зберегти зміни" }).click();
  const details = page.getByRole("dialog", { name: "Вода після прогулянки" });
  await expect(details).toBeVisible();
  await details.getByRole("button", { name: "Закрити", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row("Вода після прогулянки")).toBeVisible();
  await page.reload();
  await expect(row("Вода після прогулянки")).toBeVisible({
    timeout: 20000,
  });
  await expect(row("Вода 2 л")).toHaveCount(0);
});
