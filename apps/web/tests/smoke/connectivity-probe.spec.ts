// Status: Active

import { expect, test } from "@playwright/test";

import { getWorld } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

test("@extended запізніла перевірка не повертає плашку офлайн після відновлення мережі", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await installWorld(page, getWorld("empty"));
  await seedFTUX(page, "post-ftux");

  let successfulProbes = 0;
  await page.route(
    (url) => url.pathname === "/livez",
    async (route) => {
      successfulProbes += 1;
      // Навіть 503 підтверджує, що мережа доступна.
      await route.fulfill({ status: 503, body: "maintenance" });
    },
  );

  await page.addInitScript(() => {
    const startedOnline = navigator.onLine;
    let stuckOffline = false;
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => startedOnline && !stuckOffline,
    });
    let recovered = false;
    const earlierRequests: Array<(error: Error) => void> = [];
    const fetchFromBrowser = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const address = input instanceof Request ? input.url : String(input);
      if (
        !stuckOffline ||
        recovered ||
        new URL(address, location.href).pathname !== "/livez"
      ) {
        return fetchFromBrowser(input, init);
      }
      // Затримуємо лише стару групу liveness-запитів. Нові йдуть через
      // браузерний fetch і отримують звичайну HTTP-відповідь.
      return new Promise<Response>((_resolve, reject) => {
        earlierRequests.push(reject);
        document.documentElement.setAttribute("data-e2e-pending-livez", "true");
      });
    };

    window.addEventListener("e2e-livez-disconnected", () => {
      stuckOffline = true;
      window.dispatchEvent(new Event("offline"));
    });
    window.addEventListener("e2e-livez-recovered", () => {
      recovered = true;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    window.addEventListener("e2e-fail-earlier-livez", () => {
      earlierRequests.splice(0).forEach((reject) => {
        reject(new TypeError("Earlier network request failed"));
      });
    });
  });

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("navigation", { name: "Розділи хабу" }),
  ).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() =>
    window.dispatchEvent(new Event("e2e-livez-disconnected")),
  );
  const offline = page.getByTestId("offline-banner");
  await expect(offline).toHaveAttribute("data-state", "offline");
  await expect(page.locator("html")).toHaveAttribute(
    "data-e2e-pending-livez",
    "true",
  );

  await page.evaluate(() =>
    window.dispatchEvent(new Event("e2e-livez-recovered")),
  );
  await expect.poll(() => successfulProbes).toBeGreaterThan(0);
  await expect(offline).toHaveCount(0);

  await page.evaluate(async () => {
    window.dispatchEvent(new Event("e2e-fail-earlier-livez"));
    // Даємо React відобразити стан після відхилення старих промісів.
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
  });

  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  await expect(offline).toHaveCount(0);
});
