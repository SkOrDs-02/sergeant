// Status: Active
import { expect, test } from "@playwright/test";
import { seedFTUX } from "../utils/seedFTUX";
import {
  startWorkoutWithFirstExercise,
  waitForInitialSqliteRefresh,
} from "./smokeHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
  viewport: { width: 390, height: 844 },
  hasTouch: true,
});

test("Фізрук · велика кнопка повернення не перекриває повідомлення", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux");
  await page.goto("/fizruk/workouts");
  await waitForInitialSqliteRefresh(page, "fizruk");
  await startWorkoutWithFirstExercise(page);
  const url = page.url();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "32px";
  });
  const finish = page.getByRole("button", { name: "Завершити", exact: true });
  await finish.click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Все одно завершити" })
    .click();
  const tray = page.getByTestId("toast-tray");
  const undo = tray.getByRole("button", { name: "Повернутись у сесію" });
  await expect(undo).toBeInViewport({ ratio: 0.99 });
  const message = tray.getByText("Тренування збережено.", { exact: true });
  await expect(message).toBeVisible();
  // Межі тексту важливі навіть коли flex стиснув контейнер до нуля.
  const overlaps = await message.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const buttons = Array.from(
      node.parentElement!.querySelectorAll("button"),
      (b) => b.getBoundingClientRect(),
    );
    return Array.from(range.getClientRects()).some((r) =>
      buttons.some(
        (b) =>
          r.left < b.right &&
          r.right > b.left &&
          r.top < b.bottom &&
          r.bottom > b.top,
      ),
    );
  });
  expect(overlaps).toBe(false);
  await undo.tap();
  await expect(finish).toBeVisible();
  await expect(page).toHaveURL(url);
});
