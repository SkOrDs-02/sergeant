// Status: Active. Один синтетичний акаунт і два сеанси на рушій. Лише на одноразовій локальній БД.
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
test("Синхронізована зона не повертається з чернетки", async ({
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

  const path = "/fizruk/body";
  const open = async (p: Page) => {
    await Promise.all([
      p.waitForResponse((r) => r.url().includes("/sync/pull") && r.ok(), {
        timeout: 60000,
      }),
      p.goto(path),
    ]);
  };
  const button = (p: Page, name: string) =>
    p.getByRole("button", { name, exact: true });
  async function body(p: Page) {
    await open(p);
    await p.getByRole("button", { name: /Щось болить/ }).click();
    await expect(button(p, "Коліно")).toBeVisible({ timeout: 30000 });
  }
  const list = (p: Page) => p.getByLabel("Активні позначки болю");
  async function sync(p: Page, count: number, click: () => Promise<void>) {
    const response = p.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/v2/sync/push" &&
        (r.request().postDataJSON().ops as { table: string }[]).some(
          (op) => op.table === "fizruk_injuries",
        ),
      { timeout: 45000 },
    );
    const [r] = await Promise.all([response, click()]);
    expect(r.ok()).toBe(true);
    const { results } = (await r.json()) as { results: { status: string }[] };
    const { ops } = r.request().postDataJSON() as { ops: { table: string }[] };
    expect(
      results
        .filter((_, i) => ops[i]?.table === "fizruk_injuries")
        .map((row) => row.status),
    ).toEqual(Array(count).fill("applied"));
  }
  await body(page);
  await button(page, "Коліно").click();
  await button(page, "Лікоть").click();
  const ctx = await browser.newContext({
    baseURL,
    serviceWorkers: "block",
    viewport: { width: 320, height: 720 },
  });
  try {
    await prepare(ctx, origin);
    const p = await ctx.newPage();
    await auth(p, false);
    await seed(p);
    await body(p);
    await button(p, "Коліно").click();
    await sync(p, 1, () => button(p, "Позначити біль").click());
    await page.bringToFront();
    await expect(list(page)).toContainText("Коліно", { timeout: 45000 });
    await expect(button(page, "Коліно")).toBeDisabled();
    await sync(page, 1, () =>
      list(page).getByRole("button", { name: "Зняти" }).click(),
    );
    await expect(list(page)).toHaveCount(0);
    await expect(button(page, "Коліно")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(button(page, "Лікоть")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await sync(page, 1, () => button(page, "Позначити біль").click());
    await expect(list(page)).toContainText("Лікоть");
    await expect(list(page)).not.toContainText("Коліно");
  } finally {
    await ctx.close();
  }
});
