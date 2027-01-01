// Status: Active. Один синтетичний акаунт на сценарій і рушій. Лише на одноразовій локальній БД.
import { randomUUID } from "node:crypto";
import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { seedFTUX } from "../utils/seedFTUX";

test.use({
  serviceWorkers: "block",
  trace: "off",
  storageState: { cookies: [], origins: [] },
  timezoneId: "Europe/Kyiv",
});

async function prepare(ctx: BrowserContext, origin: string) {
  await ctx.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
}

for (const width of [390, 1280]) {
  test("Повернення у поточний період " + width, async ({ page, baseURL }) => {
    test.setTimeout(180000);
    await page.setViewportSize({ width, height: 844 });
    const origin = new URL(baseURL!).origin;
    expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const credentials = {
      email: "qa-" + randomUUID() + "@example.com",
      password: randomUUID(),
    };
    async function signUp(p: Page) {
      const send = () =>
        p.request.post(origin + "/api/auth/sign-up/email", {
          data: { ...credentials, name: "QA" },
          headers: { Origin: origin },
          maxRedirects: 0,
        });
      let result = await send();
      if (result.status() === 429) {
        const seconds = Number(result.headers()["retry-after"] ?? 60);
        if (Number.isFinite(seconds) && seconds >= 0 && seconds <= 60) {
          await new Promise((resolve) =>
            setTimeout(resolve, (seconds + 1) * 1000),
          );
          result = await send();
        }
      }
      expect(result.status()).toBe(200);
    }
    await prepare(page.context(), origin);
    await signUp(page);
    await page.clock.install({ time: new Date("2026-05-31T20:30:00Z") });
    await seedFTUX(page, "post-ftux");

    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    for (const route of [
      "/?tab=reports",
      "/insights",
      "/finyk/transactions",
      "/finyk/analytics",
    ]) {
      await test.step(route, async () => {
        await page.clock.setSystemTime(new Date("2026-05-31T20:30:00Z"));
        await page.goto(route);
        const finyk = route.includes("finyk");
        const next = button(finyk ? "Наступний місяць" : "Наступний");
        const prev = button(finyk ? "Попередній місяць" : "Попередній");
        await expect(next).toBeDisabled({ timeout: 20000 });
        await prev.click();
        await expect(next).toBeEnabled();
        await next.click();
        await expect(next).toBeDisabled();
        if (!finyk)
          await page.getByRole("tab", { name: "Місяць", exact: true }).click();
        const bar = next.locator("..");
        await expect(bar).toContainText(/травень 2026/i);
        await prev.click();
        await expect(bar).toContainText(/квітень 2026/i);
        await expect(next).toBeEnabled();
        await next.click();
        await expect(next).toBeDisabled();
        await page.clock.setSystemTime(new Date("2026-05-31T21:10:00Z"));
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));

        // Фінік утримує вибраний місяць, звіти рухаються разом із календарем.
        if (finyk) {
          await expect(next).toBeEnabled();
          await expect(bar).toContainText(/травень 2026/i);
          await next.click();
        }
        await expect(bar).toContainText(/червень 2026/i);
        await expect(next).toBeDisabled();
        await prev.click();
        await expect(bar).toContainText(/травень 2026/i);
        await next.click();
        await expect(bar).toContainText(/червень 2026/i);
        await expect(next).toBeDisabled();
        if (!finyk) {
          await page.getByRole("tab", { name: "Тиждень", exact: true }).click();
          await expect(next).toBeDisabled();
          await prev.click();
          await expect(next).toBeEnabled();
          await expect(bar).toContainText(/25–31 тра/i);
          await next.click();
          await expect(bar).toContainText(/1–7 чер/i);
          await expect(next).toBeDisabled();
        }
      });
    }
  });
}
