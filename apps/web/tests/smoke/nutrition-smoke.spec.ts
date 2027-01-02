import { expect } from "@playwright/test";
import type { SyncV2PushRequest } from "@sergeant/shared";
import path from "node:path";

import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForSqliteRefreshAfter } from "../utils/sqliteRefresh";
import { collectPageErrors, waitForInitialSqliteRefresh } from "./smokeHelpers";
import { test } from "./storageContext";

/**
 * Module smoke — ХАРЧУВАННЯ (nutrition).
 *
 * S10-X1: cold-load mount + today dashboard → add-meal CTA → sheet open.
 */

test("@critical nutrition: cold-load mounts module shell", async ({ page }) => {
  await seedFTUX(page, "post-ftux");
  const errors = await collectPageErrors(page);

  await page.goto("/?module=nutrition", { waitUntil: "domcontentloaded" });

  await expect(
    page.getByTestId("module-header-title").filter({ hasText: "ЇЖА" }),
  ).toBeVisible({
    timeout: 10_000,
  });
  await expect(
    page.getByRole("navigation", { name: "Розділи хабу" }),
  ).toHaveCount(0);

  expect(errors, "Uncaught page errors on nutrition cold load").toEqual([]);
});

test("@critical nutrition: today dashboard → add-meal CTA opens sheet", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux");
  const errors = await collectPageErrors(page);

  await page.goto("/nutrition", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "nutrition");

  await expect(page.getByRole("heading", { name: "Огляд" })).toBeVisible({
    timeout: 10_000,
  });

  // Головна дія модуля: «+ Додати» в куті, далі джерело в аркуші.
  await page
    .getByTestId("corner-action")
    .getByRole("button", { name: "Додати" })
    .click();
  await page
    .getByTestId("add-sources")
    .getByRole("button", { name: /^Пошук/ })
    .click();
  // Аркуш прийому відкривається на кроці «Джерело страви» (або одразу на
  // формі «Додати прийом їжі»). Фільтр по тексту, бо аркуш «Додати» ще
  // може бути в DOM на анімації закриття.
  const addMealDialog = page
    .getByRole("dialog")
    .filter({ hasText: /Джерело страви|Додати прийом їжі/ });
  await expect(addMealDialog).toBeVisible({ timeout: 10_000 });

  expect(errors, "Uncaught page errors on nutrition CTA happy path").toEqual(
    [],
  );
});

test("@critical nutrition: photo preview stays inside a 390px viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedFTUX(page, "post-ftux");
  await page.goto("/nutrition", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "nutrition");

  // PR4b: кнопка в куті → джерело «Фото» відкриває крок аналізу
  // без проміжної вкладки. Аркуш «Додати» ще може закриватися,
  // тому вибираємо діалог аналізу за його власним заголовком.
  await page
    .getByTestId("corner-action")
    .getByRole("button", { name: "Додати" })
    .click();
  await page
    .getByTestId("add-sources")
    .getByRole("button", { name: /^Фото/ })
    .click();
  const photoSheet = page.getByRole("dialog", { name: "Додати прийом їжі" });
  await expect(photoSheet).toBeVisible({ timeout: 10_000 });
  await expect(photoSheet).toContainText("ШІ визначить КБЖВ");

  await photoSheet
    .locator('input[type="file"]')
    .setInputFiles(
      path.resolve(process.cwd(), "tests/fixtures/nutrition-photo.svg"),
    );
  await expect(photoSheet.getByAltText("Обране фото")).toBeVisible();

  for (const region of [photoSheet]) {
    const box = await region.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  }
});

test.describe("nutrition signed out", () => {
  test.use({
    serviceWorkers: "block",
    storageState: { cookies: [], origins: [] },
  });

  test("explains why photo upload requires an account at 390px", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedFTUX(page, "post-ftux");
    await page.goto("/nutrition", { waitUntil: "domcontentloaded" });
    await waitForInitialSqliteRefresh(page, "nutrition");
    await page
      .getByTestId("corner-action")
      .getByRole("button", { name: "Додати" })
      .click();
    await page
      .getByTestId("add-sources")
      .getByRole("button", { name: /^Фото/ })
      .click();

    const sheet = page.getByRole("dialog", { name: "Додати прийом їжі" });
    await expect(sheet.getByText("Потрібен обліковий запис")).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Увійти" })).toBeVisible();
    await expect(sheet.locator('input[type="file"]')).toHaveCount(0);
    const box = await sheet.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  });

  test("clears the daily goal warning at the boundary and keeps the goal after reload", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await installWorld(page, getWorld("empty"));
    await seedFTUX(page, "post-ftux");
    await page.goto("/nutrition/menu/plan", { waitUntil: "domcontentloaded" });
    await waitForInitialSqliteRefresh(page, "nutrition");

    const goal = page.getByRole("button", { name: /^Ціль(?:\s|$)/ });
    const calories = page.getByRole("spinbutton", { name: "Ккал/день" });
    const warning = page.getByTestId("goal-range-warning");
    await goal.click();
    await expect(calories).toBeEnabled({ timeout: 15_000 });
    await calories.fill("799");
    await calories.press("Enter");
    await expect(warning).toBeVisible();

    await waitForSqliteRefreshAfter(page, "nutrition", async () => {
      await calories.fill("800");
      await calories.press("Enter");
    });
    await expect(goal).toContainText("800 ккал");
    await expect(warning).toHaveCount(0);

    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForInitialSqliteRefresh(page, "nutrition");
    await expect(goal).toContainText("800 ккал");
    await goal.click();
    await expect(calories).toHaveValue("800");
    await expect(warning).toHaveCount(0);
  });

  test("stores pantry mode and kitchen equipment on the first guest visit", async ({
    page,
  }) => {
    test.setTimeout(75_000);
    await installWorld(page, getWorld("empty"));
    await seedFTUX(page, "post-ftux");
    await page.goto("/nutrition/menu/plan", { waitUntil: "domcontentloaded" });

    const pantryMode = page.getByRole("combobox", { name: "Комора" });
    const equipment = page.getByRole("button", { name: /^Кухонна техніка/ });
    const microwave = page.getByRole("button", { name: "Мікрохвильовка" });
    await equipment.click();
    await expect(pantryMode).toBeEnabled({ timeout: 15_000 });
    await expect(microwave).toBeEnabled();
    await waitForSqliteRefreshAfter(page, "nutrition", async () => {
      await pantryMode.selectOption({ label: "Тільки з наявного" });
      await microwave.click();
    });
    await expect(pantryMode).toHaveValue("only");
    await expect(microwave).toHaveAttribute("aria-pressed", "true");

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(pantryMode).toHaveValue("only", { timeout: 15_000 });
    await equipment.click();
    await expect(microwave).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("tab", { name: "Рецепти" }).click();
    await expect(pantryMode).toHaveValue("only");
    await expect(
      page
        .getByRole("radiogroup", { name: "Сьогодні готую в" })
        .getByRole("radio", { name: "Мікрохвильовка" }),
    ).toBeVisible();
  });

  test("keeps the water goal and training-day protein from guest settings after reload", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await installWorld(page, getWorld("empty"));
    await seedFTUX(page, "post-ftux");
    await page.goto("/?tab=settings&group=modules#settings-nutrition", {
      waitUntil: "domcontentloaded",
    });

    const water = page.getByRole("spinbutton", { name: /Вода на день/ });
    const trainingProtein = page.getByRole("switch", {
      name: "Більше білка в день тренування",
    });
    await expect(water).toBeEnabled({ timeout: 20_000 });
    await expect(trainingProtein).toHaveAttribute("aria-checked", "false");
    await waitForSqliteRefreshAfter(page, "nutrition", async () => {
      await water.fill("2600");
      await water.press("Tab");
      await trainingProtein.press("Space");
    });
    await expect(water).toHaveValue("2600");
    await expect(trainingProtein).toHaveAttribute("aria-checked", "true");

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(water).toHaveValue("2600", { timeout: 20_000 });
    await expect(trainingProtein).toHaveAttribute("aria-checked", "true");
  });
});

test("nutrition: restores a saved portion on the next product search", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(60_000);
  await seedFTUX(page, "post-ftux");
  await page.goto("/nutrition", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "nutrition");

  async function pickBanana() {
    await page
      .getByTestId("corner-action")
      .getByRole("button", { name: "Додати" })
      .click();
    await page
      .getByTestId("add-sources")
      .getByRole("button", { name: /^Пошук продукту/ })
      .click();
    await page.getByRole("textbox", { name: "Пошук продукту" }).fill("банан");
    await page
      .getByRole("button", { name: /^Банан\s/ })
      .filter({
        has: page.getByText("Банан", { exact: true }),
      })
      .click();
    return page.getByRole("dialog", { name: "Додати прийом їжі" });
  }

  const firstPortion = await pickBanana();
  await firstPortion.getByRole("radio", { name: "г", exact: true }).click();
  const firstGrams = firstPortion.getByRole(
    isMobile ? "spinbutton" : "textbox",
    {
      name: "Грами",
      exact: true,
    },
  );
  if (isMobile) {
    const initialGrams = (await firstGrams.getAttribute("aria-valuenow")) ?? "";
    await firstGrams.press("ArrowUp");
    await expect(firstGrams).not.toHaveAttribute("aria-valuenow", initialGrams);
  } else {
    await firstGrams.fill("173");
  }
  const savedGrams = isMobile
    ? ((await firstGrams.getAttribute("aria-valuenow")) ?? "")
    : "173";
  expect(savedGrams).toMatch(/^\d+$/);
  await Promise.all([
    page.waitForResponse((response) => {
      const request = response.request();
      if (
        !response.ok() ||
        request.method() !== "POST" ||
        !new URL(response.url()).pathname.endsWith("/sync/push")
      ) {
        return false;
      }
      const payload = request.postDataJSON() as SyncV2PushRequest;
      return payload.ops.some(
        ({ table, row }) =>
          table === "nutrition_meals" && row.amount_g === Number(savedGrams),
      );
    }),
    firstPortion.getByRole("button", { name: "Додати прийом" }).click(),
  ]);
  await expect(firstPortion).toBeHidden();
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "nutrition");

  const nextPortion = await pickBanana();
  const grams = nextPortion.getByRole(isMobile ? "spinbutton" : "textbox", {
    name: "Грами",
    exact: true,
  });
  await expect(
    nextPortion.getByText(new RegExp(`^Як минулого разу: ${savedGrams} г,`)),
  ).toBeVisible();
  if (isMobile) {
    await expect(grams).toHaveAttribute("aria-valuenow", savedGrams);
    await grams.press("ArrowUp");
  } else {
    await expect(grams).toHaveValue(savedGrams);
    await grams.fill("182");
  }
  await expect(nextPortion.getByText(/^Як минулого разу:/)).toHaveCount(0);
});
