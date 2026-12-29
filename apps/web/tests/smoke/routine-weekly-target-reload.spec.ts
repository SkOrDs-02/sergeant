// Status: Active

import { expect, test } from "@playwright/test";

import {
  KYIV,
  addHabit,
  habitRow,
  kyivMorning,
  markDone,
  openDay,
  openDetails,
  prepareRoutinePage,
  reloadRoutine,
} from "./routineHelpers";

test.use({
  locale: "uk-UA",
  timezoneId: KYIV,
  storageState: { cookies: [], origins: [] },
});

test("@extended знижена тижнева ціль діє з понеділка й зберігається після перезавантаження", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { errors } = await prepareRoutinePage(page, kyivMorning(2));
  await page.goto("/routine", { waitUntil: "domcontentloaded" });

  const daily = "Прогулянка";
  const weekly = "Тренування";
  await addHabit(page, daily, { recurrence: "Щодня" });
  await addHabit(page, weekly, {
    recurrence: "Разів на тиждень",
    before: async (dialog) => {
      await dialog
        .getByRole("radio", { name: "3 рази на тиждень", exact: true })
        .click();
    },
  });

  await openDay(page, kyivMorning(9), daily);
  await markDone(page, weekly);
  await openDay(page, kyivMorning(10), daily);
  await markDone(page, weekly);
  await openDay(page, kyivMorning(11), daily);

  const details = await openDetails(page, weekly);
  await details
    .getByRole("button", { name: "Редагувати", exact: true })
    .click();
  const edit = page.getByRole("dialog", { name: "Редагувати звичку" });
  await edit
    .getByRole("radio", { name: "2 рази на тиждень", exact: true })
    .click();
  await expect(
    edit.getByText(
      /Нова ціль діятиме з понеділка.*Цей тиждень дораховую за старою/,
    ),
  ).toBeVisible();
  await edit.getByRole("button", { name: "Зберегти зміни" }).click();
  await expect(edit).toBeHidden();

  await reloadRoutine(page, daily);
  await expect(habitRow(page, weekly)).toBeVisible();
  await markDone(page, weekly);
  await openDay(page, kyivMorning(12), daily);
  await expect(habitRow(page, weekly)).toBeHidden();

  await openDay(page, kyivMorning(16), daily);
  await markDone(page, weekly);
  await openDay(page, kyivMorning(17), daily);
  await markDone(page, weekly);
  await openDay(page, kyivMorning(18), daily);
  await expect(habitRow(page, weekly)).toBeHidden();
  expect(errors, "Uncaught page errors").toEqual([]);
});
