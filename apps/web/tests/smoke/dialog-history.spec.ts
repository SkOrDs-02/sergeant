// Status: Active
import { expect, test } from "@playwright/test";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForInitialSqliteRefresh } from "./smokeHelpers";

test("@critical історія вкладеного пікера зберігає чернетку тренування", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux");
  await page.goto("/fizruk/workouts");
  await waitForInitialSqliteRefresh(page, "fizruk");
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
