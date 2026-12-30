// Status: Active

import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { readZipText } from "../../src/shared/lib/files/zip";
import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import {
  KYIV,
  addHabit,
  gotoWithAbortRetry,
  habitRow,
  habitToggle,
  kyivMorning,
  markDone,
  prepareRoutinePage,
  waitForRoutineJournalDrained,
} from "./routineHelpers";

const privacyPath = "/?tab=settings#settings-privacy";
const storageState = { cookies: [], origins: [] };
test.use({ serviceWorkers: "block", storageState, timezoneId: KYIV });

function backupPicker(page: Page) {
  return page.locator('input[type="file"][accept*="application/json"]');
}

test("@storage a Routine archive restores a completed habit and a rejected replace leaves existing data", async ({
  browser,
  baseURL,
  page,
}) => {
  test.setTimeout(120_000);
  if (!baseURL) throw new Error("A local preview baseURL is required.");
  const sourceHabit = "Прогулянка з копії";
  const currentHabit = "Зарядка на цьому пристрої";
  const sourceContext = await browser.newContext({
    baseURL,
    timezoneId: KYIV,
    serviceWorkers: "block",
    storageState,
  });
  let archive: Buffer;
  try {
    const source = await sourceContext.newPage();
    await installWorld(source, getWorld("empty"));
    const { errors } = await prepareRoutinePage(source, kyivMorning(4));
    await gotoWithAbortRetry(source, "/routine");
    await addHabit(source, sourceHabit, {
      recurrence: "Щодня",
      fromEmptyDay: true,
    });
    await markDone(source, sourceHabit);
    await waitForRoutineJournalDrained(source);
    await gotoWithAbortRetry(source, privacyPath);
    const [download] = await Promise.all([
      source.waitForEvent("download"),
      source.getByRole("button", { name: "Зберегти все", exact: true }).click(),
    ]);
    archive = await readFile(await download.path());
    expect(errors, "Uncaught page errors while exporting Routine").toEqual([]);
  } finally {
    await sourceContext.close();
  }

  const raw = await readZipText(
    new Uint8Array(archive),
    (name) => name === "Відновлення.json",
  );
  if (raw === null) throw new Error("В архіві немає файлу відновлення");
  const { routine } = JSON.parse(raw) as {
    routine: {
      kind: string;
      data: {
        habits: Array<{ id: string; name: string }>;
        completions: Record<string, string[]>;
      };
    };
  };
  expect(routine.kind).toBe("hub-routine-backup");
  const exportedHabit = routine.data.habits.find(
    (habit) => habit.name === sourceHabit,
  );
  expect(exportedHabit).toBeDefined();
  expect(routine.data.completions[exportedHabit!.id]).toContain("2026-11-04");

  await installWorld(page, getWorld("empty"));
  const { errors } = await prepareRoutinePage(page, kyivMorning(4));
  await gotoWithAbortRetry(page, "/routine");
  await addHabit(page, currentHabit, {
    recurrence: "Щодня",
    fromEmptyDay: true,
  });
  await markDone(page, currentHabit);
  await waitForRoutineJournalDrained(page);
  await gotoWithAbortRetry(page, privacyPath);
  const restore = page.getByRole("button", {
    name: "Відновити з файлу",
    exact: true,
  });
  await expect(restore).toBeEnabled({ timeout: 20_000 });

  await backupPicker(page).setInputFiles({
    name: "routine-with-malformed-completions.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        kind: "hub-backup",
        schemaVersion: 1,
        routine: {
          ...routine,
          data: {
            ...routine.data,
            completions: { [exportedHabit!.id]: "2026-11-04" },
          },
        },
      }),
    ),
  });
  await page.getByRole("radio", { name: /Замінити даними з файлу/ }).click();
  await page
    .getByRole("alertdialog", { name: "Замінити дані з файлу?" })
    .getByRole("button", { name: "Замінити дані", exact: true })
    .click();
  await expect
    .soft(page.getByText(/Пошкоджений файл: розділ Рутини.*журнал відміток/))
    .toBeVisible();

  await gotoWithAbortRetry(page, "/routine");
  await expect(habitToggle(page, currentHabit)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(habitRow(page, sourceHabit)).toHaveCount(0);

  await gotoWithAbortRetry(page, privacyPath);
  await expect(restore).toBeEnabled({ timeout: 20_000 });
  await backupPicker(page).setInputFiles({
    name: "sergeant-routine.zip",
    mimeType: "application/zip",
    buffer: archive,
  });
  const merge = page.getByRole("alertdialog", { name: "Додати дані з файлу?" });
  await expect(merge.getByText("Рутина", { exact: false })).toBeVisible();
  await Promise.all([
    page.waitForEvent("framenavigated", {
      predicate: (frame) => frame === page.mainFrame(),
      timeout: 30_000,
    }),
    merge.getByRole("button", { name: "Додати відсутнє", exact: true }).click(),
  ]);

  await gotoWithAbortRetry(page, "/routine");
  await expect(habitRow(page, sourceHabit)).toHaveCount(1);
  await expect(habitToggle(page, sourceHabit)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(habitToggle(page, currentHabit)).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(errors, "Uncaught page errors while restoring Routine").toEqual([]);
});
