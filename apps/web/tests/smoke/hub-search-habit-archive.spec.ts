// Status: Active
import { expect, test, type Page } from "@playwright/test";

import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

const journalKey = "sergeant.dual_write_journal_v1";

async function searchFromHub(page: Page, term: string) {
  await page.getByRole("button", { name: "На хаб", exact: true }).click();
  await expect(
    page.getByRole("navigation", { name: "Розділи хабу" }),
  ).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Пошук", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Глобальний пошук" });
  await dialog.getByPlaceholder("Пошук по всіх модулях").fill(term);
  return dialog.getByRole("option", { name: new RegExp(`^${term}`) });
}

test("@storage пошук Хаба показує, що звичку архівовано", async ({ page }) => {
  test.setTimeout(60_000);
  const habitName = "Провітрити майстерню";
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux");
  await page.goto("/routine", { waitUntil: "domcontentloaded" });
  const documentStart = await page.evaluate(() => performance.timeOrigin);

  await page.getByRole("button", { name: "Нова звичка", exact: true }).click();
  const create = page.getByRole("dialog", { name: "Нова звичка" });
  await create.getByLabel("Назва звички", { exact: true }).fill(habitName);
  await create
    .getByRole("button", { name: "Додати звичку", exact: true })
    .click();
  await expect(create).toBeHidden();

  const firstResult = await searchFromHub(page, habitName);
  await expect(firstResult).toContainText("Щодня");
  await firstResult.click();
  await page
    .getByRole("button", { name: `Деталі: ${habitName}`, exact: true })
    .click();
  const details = page.getByRole("dialog", { name: habitName, exact: true });

  // Рутина синхронно оновлює кеш, а SQLite підтверджує запис через журнал.
  // Спостерігаємо id операції до ACK, навіть якщо запис завершиться швидко.
  await page.evaluate(
    ({ habitName, journalKey }) => {
      const eventName = "hub-routine-storage";
      const observeArchive = () => {
        const entries: Array<{
          id: string;
          module: string;
          payload?: {
            ops?: Array<{
              kind: string;
              habit?: { name: string; archived: boolean };
            }>;
          };
        }> = JSON.parse(localStorage.getItem(journalKey) ?? "[]");
        const archive = entries.find(
          (entry) =>
            entry.module === "routine" &&
            entry.payload?.ops?.some(
              (op) =>
                op.kind === "habit-upsert" &&
                op.habit?.name === habitName &&
                op.habit.archived,
            ),
        );
        if (!archive) return;
        Reflect.set(window, "__observedHabitArchiveWrite", archive.id);
        window.removeEventListener(eventName, observeArchive);
      };
      window.addEventListener(eventName, observeArchive);
    },
    { habitName, journalKey },
  );

  await details.getByRole("button", { name: "В архів", exact: true }).click();
  await expect(details).toBeHidden();
  await expect(
    page.getByText(`«${habitName}» в архіві`, { exact: true }),
  ).toBeVisible();
  await page.waitForFunction(
    (key) => {
      const archiveId = Reflect.get(window, "__observedHabitArchiveWrite");
      if (typeof archiveId !== "string") return false;
      const entries: Array<{ id: string; appliedInMemory?: boolean }> =
        JSON.parse(localStorage.getItem(key) ?? "[]");
      const pending = entries.find((entry) => entry.id === archiveId);
      return !pending || pending.appliedInMemory === true;
    },
    journalKey,
    { timeout: 15_000 },
  );

  const archivedResult = await searchFromHub(page, habitName);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);
  await expect(archivedResult).toContainText("Архівовано");
});
