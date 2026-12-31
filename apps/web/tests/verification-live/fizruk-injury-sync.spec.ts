// Status: Active. Один синтетичний акаунт на сценарій. Лише на одноразовій локальній БД.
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
async function startSession(page: Page, baseURL: string | undefined) {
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
  return { auth, body, button, list, origin, sync };
}

test("Дві зони й вибіркове зняття", async ({ page, baseURL, browser }) => {
  const { auth, body, button, list, origin, sync } = await startSession(
    page,
    baseURL,
  );
  await body(page);
  await button(page, "Коліно").click();
  await button(page, "Лікоть").click();
  await button(page, "Лікоть").click();
  await expect(button(page, "Лікоть")).toHaveAttribute("aria-pressed", "false");
  await button(page, "Лікоть").click();
  await sync(page, 2, () => button(page, "Позначити біль").click());
  await expect(list(page)).toContainText("Коліно");
  await expect(list(page)).toContainText("Лікоть");
  for (const clear of [true, false]) {
    const ctx = await browser.newContext({
      baseURL,
      serviceWorkers: "block",
      viewport: { width: 390, height: 844 },
    });
    try {
      await prepare(ctx, origin);
      const p = await ctx.newPage();
      await auth(p, false);
      await seed(p);
      await body(p);
      await expect(list(p)).toContainText("Лікоть", { timeout: 25000 });
      if (clear) {
        await expect(list(p)).toContainText("Коліно");
        await sync(p, 1, () =>
          list(p)
            .getByText("Коліно", { exact: true })
            .locator("..")
            .getByRole("button", { name: "Зняти" })
            .click(),
        );
      }
      await expect(list(p)).not.toContainText("Коліно");
      await expect(list(p)).toContainText("Лікоть");
      if (!clear) {
        await button(p, "Лікоть: травма. Відкрити в атласі").click();
        await expect(p).toHaveURL(/\/fizruk\/atlas(?:[?#]|$)/);
        await expect(button(p, "Зняти: Лікоть")).toBeVisible();
        await expect(button(p, "Зняти: Коліно")).toHaveCount(0);
        await sync(p, 1, () => button(p, "Зняти: Лікоть").click());
        await expect(button(p, "Зняти: Лікоть")).toHaveCount(0);
        await button(p, "Позначити на «Моє тіло»").click();
        await expect(p).toHaveURL(/\/fizruk\/body(?:[?#]|$)/);
        const disclosure = p.getByRole("button", { name: /Щось болить/ });
        await expect(disclosure).toBeVisible();
        if ((await disclosure.getAttribute("aria-expanded")) !== "true")
          await disclosure.click();
        await expect(button(p, "Лікоть")).toHaveAttribute(
          "aria-pressed",
          "false",
        );
        await expect(button(p, "Лікоть")).toBeEnabled();
        await expect(list(p)).toHaveCount(0);
      }
    } finally {
      await ctx.close();
    }
  }
});

test("Повторне позначення коліна після 503 і скасування вибору ліктя", async ({
  page,
  baseURL,
  browser,
}) => {
  const { auth, body, button, list, origin, sync } = await startSession(
    page,
    baseURL,
  );
  await body(page);
  await button(page, "Коліно").click();
  await sync(page, 1, () => button(page, "Позначити біль").click());

  let blocked = true;
  let failures = 0;
  await page.route("**/api/v2/sync/push**", async (route) => {
    const { ops } = route.request().postDataJSON() as {
      ops: { table: string }[];
    };
    if (blocked && ops.some((op) => op.table === "fizruk_injuries")) {
      await route.fulfill({
        status: 503,
        json: { error: "temporarily unavailable" },
      });
      failures++;
    } else await route.continue();
  });
  await list(page).getByRole("button", { name: "Зняти" }).click();
  await expect(list(page)).toHaveCount(0);
  await expect.poll(() => failures, { timeout: 30000 }).toBeGreaterThan(0);

  const elbow = button(page, "Лікоть");
  await elbow.click();
  await expect(elbow).toHaveAttribute("aria-pressed", "true");
  await elbow.click();
  await expect(elbow).toHaveAttribute("aria-pressed", "false");
  await expect(button(page, "Позначити біль")).toBeDisabled();
  await button(page, "Коліно").click();
  await button(page, "Позначити біль").click();
  await expect(list(page)).toContainText("Коліно");
  await expect(list(page)).not.toContainText("Лікоть");
  // Початковий і кінцевий вигляд збігаються. Перевіряємо обидві операції на сервері.
  await sync(page, 2, async () => {
    blocked = false;
  });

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
    await expect(list(p).getByRole("button", { name: "Зняти" })).toHaveCount(
      1,
      { timeout: 45000 },
    );
    await expect(list(p)).toContainText("Коліно");
    await expect(list(p)).not.toContainText("Лікоть");
    await expect(button(p, "Лікоть")).toBeEnabled();
    await expect(button(p, "Коліно")).toBeDisabled();
  } finally {
    await ctx.close();
  }
});
