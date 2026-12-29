// Status: Active
import { expect, test } from "@playwright/test";

import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForInitialSqliteRefresh } from "./smokeHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

test("@storage @extended журнал Їжі перевіряє межі дат копіювання й перенесення", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const mealName = "Вівсянка з яблуком";
  const dateError = "Дата поза допустимим діапазоном.";
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux");
  await page.goto("/nutrition/log", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "nutrition");

  await page.getByRole("button", { name: "Додати: Сніданок" }).click();
  const add = page.getByRole("dialog", { name: "Додати прийом їжі" });
  await add.getByRole("button", { name: "Ввести вручну" }).click();
  await add.getByRole("button", { name: /^За всю порцію/ }).click();
  await add.getByLabel("Назва страви", { exact: true }).fill(mealName);
  await add.getByLabel("Ккал", { exact: true }).fill("250");
  await add.getByRole("button", { name: "Додати прийом", exact: true }).click();
  await expect(add).toBeHidden();

  const meal = page.getByRole("button", { name: new RegExp(`^${mealName}`) });
  await meal.click();
  const edit = page.getByRole("dialog", { name: "Редагувати прийом їжі" });
  const editDate = edit.getByLabel("Дата запису", { exact: true });
  const sourceDate = await editDate.inputValue();
  await editDate.fill("1969-12-31");
  await expect(edit.getByText(dateError, { exact: true })).toBeVisible();
  await expect(
    edit.getByRole("button", { name: "Зберегти зміни" }),
  ).toBeDisabled();
  await edit.getByRole("button", { name: "Скасувати", exact: true }).click();
  await expect(meal).toBeVisible();

  const source = page.getByRole("region", { name: `Записи за ${sourceDate}` });
  const sourceBreakfast = source.getByRole("button", { name: /^Сніданок/ });
  await expect(sourceBreakfast).toHaveAccessibleName(/^Сніданок \d{2}:\d{2}$/);
  const sourceBreakfastName = (await sourceBreakfast.innerText())
    .replace(/\s+/g, " ")
    .trim();
  const copyTime = sourceBreakfastName.includes("19:35") ? "20:45" : "19:35";
  await sourceBreakfast.click();
  const breakfast = page.getByRole("dialog", { name: "Сніданок" });
  await breakfast.getByRole("button", { name: "Скопіювати прийом" }).click();
  const copy = page.getByRole("dialog", { name: "Скопіювати прийом" });
  const copyDate = copy.getByLabel("Дата копії", { exact: true });
  const submit = copy.getByRole("button", { name: "Скопіювати", exact: true });
  await copyDate.fill("2100-01-02");
  await expect(copy.getByText(dateError, { exact: true })).toBeVisible();
  await expect(submit).toBeDisabled();

  await copy.getByRole("button", { name: "Завтра", exact: true }).click();
  await expect(copyDate).not.toHaveValue(sourceDate);
  const tomorrow = await copyDate.inputValue();
  const dinnerOption = copy.getByRole("radio", { name: "Вечеря", exact: true });
  await dinnerOption.click();
  await expect(dinnerOption).toBeChecked();
  const copyTimeField = copy.getByLabel(/^Час копії/);
  await copyTimeField.fill(copyTime);
  await expect(copyTimeField).toHaveValue(copyTime);
  await expect(submit).toBeEnabled();
  await submit.click();

  await expect(copy).toBeHidden();
  const destination = page.getByRole("region", {
    name: `Записи за ${tomorrow}`,
  });
  await expect(destination.getByText(mealName, { exact: true })).toBeVisible();
  const destinationDinner = destination.getByRole("button", {
    name: `Вечеря ${copyTime}`,
    exact: true,
  });
  await expect(destinationDinner).toBeVisible();

  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "nutrition");
  await expect(source.getByText(mealName, { exact: true })).toHaveCount(1);
  await expect(sourceBreakfast).toHaveAccessibleName(sourceBreakfastName);

  await page
    .getByRole("button", { name: "Наступний день", exact: true })
    .click();
  await expect(destination.getByText(mealName, { exact: true })).toHaveCount(1);
  await destinationDinner.click();
  const dinner = page.getByRole("dialog", { name: "Вечеря", exact: true });
  await expect(dinner.getByText(mealName, { exact: true })).toBeVisible();
});
