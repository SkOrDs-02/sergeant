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

const seed = (p: Page) => seedFTUX(p, "post-ftux");
test("Фізрук · графік жиру після замірів талії та видалення", async ({
  page,
  baseURL,
  browser,
}) => {
  test.setTimeout(210000);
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
  await seed(page);

  const path = "/fizruk/measurements";
  const button = (p: Page, name: string) =>
    p.getByRole("button", { name, exact: true });
  const applied = (p: Page, remove = false) =>
    p.waitForResponse(
      async (r) => {
        if (!r.ok() || new URL(r.url()).pathname !== "/api/v2/sync/push")
          return false;
        const { ops } = r.request().postDataJSON() as {
          ops: { table: string; op: string }[];
        };
        const { results } = (await r.json()) as {
          results: { status: string }[];
        };
        return ops.some(
          (o, i) =>
            o.table === "fizruk_measurements" &&
            (o.op === "delete") === remove &&
            results[i]?.status === "applied",
        );
      },
      { timeout: 30000 },
    );
  await page.goto(path);
  const save = button(page, "Зберегти замір");
  await expect(save).toBeDisabled({ timeout: 30000 });
  async function add(field: RegExp, value: string) {
    const input = page.getByLabel(field);
    if (!(await input.isVisible())) await button(page, "Більше полів").click();
    await input.fill(value);
    await Promise.all([applied(page), save.click()]);
    await expect(save).toBeHidden();
  }
  await add(/% жиру/, "20");
  await button(page, "Додати замір").click();
  await add(/% жиру/, "18");
  for (let i = 0; i < 8; i++) {
    await button(page, "Додати замір").click();
    await add(/Талія, см/, String(90 - i));
  }
  const ctx = await browser.newContext({
    baseURL: origin,
    serviceWorkers: "block",
    viewport: { width: 320, height: 720 },
  });
  try {
    await prepare(ctx, origin);
    const reader = await ctx.newPage();
    await auth(reader, false);
    await seed(reader);
    await reader.goto("/fizruk/progress");
    const trend = reader.getByRole("button", { name: /^Жир.*18%/ });
    await expect(trend).toBeVisible({ timeout: 30000 });
    await expect(trend).toContainText("−2,0%");
    await trend.click();
    const chart = reader.getByLabel("Графік тренду: відсоток жиру");
    await expect(chart).toBeVisible();
    await expect(chart).toHaveAccessibleDescription(
      /Поточне значення:\s*18\s*%/,
    );
    await chart.scrollIntoViewIfNeeded();
    await reader.screenshot({
      path: test.info().outputPath("fat-trend.png"),
      animations: "disabled",
    });
    await trend.click();
    await expect(chart).toBeHidden();
    await reader.goto(path);
    const history = reader.getByRole("region", { name: "Історія" });
    await history.getByRole("combobox").selectOption({ label: "% жиру" });
    await history.getByRole("button", { name: /18\s*%/ }).click();
    await Promise.all([
      applied(reader, true),
      button(reader, "Видалити замір").click(),
    ]);
    await reader.goto("/fizruk/progress");
    await expect(reader.getByRole("button", { name: /^Жир.*20%/ })).toBeVisible(
      { timeout: 30000 },
    );
    await expect(trend).toHaveCount(0);
    await page.goto("/fizruk/progress");
    await expect(page.getByRole("button", { name: /^Жир.*20%/ })).toBeVisible({
      timeout: 30000,
    });
    await expect(page.getByRole("button", { name: /^Жир.*18%/ })).toHaveCount(
      0,
    );
  } finally {
    await ctx.close();
  }
});
