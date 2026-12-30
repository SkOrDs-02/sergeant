// Status: Active. Один синтетичний акаунт на сценарій і рушій. Лише на одноразовій локальній БД.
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

for (const mode of [
  "половина залишку",
  "повернення в комору",
  "повернення покупок з хаба",
] as const) {
  test("Комора · " + mode, async ({ page, baseURL, browser }) => {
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

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/sync/pull") && r.ok(), {
        timeout: 60000,
      }),
      page.goto("/nutrition/pantry"),
    ]);
    const add = page.getByRole("button", { name: "Додати", exact: true });
    const name = page.getByLabel("Назва продукту", { exact: true });
    await expect(add).toBeDisabled();
    await name.fill("   ");
    await expect(add).toBeDisabled();
    await name.fill("Гречка");
    await expect(add).toBeEnabled();
    await add.click();
    await page.getByRole("button", { name: "Редагувати Гречка" }).click();
    await page.getByText("Назва й одиниця", { exact: true }).click();
    await page.getByLabel("Одиниця", { exact: true }).fill("г");
    const qty = page.getByLabel("Кількість", { exact: true });
    await qty.fill("1500");
    const save = page.getByRole("button", { name: "Зберегти", exact: true });
    await save.click();
    await expect(page.locator("main")).toContainText(/1[,.]5\s*кг/);
    await page.getByRole("button", { name: "Редагувати Гречка" }).click();
    await page.getByText("Лишилась половина", { exact: true }).click();
    await expect(qty).toHaveCount(0);
    await expect(page.locator("main")).toContainText(/750\s*г/);
    const shopping = mode === "повернення покупок з хаба";
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    if (mode !== "половина залишку") {
      await page.waitForTimeout(5500);
      await button("Редагувати Гречка").click();
      await page.getByText("Закінчилось", { exact: true }).click();
      if (shopping) {
        await button("Додати в покупки").click();
        await page.getByRole("tab", { name: "Покупки", exact: true }).click();
        await expect(button("Гречка")).toBeVisible();
        const applied = (present: boolean) =>
          page.waitForResponse(
            async (response) => {
              if (!response.url().includes("/sync/push") || !response.ok())
                return false;
              const { ops } = response.request().postDataJSON() as {
                ops: { table: string; row: unknown }[];
              };
              const { results } = (await response.json()) as {
                results: { status: string }[];
              };
              return ops.some(
                (op, i) =>
                  op.table === "nutrition_shopping_list" &&
                  results[i]?.status === "applied" &&
                  JSON.stringify(op.row).includes("Гречка") === present,
              );
            },
            { timeout: 20000 },
          );
        await page.waitForTimeout(5500);
        await Promise.all([applied(false), button("Очистити").click()]);
        await expect(button("Гречка")).toHaveCount(0);
        await page.getByLabel("Назва товару для списку покупок").fill("Рис");
        await button("Додати").click();
        await expect(button("Рис")).toBeVisible();
        await button("На хаб").click();
        await expect(page).toHaveURL(origin + "/");
        await expect(button("Очистити")).toHaveCount(0);
        await Promise.all([
          applied(true),
          page
            .getByTestId("toast-tray")
            .getByRole("button", { name: "Повернути", exact: true })
            .click(),
        ]);
      } else {
        await button("Повернути в комору").click();
      }
    }
    if (!shopping) {
      await page.waitForTimeout(5000);
      await page.reload();
      await expect(page.locator("main")).toContainText(/750\s*г/, {
        timeout: 30000,
      });
    }
    const clean = await browser.newContext({
      serviceWorkers: "block",
      viewport: { width: 390, height: 844 },
    });
    try {
      await prepare(clean, origin);
      const p = await clean.newPage();
      await auth(p, false);
      await seedFTUX(p, "post-ftux");
      if (shopping) {
        await p.goto(origin + "/nutrition/pantry/shopping");
        await expect(
          p.getByRole("button", { name: "Гречка", exact: true }),
        ).toBeVisible({ timeout: 30000 });
        await expect(
          p.getByRole("button", { name: "Рис", exact: true }),
        ).toBeVisible({ timeout: 10000 });
        return;
      }
      await p.goto(origin + "/nutrition/pantry");
      await expect(
        p.getByRole("button", { name: "Редагувати Гречка" }),
      ).toContainText(/750\s*г/, { timeout: 30000 });
    } finally {
      await clean.close();
    }
  });
}
