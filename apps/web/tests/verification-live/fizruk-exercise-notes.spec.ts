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

const seed = (p: Page) => seedFTUX(p, "post-ftux");
async function saveNote(p: Page, action: string) {
  const applied = p.waitForResponse(
    async (response) => {
      if (
        !response.ok() ||
        new URL(response.url()).pathname !== "/api/v2/sync/push"
      )
        return false;
      const { ops } = response.request().postDataJSON() as {
        ops: { table: string; op: string }[];
      };
      const { results } = (await response.json()) as {
        results: { status: string }[];
      };
      return ops.some(
        (op, i) =>
          op.table === "fizruk_exercise_notes" &&
          op.op === (action === "Прибрати" ? "delete" : "insert") &&
          results[i]?.status === "applied",
      );
    },
    { timeout: 20000 },
  );
  await Promise.all([
    applied,
    p.getByRole("button", { name: action, exact: true }).click(),
  ]);
}
for (const scenario of [
  "Редактор у тренуванні",
  "Дві чернетки",
  "Синхронізація до та після збігу правок",
]) {
  test("Фізрук · " + scenario, async ({ page, baseURL, browser }) => {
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
    await add(page).click({ timeout: 30000 });
    await field(page).fill("   ");
    await expect(button(page, "Зберегти")).toBeDisabled();
    await field(page).fill("  Сидіння 4  ");
    await saveNote(page, "Зберегти");
    await edit(page, "Сидіння 4").click();
    await field(page).fill("Чернетка");
    await page.keyboard.press("Escape");
    await expect(edit(page, "Сидіння 4")).toBeVisible();

    if (scenario !== "Редактор у тренуванні") {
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
        await open(p);
        await edit(p, "Сидіння 4").click({ timeout: 20000 });
        await edit(page, "Сидіння 4").click();
        if (scenario === "Синхронізація до та після збігу правок") {
          await field(p).fill("Сидіння 7");
          await saveNote(p, "Зберегти");
          await page.bringToFront();
          await expect(field(page)).toHaveValue("Сидіння 7", {
            timeout: 45000,
          });
          await expect(button(page, "Зберегти")).toBeDisabled();

          await edit(p, "Сидіння 7").click();
          await field(p).fill("");
          await saveNote(p, "Прибрати");
          await page.bringToFront();
          await expect(field(page)).toHaveValue("", { timeout: 45000 });
          await expect(button(page, "Зберегти")).toBeDisabled();

          await add(p).click();
          await field(p).fill("Сидіння 8");
          await saveNote(p, "Зберегти");
          await page.bringToFront();
          await expect(field(page)).toHaveValue("Сидіння 8", {
            timeout: 45000,
          });
          await expect(button(page, "Зберегти")).toBeDisabled();

          // Обидва сеанси прибрали текст. Перший не повинен запропонувати
          // видалити наступну нотатку через застарілу порожню чернетку.
          await field(page).fill("");
          await expect(button(page, "Прибрати")).toBeEnabled();
          await edit(p, "Сидіння 8").click();
          await field(p).fill("");
          await saveNote(p, "Прибрати");
          await page.bringToFront();
          await expect(button(page, "Зберегти")).toBeDisabled({
            timeout: 45000,
          });
          await add(p).click();
          await field(p).fill("Сидіння 10");
          await saveNote(p, "Зберегти");
          await page.bringToFront();
          await expect(field(page)).toHaveValue("Сидіння 10", {
            timeout: 45000,
          });
          await expect(button(page, "Зберегти")).toBeDisabled();
          return;
        }
        await field(page).fill("Сидіння 9");
        await field(p).fill("Сидіння 7");
        await saveNote(p, "Зберегти");
        await expect(edit(p, "Сидіння 7")).toBeVisible();

        await expect(field(page)).toHaveValue("Сидіння 9");
        await saveNote(page, "Зберегти");
        await expect(edit(page, "Сидіння 9")).toBeVisible();

        const third = await browser.newContext({
          baseURL: origin,
          viewport: { width: 390, height: 844 },
          serviceWorkers: "block",
        });
        try {
          await prepare(third, origin);
          const q = await third.newPage();
          await auth(q, false);
          await seed(q);
          await open(q);
          await expect(edit(q, "Сидіння 9")).toBeVisible({ timeout: 20000 });
        } finally {
          await third.close();
        }
        for (const x of [p, page]) {
          await open(x);
          await expect(edit(x, "Сидіння 9")).toBeVisible({ timeout: 20000 });
          await x.waitForTimeout(2000);
          await expect(edit(x, "Сидіння 9")).toBeVisible();
        }
      } finally {
        await other.close();
      }
      return;
    }
    await page.goto("/fizruk/workouts");
    const btn = (name: RegExp | string) =>
      page.getByRole("button", { name, exact: typeof name === "string" });
    await btn("Почати тренування").click();
    await btn(/Підібрати вправи/).click();
    const picker = page.getByRole("dialog", { name: "Підібрати вправи" });
    await picker.locator("input").first().fill("Жим штанги лежачи");
    await picker
      .getByRole("button", { name: /^Жим штанги лежачи/ })
      .first()
      .click();
    await picker.getByRole("button", { name: /^Почати/ }).click();
    await btn(/Відкрити вправу: Жим штанги лежачи/).click();
    const weight = page
      .getByRole("textbox", { name: "Вага в кілограмах" })
      .first();
    const reps = page
      .getByRole("spinbutton", { name: "Кількість повторень" })
      .first();
    await weight.fill("52");
    await reps.fill("7");
    await edit(page, "Сидіння 4").click();
    await field(page).fill("Кут 30");
    await saveNote(page, "Зберегти");
    await expect(edit(page, "Кут 30")).toBeVisible();
    await expect(reps).toHaveValue("7");
    await expect(weight).toHaveValue("52");
    await edit(page, "Кут 30").click();
    await field(page).fill("");
    await saveNote(page, "Прибрати");
    const menu = page.locator('[id^="session-exercise-menu-"]');
    await menu.click();
    await page.getByText("Додати нотатку", { exact: true }).click();
    await field(page).fill("Кут 45");
    await saveNote(page, "Зберегти");
    await expect(edit(page, "Кут 45")).toBeVisible();

    await page.reload();
    await expect(
      weight.or(btn(/Відкрити вправу: Жим штанги лежачи/)).first(),
    ).toBeVisible({ timeout: 20000 });
    if (!(await weight.isVisible()))
      await btn(/Відкрити вправу: Жим штанги лежачи/).click();
    await expect(edit(page, "Кут 45")).toBeVisible({ timeout: 15000 });
    await expect(reps).toHaveValue("7");
    await expect(weight).toHaveValue("52");
    await open(page);
    await expect(edit(page, "Кут 45")).toBeVisible({ timeout: 15000 });
  });
}
