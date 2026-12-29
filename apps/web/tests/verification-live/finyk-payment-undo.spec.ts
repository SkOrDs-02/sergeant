// Status: Active. Три синтетичні акаунти на рушій. Лише на одноразовій локальній БД.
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

const card = (p: Page) => p.getByRole("article", { name: "Тест", exact: true });
const seed = (p: Page) =>
  seedFTUX(p, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
type Op = { table: string; op: string; row: { id: string } };

function watchPayments(page: Page) {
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
      if (table === "finyk_manual_expenses")
        events.push({
          op,
          id: row.id,
          status: results[i]?.status ?? "missing",
        });
    });
  });
  return events;
}

for (const scenario of ["Активи", "Хаб", "Поле суми"]) {
  test(
    "Мені винні · Ctrl+Z · " + scenario,
    async ({ page, baseURL, browser }) => {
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
      const events = watchPayments(page);
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      await Promise.all([
        page.waitForResponse((r) => r.url().includes("/sync/pull") && r.ok(), {
          timeout: 60000,
        }),
        page.goto("/finyk/assets"),
      ]);
      await button("Додати борг: мені винні").click({ timeout: 45000 });
      const form = page.getByRole("dialog").last();
      await form.getByLabel("Імʼя або назва боржника").fill("Тест");
      await form.getByLabel("Сума у гривнях").fill("100");
      const debtSaved = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname.endsWith("/sync/push") &&
          r.ok() &&
          r
            .request()
            .postDataJSON()
            .ops.some((op: Op) => op.table === "finyk_receivables"),
        { timeout: 60000 },
      );
      await form.getByRole("button", { name: "Додати", exact: true }).click();
      await expect(form).toBeHidden();
      await debtSaved;
      await expect(card(page)).toContainText(/100/);
      await card(page).getByText("Тест", { exact: true }).click();
      const receive = button("Отримав платіж від «Тест»");
      await receive.click();
      const payment = page.getByRole("dialog", { name: "Отримав платіж" });
      const field = payment.getByLabel("Сума, ₴");
      await field.fill("25");
      await payment
        .getByRole("button", { name: "Записати", exact: true })
        .click();
      await expect(payment).toBeHidden();
      await expect(card(page)).toContainText(/75/);
      await expect
        .poll(() => events[0]?.status, { timeout: 4000 })
        .toBe("applied");
      if (scenario === "Хаб") {
        await button("На хаб").click();
        await expect(page).toHaveURL(origin + "/");
      }
      const undo = page
        .getByTestId("toast-tray")
        .getByRole("button", { name: "Повернути", exact: true });
      await expect(undo).toBeVisible();
      const editing = scenario === "Поле суми";
      if (editing) {
        await receive.click();
        await field.fill("");
        await field.pressSequentially("12");
        await expect(field).toHaveValue("12");
        await expect(undo).toBeVisible();
        await field.press("Control+z");
        await expect(field).not.toHaveValue("12");
        await page.keyboard.press("Escape");
        await expect(payment).toBeHidden();
        await expect(card(page)).toContainText(/75/);
      } else {
        await page.keyboard.press("Control+z");
        await page.keyboard.press("Control+z");
        await expect
          .poll(() => events[1]?.status, { timeout: 15000 })
          .toBe("applied");
      }
      const other = await browser.newContext({
        baseURL: origin,
        serviceWorkers: "block",
        viewport: { width: 390, height: 844 },
      });
      try {
        await prepare(other, origin);
        const fresh = await other.newPage();
        await auth(fresh, false);
        await seed(fresh);
        await Promise.all([
          fresh.waitForResponse(
            (r) => r.url().includes("/sync/pull") && r.ok(),
            { timeout: 60000 },
          ),
          fresh.goto("/finyk/assets"),
        ]);
        await expect(
          card(fresh)
            .getByRole("button", { name: /^Тест / })
            .getByText(editing ? /^75\s*₴$/ : /^100\s*₴$/),
        ).toBeVisible({ timeout: 60000 });
        if (editing)
          await expect(card(fresh)).toContainText(/Отримано 25 з 100/);
        await fresh.goto("/finyk/transactions");
        await expect(
          fresh.getByText("Надходження", { exact: true }).first(),
        ).toBeVisible({ timeout: 60000 });
        if (!editing)
          await expect(
            fresh.getByText("Операцій ще немає", { exact: true }),
          ).toBeVisible({ timeout: 15000 });
        const row = fresh.getByText("Платіж від «Тест»", { exact: true });
        await expect(row).toHaveCount(editing ? 1 : 0);
        if (editing)
          await expect(fresh.locator("main")).toContainText(/\+25\s*₴/);
        expect(events.map((e) => e.op)).toEqual(
          editing ? ["insert"] : ["insert", "delete"],
        );
        expect(
          events.every(
            (e) => e.id && e.id === events[0]?.id && e.status === "applied",
          ),
        ).toBe(true);
      } finally {
        await other.close();
      }
    },
  );
}
