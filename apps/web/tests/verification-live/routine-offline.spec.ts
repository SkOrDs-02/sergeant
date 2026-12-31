// Status: Active. Один синтетичний акаунт і два сеанси на рушій. Лише на одноразовій локальній БД.
import {
  addHabit,
  markDone,
  habitToggle,
  expectHero,
} from "../smoke/routineHelpers";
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
test("Рутина · скасування масової відмітки офлайн", async ({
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

  const open = async (p: Page) => {
    await Promise.all([
      p.waitForResponse((r) => r.url().includes("/sync/pull") && r.ok(), {
        timeout: 60000,
      }),
      p.goto("/routine"),
    ]);
  };
  const assertDay = async (p: Page) => {
    await expect(habitToggle(p, "Читати")).toHaveAttribute(
      "aria-pressed",
      "true",
      { timeout: 30000 },
    );
    for (const name of ["Біг", "Прогулянка"])
      await expect(habitToggle(p, name)).toHaveAttribute(
        "aria-pressed",
        "false",
      );
    await expectHero(p, 1, 3);
  };
  // Записи однієї дії можуть прийти кількома пакетами.
  const synced = (count: number) => {
    const events = new Map<string, { habit_id: string; state: string }>();
    return page
      .waitForResponse(
        async (r) => {
          if (new URL(r.url()).pathname !== "/api/v2/sync/push" || !r.ok())
            return false;
          const { ops } = r.request().postDataJSON() as {
            ops: {
              table: string;
              row: { id: string; habit_id: string; state: string };
            }[];
          };
          const { results } = (await r.json()) as {
            results: { status: string }[];
          };
          for (const [i, op] of ops.entries()) {
            if (
              op.table === "routine_completion_events" &&
              results[i]?.status === "applied"
            )
              events.set(op.row.id, op.row);
          }
          return events.size >= count;
        },
        { timeout: 60000 },
      )
      .then(() => [...events.values()]);
  };
  await open(page);
  // Порожній Огляд і вкладка Звички мають однойменну кнопку.
  await page.getByRole("tab", { name: "Звички", exact: true }).click();
  const panel = page.getByRole("tabpanel", { name: "Звички" });
  await expect(panel).toBeVisible();
  const create = panel.getByRole("button", {
    name: "Нова звичка",
    exact: true,
  });
  await expect(create).toBeVisible();
  await create.click();
  const dialog = page.getByRole("dialog", { name: "Нова звичка" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const overview = page.getByRole("tab", { name: "Огляд", exact: true });
  await overview.click();
  await expect(overview).toHaveAttribute("aria-selected", "true");
  await expect(panel).toBeHidden();
  await expect(
    page
      .getByRole("tabpanel", { name: "Огляд" })
      .getByRole("button", { name: "Нова звичка", exact: true }),
  ).toBeVisible();
  await addHabit(page, "Читати", { recurrence: "Щодня", fromEmptyDay: true });
  for (const name of ["Біг", "Прогулянка"])
    await addHabit(page, name, { recurrence: "Щодня" });
  await expectHero(page, 0, 3);
  const [initial] = await Promise.all([synced(1), markDone(page, "Читати")]);
  await assertDay(page);
  await page.context().setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  await page
    .getByRole("button", { name: "Відмітити всі", exact: true })
    .click();
  await expectHero(page, 3, 3);
  await page
    .getByTestId("toast-tray")
    .getByRole("button", { name: "Скасувати", exact: true })
    .click();
  await assertDay(page);
  const [changes] = await Promise.all([
    synced(4),
    page.context().setOffline(false),
  ]);
  expect(initial.map((e) => e.state)).toEqual(["done"]);
  const ids = new Set(changes.map((e) => e.habit_id));
  expect(ids.size).toBe(2);
  expect(ids.has(initial[0]!.habit_id)).toBe(false);
  for (const id of ids) {
    expect(
      changes
        .filter((e) => e.habit_id === id)
        .map((e) => e.state)
        .sort(),
    ).toEqual(["done", "undone"]);
  }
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
    await open(p);
    await assertDay(p);
  } finally {
    await ctx.close();
  }
});
