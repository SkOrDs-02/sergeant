// Status: Active. Один синтетичний акаунт на сценарій і рушій. Лише на одноразовій локальній БД.
import { randomUUID } from "node:crypto";
import {
  test,
  expect,
  type Page,
  type Browser,
  type BrowserContext,
} from "@playwright/test";
import { seedFTUX } from "../utils/seedFTUX";

test.use({
  timezoneId: "UTC",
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

test("Фізрук · шість тижнів Full Body", async ({ page, baseURL, browser }) => {
  await runProgram(page, baseURL, browser, "full");
});

test("Фізрук · останні два тижні Full Body після 503", async ({
  page,
  baseURL,
  browser,
}) => {
  await runProgram(page, baseURL, browser, "recover");
});

test("Фізрук · відновлення журналу й вхід з іншого пристрою", async ({
  page,
  baseURL,
  browser,
}) => {
  await runProgram(page, baseURL, browser, "reload");
});

for (const mode of ["remove", "insert"] as const) {
  for (const offline of [false, true]) {
    test(
      "Фізрук · повернення підходу після " +
        (mode === "remove" ? "зміни ваги" : "додавання нового") +
        (offline ? " офлайн" : ""),
      async ({ page, baseURL, browser }) => {
        await runProgram(page, baseURL, browser, mode, offline);
      },
    );
  }
}

type Mode = "full" | "recover" | "reload" | "remove" | "insert";

async function exerciseUndo(page: Page, mode: "remove" | "insert") {
  const weight = page.getByRole("textbox", { name: "Вага в кілограмах" });
  const reps = page.getByRole("spinbutton", { name: "Кількість повторень" });
  const remove = page.getByRole("button", { name: /^Видалити підхід 3:/ });
  await weight.nth(2).fill("73");
  await reps.nth(2).fill("9");
  await reps.nth(2).blur();
  await remove.click();
  await expect(weight).toHaveCount(2);
  if (mode === "remove") {
    await weight.first().fill("47");
    await weight.first().blur();
  } else {
    await page.getByRole("button", { name: "+ Підхід", exact: true }).click();
    await weight.nth(2).fill("62");
    await reps.nth(2).fill("7");
    await reps.nth(2).blur();
  }
  await page.getByRole("button", { name: "Повернути", exact: true }).click();
  await expect(weight).toHaveCount(mode === "remove" ? 3 : 4);
  await expect(weight.first()).toHaveValue(mode === "remove" ? "47" : "50");
  await expect(weight.nth(1)).toHaveValue("50");
  await expect(weight.nth(2)).toHaveValue("73");
  await expect(reps.nth(2)).toHaveValue("9");
  if (mode === "remove") {
    await remove.click();
    await expect(weight).toHaveCount(2);
  } else {
    await expect(weight.nth(3)).toHaveValue("62");
    await expect(reps.nth(3)).toHaveValue("7");
  }
}
type ProgramRow = {
  id: string;
  ended_at?: string | null;
  sort_order?: number;
  workout_item_id?: string;
  weight_kg?: number;
  reps?: number;
};

async function expectSyncedProgram(
  page: Page,
  origin: string,
  expected: [number, number, number, number, number],
) {
  return expect
    .poll(
      async () => {
        const workouts = new Map<string, ProgramRow>();
        const items = new Map<string, ProgramRow>();
        const sets = new Map<string, ProgramRow>();
        const tables = new Map([
          ["fizruk_workouts", workouts],
          ["fizruk_workout_items", items],
          ["fizruk_workout_sets", sets],
        ]);
        let since = 0;
        for (;;) {
          const response = await page.request.get(
            `${origin}/api/v2/sync/pull?since=${since}&limit=500`,
          );
          expect(response.ok()).toBeTruthy();
          const { ops, next_cursor: next } = (await response.json()) as {
            ops: { table: string; op: string; row: ProgramRow }[];
            next_cursor: number | null;
          };
          for (const { table, op, row } of ops) {
            const ids = tables.get(table);
            if (op === "delete") ids?.delete(row.id);
            else ids?.set(row.id, row);
          }
          if (next === null) break;
          expect(next).toBeGreaterThan(since);
          since = next;
        }
        // Лічильники збігаються вже після створення останнього тренування.
        // Дочекаймося також його завершення та всіх змін першої вправи.
        const finished = [...workouts.values()].filter((row) => row.ended_at);
        const edited = [...sets.values()].filter(
          (row) =>
            row.workout_item_id &&
            items.get(row.workout_item_id)?.sort_order === 0 &&
            row.weight_kg === 50 &&
            row.reps === 8,
        );
        return [
          workouts.size,
          items.size,
          sets.size,
          finished.length,
          edited.length,
        ];
      },
      { timeout: 30000, intervals: [1000, 2000, 4000] },
    )
    .toEqual(expected);
}

async function runProgram(
  page: Page,
  baseURL: string | undefined,
  browser: Browser,
  mode: Mode,
  offline = false,
) {
  const reload = mode !== "full" && mode !== "recover";
  const pushPattern = "**/api/v2/sync/push*";
  let failedPushes = 0;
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
  // Обидва дні в минулому, щоб перехід на легший тиждень
  // не випередив серверний годинник і не зупинив синхронізацію.
  const end = new Date();
  end.setUTCHours(12, 0, 0, 0);
  // Full Body тренує в Пн, Ср, Пт. Беремо останню минулу середу,
  // щоб перший день завжди був понеділком навіть на межі року.
  const daysSinceWednesday = (end.getUTCDay() + 4) % 7;
  end.setUTCDate(end.getUTCDate() - (daysSinceWednesday || 7));
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 2);
  await page.clock.install({ time: start });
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
  for (let n = 0; n < (reload ? 4 : 18); n++) {
    const wk = 1 + Math.floor(n / 3);
    await expect(
      page.getByText(new RegExp("Тиждень " + wk + " з 6")),
    ).toBeVisible({ timeout: 20000 });
    if (n === 12) {
      if (mode === "recover") {
        await expectSyncedProgram(page, origin, [12, 60, 180, 12, 36]);
        await page.route(pushPattern, (route) => {
          failedPushes++;
          return route.fulfill({ status: 503, json: { error: "temporary" } });
        });
      }
      // Після зміни дня імітуємо повернення у вкладку.
      await page.clock.setSystemTime(end);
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
    if (n === 0 && offline) {
      await page.context().setOffline(true);
      await expect
        .poll(() => page.evaluate(() => navigator.onLine))
        .toBe(false);
    }
    if (n === 0 && (mode === "remove" || mode === "insert"))
      await exerciseUndo(page, mode);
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
    if (n === 0 && offline) {
      const response = page.waitForResponse(
        (r) => {
          if (new URL(r.url()).pathname !== "/api/v2/sync/push" || !r.ok())
            return false;
          const { ops } = r.request().postDataJSON() as {
            ops: { table: string }[];
          };
          return ops.some((op) => op.table === "fizruk_workout_sets");
        },
        { timeout: 60000 },
      );
      await page.context().setOffline(false);
      const { results } = (await (await response).json()) as {
        results: { status: string }[];
      };
      expect(results.length).toBeGreaterThan(0);
      expect(results.map((row) => row.status)).toEqual(
        Array(results.length).fill("applied"),
      );
    }
    await page.waitForTimeout(4000);
    if (reload) {
      if (n === 0)
        await page.addInitScript(() => {
          new MutationObserver(() => {
            if (
              document.body?.textContent?.includes(
                "Не вдалося відкрити журнал тренувань",
              )
            ) {
              sessionStorage.setItem("qa-journal-error", "1");
            }
          }).observe(document, {
            childList: true,
            subtree: true,
            characterData: true,
          });
        });
      await page.goto("/fizruk/programs");
      await expect(b("Почати спочатку")).toBeVisible({ timeout: 90000 });
      await expect(
        page.getByText(
          new RegExp("Тиждень " + (1 + Math.floor((n + 1) / 3)) + " з 6"),
        ),
      ).toBeVisible();
      expect(
        await page.evaluate(() => sessionStorage.getItem("qa-journal-error")),
      ).toBeNull();
      continue;
    }
    await b(/^Програми(?: Активна:|$)/).click();

    await expect(b("Почати спочатку")).toBeVisible({ timeout: 15000 });
  }
  if (reload) {
    // Даємо фоновій черзі завершити надсилання до входу з чистого пристрою.
    await page.waitForTimeout(20000);
    const clean = await browser.newContext({
      serviceWorkers: "block",
      viewport: { width: 390, height: 844 },
    });
    try {
      await prepare(clean, origin);
      const second = await clean.newPage();
      await auth(second, false);
      await seedFTUX(second, "post-ftux");
      const [pull] = await Promise.all([
        second.waitForResponse(
          (r) => r.url().includes("/sync/pull") && r.ok(),
          { timeout: 60000 },
        ),
        second.goto(origin + "/fizruk/workouts"),
      ]);
      const { ops } = (await pull.json()) as {
        ops: {
          table: string;
          op: string;
          row: {
            id: string;
            weight_kg?: number;
            reps?: number;
            workout_item_id: string;
            sort_order: number;
          };
        }[];
      };
      const sets = new Map<string, (typeof ops)[number]["row"]>();
      for (const { table, op, row } of ops) {
        if (table !== "fizruk_workout_sets") continue;
        if (op === "delete") sets.delete(row.id);
        else sets.set(row.id, row);
      }
      const rows = [...sets.values()];
      if (mode === "remove" || mode === "insert") {
        const anchor = rows.find(
          (r) => r.weight_kg === (mode === "remove" ? 47 : 73),
        );
        expect(anchor?.workout_item_id).toBeTruthy();
        const group = rows
          .filter((r) => r.workout_item_id === anchor?.workout_item_id)
          .sort((a, b) => a.sort_order - b.sort_order);
        expect(group.map((r) => [r.weight_kg, r.reps])).toEqual(
          mode === "remove"
            ? [
                [47, 8],
                [50, 8],
              ]
            : [
                [50, 8],
                [50, 8],
                [73, 9],
                [62, 7],
              ],
        );
        if (mode === "remove")
          expect(rows.some((r) => r.weight_kg === 73)).toBe(false);
      }
      expect(sets.size).toBe(
        mode === "remove" ? 59 : mode === "insert" ? 61 : 60,
      );
      expect(
        rows.filter((r) => r.weight_kg === 50 && r.reps === 8),
      ).toHaveLength(mode === "remove" ? 10 : mode === "insert" ? 11 : 12);
      await expect(second.getByText("Усі 4", { exact: true })).toBeVisible({
        timeout: 60000,
      });
      await second
        .getByRole("button", { name: /^Програми(?: Активна:|$)/ })
        .click();
      await expect(second.getByText(/Тиждень 2 з 6/)).toBeVisible({
        timeout: 30000,
      });
    } finally {
      await clean.close();
    }
    return;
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
  if (mode === "recover") {
    expect(failedPushes).toBeGreaterThan(0);
    await expectSyncedProgram(page, origin, [12, 60, 180, 12, 36]);
    await page.context().setOffline(true);
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
    await page.unroute(pushPattern);
    // Періодичне відправлення має інтервал 24–36 с. Перший пакет
    // уміщує 200 операцій, тому його успіх ще не гарантує повноти.
    const firstPush = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/v2/sync/push" && r.ok(),
      { timeout: 45000 },
    );
    await page.context().setOffline(false);
    await firstPush;
  }
  await expectSyncedProgram(page, origin, [18, 90, 255, 18, 51]);
  await b("Пройти ще раз").click();
  await b("Тренування").click();
  await b(/^Програми(?: Активна:|$)/).click();

  await expect(page.getByText("Тиждень 1 з 6", { exact: true })).toBeVisible({
    timeout: 15000,
  });
  await expect(b("Почати спочатку")).toHaveCount(0);
}
