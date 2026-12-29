// Status: Active
import { expect, test } from "@playwright/test";
import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

test("@extended історія вкладеного пікера зберігає чернетку тренування", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux");
  await page.goto("/fizruk/workouts");
  await page.getByRole("button", { name: "Записати проведене" }).click();
  const start = page.getByLabel("Початок", { exact: true });
  await start.fill("08:25");
  await page.getByRole("button", { name: "Заняття", exact: true }).click();

  await expect(page.getByRole("dialog")).toHaveCount(2);
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(start).toHaveValue("08:25");

  await page.goForward();
  await expect(start).toHaveValue("08:25");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(page).toHaveURL(/\/fizruk\/workouts$/);
});
