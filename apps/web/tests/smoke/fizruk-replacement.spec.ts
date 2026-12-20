// Status: Active
import { test, expect } from "@playwright/test";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForInitialSqliteRefresh, collectPageErrors } from "./smokeHelpers";

// Кожна перевірка залишає власну чернетку. Спільний акаунт smoke
// синхронізує її в наступну перевірку й блокує старт нової сесії.
test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});
for (const viaDetails of [true, false])
  test(`@critical Фізрук замінює вправу через ${viaDetails ? "деталі" : "рядок каталогу"}`, async ({
    page,
  }) => {
    const errors = await collectPageErrors(page);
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

    const rows = btn(/^Відкрити вправу:/);
    const bench = btn("Відкрити вправу: Жим штанги лежачи");
    const squat = btn("Відкрити вправу: Присідання зі штангою");
    const browse = async () => {
      await btn(/Ще дії з вправою: Жим штанги лежачи/).click();
      await page.getByRole("menuitem", { name: /^Замінити вправу/ }).click();
      await btn(/Обрати з каталогу/).click();
      await page.getByPlaceholder("Пошук вправи").fill("присідання");
    };
    await browse();
    await btn(/Квадрицепс/)
      .first()
      .click();
    const details = btn("Деталі вправи").first();
    await details.click();
    await btn("Закрити").last().click();
    await btn("Скасувати").click();
    await expect(bench).toBeVisible();
    await expect(btn(/Ще дії з вправою: Жим штанги лежачи/)).toBeFocused();
    await expect(rows).toHaveCount(1);
    await browse();
    if (viaDetails) {
      await details.click();
      await expect(btn(/Додати в активне тренування/)).toHaveCount(0);
      await btn("Замінити вправу").click();
    } else {
      await btn(/^Присідання зі штангою/)
        .first()
        .click();
    }
    await expect(squat).toBeVisible();
    await expect(rows).toHaveCount(1);
    await expect(bench).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await btn("Згорнути").click();
    await page.waitForURL(/workouts/);
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForInitialSqliteRefresh(page, "fizruk");
    await btn("Відкрити").first().click();
    await expect(squat).toBeVisible();
    await expect(rows).toHaveCount(1);
    if (viaDetails) {
      await btn("Додати вправу").click();
      await page.getByPlaceholder("Пошук вправи").fill("жим штанги лежачи");
      await btn(/^Груди/)
        .first()
        .click();
      await details.click();
      await btn(/Додати в активне тренування/).click();
      await btn(/^Готово/).click();
      await expect(bench).toBeVisible();
      await expect(squat).toBeVisible();
      await expect(rows).toHaveCount(2);
    }
    expect(errors).toEqual([]);
  });
