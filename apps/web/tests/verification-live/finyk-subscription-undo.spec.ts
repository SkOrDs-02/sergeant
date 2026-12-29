// Status: Active. Два синтетичні акаунти на рушій. Лише на одноразовій локальній БД.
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

const seed = (p: Page) =>
  seedFTUX(p, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
type Op = { table: string; op: string; row: { id: string } };

function watchSubscriptions(page: Page) {
  const events: { op: string; id: string; status: string }[] = [];
  page.on("response", async (response) => {
    if (
      !new URL(response.url()).pathname.endsWith("/api/v2/sync/push") ||
      !response.ok()
    )
      return;
    const { ops } = response.request().postDataJSON() as { ops: Op[] };
    const { results } = (await response.json()) as {
      results: { status: string }[];
    };
    ops.forEach(({ table, op, row }, i) => {
      if (table === "finyk_subscriptions")
        events.push({
          op,
          id: row.id,
          status: results[i]?.status ?? "missing",
        });
    });
  });
  return events;
}

for (const scenario of ["План", "Хаб"]) {
  test("План · " + scenario, async ({ page, baseURL, browser }) => {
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

    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/sync/pull") && r.ok(), {
        timeout: 60000,
      }),
      page.goto("/finyk/budgets"),
    ]);
    const writes = watchSubscriptions(page);
    await page
      .getByTestId("nav-action")
      .getByRole("button", { name: "Додати", exact: true })
      .click();
    await page
      .getByTestId("add-sources")
      .getByRole("button", { name: /^Підписка/ })
      .click();
    const name = page.getByLabel("Назва підписки");
    const day = page.getByLabel("День списання (1-31)");
    const freq = page.getByLabel("Як часто списується");
    const add = page
      .getByTestId("plan-sections")
      .getByRole("button", { name: "Додати", exact: true });
    await name.fill("Хмара QA");
    await day.fill("32");
    await expect(add).toBeDisabled();
    await day.fill("31");
    await freq.selectOption("yearly");
    await expect(add).toBeDisabled();
    await page.getByLabel("Місяць списання").selectOption("2");
    await expect(add).toBeEnabled();
    await add.click();
    await expect(name).toBeHidden();
    const edit = button("Редагувати підписку");
    await edit.click();
    await expect(name).toHaveValue("Хмара QA");
    await expect(day).toHaveValue("31");
    await expect(freq).toHaveValue("yearly");
    await expect(page.getByLabel("Місяць списання")).toHaveValue("2");
    await name.fill("Хмара друга");
    await day.fill("15");
    await freq.selectOption("quarterly");
    await page.getByLabel("Місяць першого списання").selectOption("3");
    await button("Зберегти").click();
    await expect(name).toBeHidden();
    await expect
      .poll(() => writes.map((e) => e.status), { timeout: 20000 })
      .toEqual(["applied", "applied"]);
    const id = writes[0]!.id;
    expect(writes[1]!.id).toBe(id);
    const other = await browser.newContext({
      baseURL: origin,
      viewport: { width: 390, height: 844 },
      serviceWorkers: "block",
    });
    try {
      await prepare(other, origin);
      const p = await other.newPage();
      await auth(p, false);
      await seed(p);
      await Promise.all([
        p.waitForResponse((r) => r.url().includes("/sync/pull") && r.ok(), {
          timeout: 60000,
        }),
        p.goto("/finyk/budgets"),
      ]);
      const openSubs = async (x: Page) =>
        await x.getByText(/Найближчий: Хмара друга/).click({ timeout: 15000 });
      await openSubs(p);
      const b = (name: string) => p.getByRole("button", { name, exact: true });
      await b("Редагувати підписку").click({ timeout: 60000 });
      await expect(p.getByLabel("Назва підписки")).toHaveValue("Хмара друга");
      await expect(p.getByLabel("День списання (1-31)")).toHaveValue("15");
      await expect(p.getByLabel("Як часто списується")).toHaveValue(
        "quarterly",
      );
      await expect(p.getByLabel("Місяць першого списання")).toHaveValue("3");
      await b("Скасувати").click();
      const ops = watchSubscriptions(p);

      await b("Видалити підписку").click();
      await expect(b("Редагувати підписку")).toBeHidden();
      await expect
        .poll(() => ops[0]?.status, { timeout: 4000 })
        .toBe("applied");
      if (scenario === "Хаб") {
        await b("На хаб").click();
        await expect(p).toHaveURL(origin + "/");
        await expect(p.getByTestId("plan-sections")).toHaveCount(0);
      }
      await p
        .getByTestId("toast-tray")
        .getByRole("button", { name: "Повернути", exact: true })
        .click();
      await expect
        .poll(() => ops, { timeout: 20000 })
        .toEqual([
          { id, op: "delete", status: "applied" },
          { id, op: "insert", status: "applied" },
        ]);

      await p.goto("/finyk/budgets");
      await openSubs(p);
      await expect(p.getByRole("article", { name: "Хмара друга" })).toBeVisible(
        { timeout: 15000 },
      );
      await page.goto("/finyk/budgets");
      await openSubs(page);
      await expect(
        page.getByRole("article", { name: "Хмара друга" }),
      ).toBeVisible({ timeout: 15000 });
    } finally {
      await other.close();
    }
  });
}
