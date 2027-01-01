// Status: Active. Один синтетичний акаунт, два сеанси на сценарій. Лише на одноразовій локальній БД.
import { randomUUID } from "node:crypto";
import {
  test,
  expect,
  type Page,
  type BrowserContext,
  type Browser,
} from "@playwright/test";
import { seedFTUX } from "../utils/seedFTUX";

test.use({
  serviceWorkers: "allow",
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
test("Фізрук · офлайн-нотатка переживає збій вкладки та синхронізується", async ({
  page,
  baseURL,
  browser,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Page.crash потребує CDP");
  await recoverNote(page, browser, baseURL, "crash");
});

test("Фізрук · закрити вкладку офлайн й відкрити після повернення мережі", async ({
  page,
  baseURL,
  browser,
}) => {
  await recoverNote(page, browser, baseURL, "close");
});

async function recoverNote(
  page: Page,
  browser: Browser,
  baseURL: string | undefined,
  mode: "crash" | "close",
) {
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

  const path = "/fizruk/exercise/bench_press_barbell";
  const open = async (p: Page) => {
    await Promise.all([
      p.waitForResponse((r) => r.url().includes("/sync/pull") && r.ok(), {
        timeout: 60000,
      }),
      p.goto(path),
    ]);
  };
  const add = (p: Page) =>
    p.getByRole("button", { name: "Додати нотатку", exact: true });
  const edit = (p: Page, value: string) =>
    p.getByRole("button", { name: "Змінити нотатку: " + value, exact: true });
  const field = (p: Page) => p.getByPlaceholder("Нотатка", { exact: true });
  const button = (p: Page, name: string) =>
    p.getByRole("button", { name, exact: true });

  await open(page);
  await expect(add(page)).toBeVisible({ timeout: 30000 });
  await page.waitForFunction(
    () => Boolean(navigator.serviceWorker.controller),
    undefined,
    { timeout: 45000 },
  );
  await page.context().setOffline(true);
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  const note = "Кут " + randomUUID().slice(0, 8);
  await add(page).click();
  await field(page).fill(note);
  await button(page, "Зберегти").click();
  await expect(edit(page, note)).toBeVisible();
  if (mode === "crash") {
    const session = await page.context().newCDPSession(page);
    const crashed = page.waitForEvent("crash", { timeout: 10000 });
    void session.send("Page.crash").catch(() => {});
    await crashed;
  }
  // Інакше setOffline звернеться й до аварійної вкладки.
  await page.close();

  if (mode === "close") await page.context().setOffline(false);
  const restored = await page.context().newPage();
  if (mode === "crash") {
    await restored.goto(path, { waitUntil: "domcontentloaded" });
    expect(await restored.evaluate(() => navigator.onLine)).toBe(false);
    await expect(edit(restored, note)).toBeVisible({ timeout: 20000 });
  }
  const ack = restored.waitForResponse(
    async (r) => {
      if (!r.ok() || new URL(r.url()).pathname !== "/api/v2/sync/push")
        return false;
      const { ops } = r.request().postDataJSON();
      const { results } = await r.json();
      return ops.some(
        (op: { table: string; op: string }, i: number) =>
          op.table === "fizruk_exercise_notes" &&
          op.op === "insert" &&
          results[i]?.status === "applied",
      );
    },
    { timeout: 45000 },
  );
  await Promise.all([
    ack,
    mode === "crash"
      ? restored.context().setOffline(false)
      : restored.goto(path, { waitUntil: "domcontentloaded" }),
  ]);
  await expect(edit(restored, note)).toBeVisible({ timeout: 30000 });

  const second = await browser.newContext({
    baseURL: origin,
    serviceWorkers: "block",
  });
  try {
    const reader = await second.newPage();
    await prepare(second, origin);
    await auth(reader, false);
    await seed(reader);
    await open(reader);
    await edit(reader, note).click({ timeout: 30000 });
    await expect(field(reader)).toHaveValue(note);
  } finally {
    await second.close();
  }
}
