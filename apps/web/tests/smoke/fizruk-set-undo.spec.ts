// Status: Active
import { test, expect } from "@playwright/test";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForInitialSqliteRefresh } from "./smokeHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});
test("@critical Фізрук повертає підхід без втрати пізніших правок", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux");
  await page.goto("/fizruk/workouts", { waitUntil: "domcontentloaded" });
  const btn = (name: RegExp | string) =>
    page.getByRole("button", { name, exact: typeof name === "string" });
  const dlg = page.getByRole("dialog").last();
  await expect(btn("Почати тренування")).toBeVisible();
  await waitForInitialSqliteRefresh(page, "fizruk");
  await btn("Почати тренування").click();
  await btn(/Підібрати вправи/).click();
  await dlg
    .getByRole("button", { name: /Жим штанги лежачи/ })
    .first()
    .click();
  await dlg.getByRole("button", { name: /^Почати/ }).click();
  await page.waitForURL(/workout\//);

  const bench = btn(/Відкрити вправу: Жим штанги лежачи/);
  const weight = page.getByRole("textbox", { name: "Вага в кілограмах" });
  const reps = page.getByRole("spinbutton", { name: "Кількість повторень" });
  await bench.click();
  await weight.fill("42,5");
  await reps.fill("8");

  await btn("+ Підхід").click();
  await weight.nth(1).fill("55");
  await reps.nth(1).fill("6");
  await btn(/Підхід 2: оцінка зусилля/).click();
  await btn("RPE 8").click();
  await btn(/Підхід 2, .*змінити тип/).click();
  await btn("Дроп").click();
  await btn(/Видалити підхід 2:/).click();
  await expect(reps).toHaveCount(1);
  await reps.first().fill("11");
  await expect(reps.first()).toHaveValue("11");
  await btn("Повернути").click();
  await expect(reps).toHaveCount(2);
  await expect(reps.first()).toHaveValue("11");
  await expect(reps.nth(1)).toHaveValue("6");
  await expect(weight.nth(1)).toHaveValue("55");
  await expect(btn(/Підхід 2, дроп/)).toBeVisible();
  await expect(btn(/Підхід 2: оцінка зусилля/)).toHaveText("8");
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "fizruk");
  await expect(reps.first()).toHaveValue("11");
  await expect(reps.nth(1)).toHaveValue("6");
});
