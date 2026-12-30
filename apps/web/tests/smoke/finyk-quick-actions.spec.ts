// Status: Active
import { expect, test } from "@playwright/test";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForSqliteRefreshAfter } from "../utils/sqliteRefresh";
import {
  startWorkoutWithFirstExercise,
  waitForInitialSqliteRefresh,
} from "./smokeHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
  viewport: { width: 375, height: 812 },
});

test("@extended Фінік повертає фокус на Запис до закриття клавіатури", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux");
  await page.goto("/finyk/transactions", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");
  const record = page.getByRole("button", { name: "Запис", exact: true });
  await record.focus();
  await record.press("Enter");
  await page.getByPlaceholder("0", { exact: true }).last().focus();
  // Звужуємо видиму ділянку на час введення, як з екранною клавіатурою.
  await page.evaluate(() => {
    const vv = window.visualViewport;
    if (!vv) throw new Error("VisualViewport required");
    Object.defineProperty(vv, "height", {
      configurable: true,
      get: () => window.innerHeight - 260,
    });
    vv.dispatchEvent(new Event("resize"));
  });
  await expect(page.locator("[data-finyk-receipt]")).toHaveAttribute(
    "tabindex",
    "-1",
  );
  await page.keyboard.press("Escape");
  await expect(record).toBeFocused();
  await expect(record).toBeVisible();
});

test("@extended Фінік залишає «Запис» і «Чек» доступними під час тренування", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux");
  await page.goto("/fizruk/workouts", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "fizruk");
  await waitForSqliteRefreshAfter(page, "fizruk", () =>
    startWorkoutWithFirstExercise(page),
  );

  await page.goto("/finyk/transactions", { waitUntil: "domcontentloaded" });
  const resume = page.getByRole("button", {
    name: "Повернутись до активного тренування",
  });
  await expect(resume).toBeVisible();
  // Видимість не гарантує, що натискання дістанеться саме кнопці.
  await page
    .getByRole("button", { name: "Чек", exact: true })
    .click({ trial: true });
  await page.getByRole("button", { name: "Запис", exact: true }).click();
  await expect(
    page.getByText("Надходження", { exact: true }).last(),
  ).toBeVisible();
  await expect(
    page.getByPlaceholder("0", { exact: true }).last(),
  ).toBeVisible();
});
