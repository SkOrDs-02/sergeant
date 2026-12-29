// Status: Active

import { expect, test, type Page } from "@playwright/test";

import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { waitForServiceWorkerActivated } from "../utils/serviceWorker";

test.use({ storageState: { cookies: [], origins: [] } });

async function openControlledHub(page: Page) {
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux");
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("navigation", { name: "Розділи хабу" }),
  ).toBeVisible({ timeout: 20_000 });
  expect(await waitForServiceWorkerActivated(page)).toBe("controlling");
}

test("@extended сервіс-воркер відкриває новий маршрут без мережі", async ({
  page,
  context,
}) => {
  test.setTimeout(75_000);
  await openControlledHub(page);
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

test("@extended сервіс-воркер бере оболонку з прекешу за доступної мережі", async ({
  page,
}) => {
  test.setTimeout(75_000);
  await openControlledHub(page);

  const marker = "<!-- e2e-precached-shell -->";
  const marked = await page.evaluate(async (sentinel) => {
    for (const name of await caches.keys()) {
      if (!name.startsWith("workbox-precache")) continue;
      const cache = await caches.open(name);
      const request = (await cache.keys()).find(
        ({ url }) => new URL(url).pathname === "/index.html",
      );
      if (!request) continue;
      const html = await cache.match(request);
      if (!html) continue;

      const headers = new Headers(html.headers);
      headers.delete("content-encoding");
      headers.delete("content-length");
      await cache.put(
        request,
        new Response(sentinel + (await html.text()), { headers }),
      );
      return true;
    }
    return false;
  }, marker);
  expect(marked).toBe(true);

  const fromOrigin = await page.request.get("/fizruk/workouts");
  expect(fromOrigin.ok()).toBe(true);
  expect(
    (await fromOrigin.text()).includes(marker),
    "HTML сервера не містить мітки кешу",
  ).toBe(false);

  const response = await page.goto("/fizruk/workouts", {
    waitUntil: "domcontentloaded",
  });
  expect(response?.fromServiceWorker()).toBe(true);
  expect(
    (await response?.text())?.includes(marker),
    "воркер повернув кешовану оболонку",
  ).toBe(true);
  await expect(
    page.getByRole("heading", { name: "Тренування", exact: true }),
  ).toBeVisible({ timeout: 20_000 });
});
