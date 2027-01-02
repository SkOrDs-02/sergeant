// Status: Active
import { expect, test } from "@playwright/test";
import { seedFTUX } from "../utils/seedFTUX";
import {
  sqliteRefreshCount,
  waitForInitialSqliteRefresh,
} from "./smokeHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

test("@critical Фізрук зберігає решту кола після перегрупування шаблону", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const title = "Перегрупування вправ";
  const bench = "Жим штанги лежачи";
  const squat = "Присідання зі штангою";
  const deadlift = "Станова тяга";
  const plank = "Планка";
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const template = page.getByRole("button", { name: new RegExp(`^${title}`) });
  const editorRow = (name: string) =>
    page
      .getByRole("listitem")
      .filter({
        has: button("Прибрати з шаблону"),
      })
      .filter({ has: page.getByText(name, { exact: true }) });

  await seedFTUX(page, "post-ftux");
  await page.goto("/fizruk/workouts");
  await waitForInitialSqliteRefresh(page, "fizruk");
  await button("Почати тренування").click();
  await page.getByText("За шаблоном", { exact: true }).click();
  await button("Новий шаблон").click();
  await page.getByRole("textbox", { name: "Назва шаблону" }).fill(title);
  const search = page.getByRole("textbox", {
    name: "Пошук вправи для шаблону",
  });
  for (const exercise of [bench, squat, deadlift, plank]) {
    await search.fill(exercise);
    await button(exercise).first().click();
  }

  await button("Суперсет").click();
  for (const exercise of [bench, squat, deadlift]) {
    await page.getByRole("checkbox", { name: exercise, exact: true }).click();
  }
  await button("Коло (3/3)").click();
  await button("Зберегти").click();
  await template.click();
  await button("Змінити").click();

  await button("Суперсет").click();
  for (const exercise of [bench, plank]) {
    await page.getByRole("checkbox", { name: exercise, exact: true }).click();
  }
  await button("Суперсет (2/3)").click();
  const refreshBeforeSave = await sqliteRefreshCount(page, "fizruk");
  await button("Зберегти").click();
  await expect
    .poll(() => sqliteRefreshCount(page, "fizruk"))
    .toBeGreaterThan(refreshBeforeSave);
  await page.reload();
  await waitForInitialSqliteRefresh(page, "fizruk");
  await template.click();
  await button("Змінити").click();

  await expect(
    editorRow(squat).getByText("Коло", { exact: true }),
  ).toBeVisible();
  await expect(
    editorRow(deadlift).getByText("Коло", { exact: true }),
  ).toBeVisible();
  await expect(editorRow(bench).getByText("СС", { exact: true })).toBeVisible();
  await expect(editorRow(plank).getByText("СС", { exact: true })).toBeVisible();
});
