// Status: Active

import { expect, test } from "@playwright/test";

import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForServiceWorkerActivated } from "../utils/serviceWorker";

test.use({ storageState: { cookies: [], origins: [] } });

test("@extended сервіс-воркер відкриває новий маршрут без мережі", async ({
  page,
  context,
}) => {
  test.setTimeout(75_000);
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux");
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("navigation", { name: "Розділи хабу" }),
  ).toBeVisible({ timeout: 20_000 });
  expect(await waitForServiceWorkerActivated(page)).toBe("controlling");

  await context.setOffline(true);
  try {
    const response = await page.goto("/fizruk/workouts", {
      waitUntil: "domcontentloaded",
    });
    expect(response?.ok()).toBe(true);
    expect(response?.fromServiceWorker()).toBe(true);
    await expect(page).toHaveURL(/\/fizruk\/workouts$/);
    await expect(
      page.getByRole("heading", { name: "Тренування", exact: true }),
    ).toBeVisible({ timeout: 20_000 });
  } finally {
    await context.setOffline(false);
  }
});
