// Status: Active. Синтетичні акаунти лише на одноразовій локальній БД.
import { test, expect } from "@playwright/test";
import { seedFTUX } from "../utils/seedFTUX";
import { signUpLocal } from "./signUpLocal";
test.use({
  serviceWorkers: "block",
  trace: "off",
  storageState: { cookies: [], origins: [] },
  timezoneId: "Europe/Kyiv",
});

for (const width of [390, 1280]) {
  test("Повернення у поточний період " + width, async ({ page, baseURL }) => {
    test.setTimeout(180000);
    await page.setViewportSize({ width, height: 844 });
    await signUpLocal(page, baseURL);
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
        await page.goto(route, { waitUntil: "domcontentloaded" });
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
