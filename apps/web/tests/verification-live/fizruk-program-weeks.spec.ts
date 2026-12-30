// Status: Active. Один синтетичний акаунт на рушій. Лише на одноразовій локальній БД.
import { randomUUID } from "node:crypto";
import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { seedFTUX } from "../utils/seedFTUX";

test.use({
  serviceWorkers: "block",
  trace: "off",
  storageState: { cookies: [], origins: [] },
  viewport: { width: 390, height: 844 },
});

async function prepare(ctx: BrowserContext, origin: string) {
  await ctx.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
}

test("Фізрук · шість тижнів Full Body", async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  const credentials = {
    email: "qa-" + randomUUID() + "@example.com",
    password: randomUUID(),
  };
  async function auth(p: Page, create: boolean) {
    const send = () =>
      p.request.post(
        origin + "/api/auth/" + (create ? "sign-up" : "sign-in") + "/email",
        {
          data: create ? { ...credentials, name: "QA" } : credentials,
          headers: { Origin: origin },
          maxRedirects: 0,
        },
      );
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
  await auth(page, true);
  await page.clock.install({ time: new Date("2026-12-30T12:00:00Z") });
  await seedFTUX(page, "post-ftux");

  const b = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: typeof name === "string" });

  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/sync/pull") && r.ok(), {
      timeout: 60000,
    }),
    page.goto("/fizruk/workouts"),
  ]);
  await b(/^Програми(?: Активна:|$)/).click();
  await b(/^Full Body/).click();
  await b("Активувати").click();
  test.setTimeout(900000);
  for (let n = 0; n < 18; n++) {
    const wk = 1 + Math.floor(n / 3);
    await expect(
      page.getByText(new RegExp("Тиждень " + wk + " з 6")),
    ).toBeVisible({ timeout: 20000 });
    if (n === 12) {
      // Після зміни дня імітуємо повернення у вкладку.
      await page.clock.setSystemTime(new Date("2027-01-01T12:00:00Z"));
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await b("Назад: Огляд").click();
      await b("Огляд").click();
      await b("Легший тиждень").click({ timeout: 15000 });
      await b("Тренування").click();
      await b(/^Програми(?: Активна:|$)/).click();

      await expect(
        page.getByText(/Тиждень 5 з 6 · легший тиждень/),
      ).toBeVisible({ timeout: 15000 });
    }

    await b("Розпочати сьогодні").click();
    await b(/^Відкрити вправу:/)
      .first()
      .click();
    const weight = page.getByRole("textbox", { name: "Вага в кілограмах" });
    const reps = page.getByRole("spinbutton", { name: "Кількість повторень" });
    const count = wk === 5 ? 2 : 3;
    await expect(weight).toHaveCount(count);
    for (let i = 0; i < count; i++) {
      await weight.nth(i).fill("50");
      await reps.nth(i).fill("8");
    }
    await b("Завершити").click();
    await b("Позначити зробленими").click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Завершити", exact: true })
      .click();
    await expect(page.getByRole("dialog", { name: "Самопочуття" })).toBeVisible(
      { timeout: 15000 },
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(4000);
    await b(/^Програми(?: Активна:|$)/).click();

    await expect(b("Почати спочатку")).toBeVisible({ timeout: 15000 });
  }
  await expect(
    page.getByText("Програму пройдено", { exact: true }),
  ).toBeVisible();
  await b("Назад: Огляд").click();
  await b("Огляд").click();
  await expect(page.locator("main")).toContainText(
    /6 тижнів\s*·\s*18 тренувань/,
    { timeout: 15000 },
  );
  await b("Пройти ще раз").click();
  await b("Тренування").click();
  await b(/^Програми(?: Активна:|$)/).click();

  await expect(page.getByText("Тиждень 1 з 6", { exact: true })).toBeVisible({
    timeout: 15000,
  });
  await expect(b("Почати спочатку")).toHaveCount(0);
});
