// Status: Active. Два акаунти лише на одноразовому локальному стенді.
// На стенді потрібні Chromium і Firefox, API та веб на одному origin.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { startWorkoutWithFirstExercise } from "../smoke/smokeHelpers";
import { seedFTUX } from "../utils/seedFTUX";

async function verifySet(page: Page) {
  await expect(
    page.getByRole("textbox", { name: "Вага в кілограмах" }).first(),
  ).toHaveValue(/^51[.,]5$/, { timeout: 25000 });
  await expect(
    page.getByRole("spinbutton", { name: "Кількість повторень" }).first(),
  ).toHaveValue("8");
  await expect(
    page.getByRole("button", { name: /Підхід 1:/, pressed: true }),
  ).toHaveCount(1);
}

test.use({ trace: "off" });

for (const source of ["chromium", "firefox"] as const) {
  const target = source === "chromium" ? "firefox" : "chromium";
  test(`Фізрук ${source} → ${target} після закриття вкладки офлайн`, async ({
    playwright,
    baseURL,
  }) => {
    const origin = new URL(baseURL!).origin;
    expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const credentials = {
      email: `qa-${randomUUID()}@example.com`,
      password: randomUUID(),
    };
    async function login(page: Page, action: "sign-up" | "sign-in") {
      await page
        .context()
        .route("**/*", (route) =>
          new URL(route.request().url()).origin === origin
            ? route.continue()
            : route.abort(),
        );
      const response = await page.request.post(
        origin + "/api/auth/" + action + "/email",
        {
          data: { ...credentials, name: "QA" },
          headers: { Origin: origin },
          maxRedirects: 0,
        },
      );
      expect(response.status()).toBe(200);
      await seedFTUX(page, "post-ftux");
    }

    const first = await playwright[source].launch();
    try {
      const context = await first.newContext({ serviceWorkers: "block" });
      const page = await context.newPage();
      await login(page, "sign-up");
      await page.goto(origin + "/fizruk/workouts");
      await startWorkoutWithFirstExercise(page);
      await page
        .getByRole("button", { name: /Відкрити вправу:/ })
        .first()
        .click();
      const weight = page
        .getByRole("textbox", { name: "Вага в кілограмах" })
        .first();
      await expect(weight).toBeVisible();
      const url = page.url();
      await context.setOffline(true);
      await expect
        .poll(() => page.evaluate(() => navigator.onLine))
        .toBe(false);
      await weight.fill("51,5");
      await page
        .getByRole("spinbutton", { name: "Кількість повторень" })
        .first()
        .fill("8");
      await page.getByRole("button", { name: /Підхід 1: зроблено/ }).click();
      await page.close();

      await context.setOffline(false);
      const tab = await context.newPage();
      await Promise.all([
        tab.waitForResponse(
          (r) =>
            new URL(r.url()).pathname.endsWith("/sync/push") &&
            r.ok() &&
            r.request().postData()?.includes("51.5") === true,
          { timeout: 30000 },
        ),
        tab.goto(url),
        verifySet(tab),
      ]);
      const second = await playwright[target].launch();
      try {
        const remote = await second.newPage({ serviceWorkers: "block" });
        await login(remote, "sign-in");
        await remote.goto(url);
        await verifySet(remote);
      } finally {
        await second.close();
      }
    } finally {
      await first.close();
    }
  });
}
