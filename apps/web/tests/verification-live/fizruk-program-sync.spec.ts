// Status: Active. Лише одноразовий локальний стенд з API та вебом на одному origin.
// Запуск створює дванадцять акаунтів. Стенд видаляє тестову БД після завершення.
import { randomUUID } from "node:crypto";
import {
  expect,
  test,
  type APIResponse,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { startWorkoutWithFirstExercise } from "../smoke/smokeHelpers";
import { seedFTUX } from "../utils/seedFTUX";

test.use({
  serviceWorkers: "block",
  trace: "off",
  timezoneId: "UTC",
  viewport: { width: 390, height: 844 },
  hasTouch: true,
});

async function localOnly(context: BrowserContext, origin: string) {
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
}

// Вісім запитів авторизації з одного IP можуть перевищити 5 за хвилину.
// Чекаємо лише для 429 під час підготовки. Самі дії тесту не повторюємо.
async function localAuth(send: () => Promise<APIResponse>) {
  const response = await send();
  if (response.status() !== 429) return response;
  const seconds = Number(response.headers()["retry-after"] ?? 60);
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 60) return response;
  await new Promise((resolve) => setTimeout(resolve, (seconds + 1) * 1000));
  return send();
}
function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

for (const template of [false, true]) {
  const route = template ? /\/fizruk\/templates/ : /\/fizruk\/programs/;
  for (const scenario of [
    "remote",
    "long",
    "lag",
    "accept",
    "cancel",
    ...(template ? (["edit", "delete"] as const) : []),
  ] as const) {
    const accept = scenario === "accept";
    const lag = scenario === "lag";
    const long = scenario === "long";
    const superset = scenario === "edit" || scenario === "delete";
    const label = superset
      ? "суперсет після " +
        (scenario === "edit" ? "редагування" : "видалення") +
        " на іншому пристрої"
      : long
        ? "тривале тренування завершили на іншому пристрої"
        : lag
          ? "годинник відстає, виправлення часу й повтор"
          : scenario === "remote"
            ? "завершення на іншому пристрої"
            : "позначка плеча з іншої сесії, " +
              (accept ? "підтвердити" : "скасувати");
    test(`${template ? "Шаблон" : "Програма"}: ${label}`, async ({
      page,
      browser,
      baseURL,
    }) => {
      const origin = new URL(baseURL!).origin;
      expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      await localOnly(page.context(), origin);
      const email = `qa-${randomUUID()}@example.com`;
      const password = randomUUID();
      const signup = await localAuth(() =>
        page.request.post(origin + "/api/auth/sign-up/email", {
          data: { email, password, name: "QA" },
          headers: { Origin: origin },
          maxRedirects: 0,
        }),
      );
      expect(signup.status()).toBe(200);
      // Full Body має сесію в понеділок. Обидва профілі бачать той самий день.
      const monday = new Date();
      monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
      monday.setUTCHours(long ? 1 : 12, 0, 0, 0);
      await page.clock.install({ time: monday });
      await seedFTUX(page, "post-ftux");
      await page.goto("/fizruk/workouts");
      await expect(button(page, "Почати тренування")).toBeVisible({
        timeout: 60000,
      });
      await startWorkoutWithFirstExercise(page);
      const old = page.url();
      if (long)
        await page.clock.setSystemTime(
          new Date(monday.getTime() + 14 * 3600000),
        );
      await button(page, "Згорнути").click();
      if (template) {
        await page.goto("/fizruk/templates");
        await expect(button(page, "Новий шаблон")).toBeVisible({
          timeout: 60000,
        });
        await button(page, "Новий шаблон").click();
        await page.getByLabel("Назва шаблону").fill("QA");
        await page
          .getByLabel("Пошук вправи для шаблону")
          .fill("Жим штанги лежачи");
        await button(page, "Жим штанги лежачи").click();
        if (superset) {
          await page.getByLabel("Пошук вправи для шаблону").fill("Присідання");
          const squat = page
            .getByRole("button", { name: /^Присідання/ })
            .first();
          await squat.click();
          await button(page, "Суперсет").click();
          const choices = page.getByRole("checkbox");
          await expect(choices).toHaveCount(2);
          await choices.nth(0).click();
          await choices.nth(1).click();
          await button(page, "Суперсет (2/3)").click();
        }
        await button(page, "Зберегти").click();
        if (superset) {
          await expect(button(page, "Почати: QA")).toBeVisible();
          await page.goto("/fizruk");
          await page
            .getByRole("button", { name: /Почати тренування за шаблоном «QA»/ })
            .click({ timeout: 60000 });
        } else await button(page, "Почати: QA").click();
      } else {
        await button(page, "Програми").click();
        await page.getByRole("button", { name: /^Full Body/ }).click();
        await button(page, "Активувати").click();
        await button(page, "Розпочати сьогодні").click();
      }
      const finish = button(page, "Завершити старе й почати нове");
      await expect(finish).toBeVisible();
      if (long) {
        await finish.click();
        await expect(button(page, "Лишити як є")).toBeVisible();
      }

      const pending = page.locator('button[aria-label*="QA"]');
      if (superset) await expect(pending).toHaveCount(1);
      const other = await browser.newContext({
        baseURL: origin,
        timezoneId: "UTC",
        viewport: { width: 390, height: 844 },
        serviceWorkers: "block",
      });
      try {
        await localOnly(other, origin);
        const second = await other.newPage();
        await second.clock.install({
          time: new Date(
            (await page.evaluate(() => Date.now())) - (lag ? 60000 : 0),
          ),
        });
        await seedFTUX(second, "post-ftux");
        const login = await localAuth(() =>
          second.request.post(origin + "/api/auth/sign-in/email", {
            data: { email, password },
            headers: { Origin: origin },
            maxRedirects: 0,
          }),
        );
        expect(login.status()).toBe(200);
        if (superset) {
          await second.goto("/fizruk/templates");
          await expect(button(second, "Почати: QA")).toBeVisible({
            timeout: 60000,
          });
          await second
            .getByRole("button", { name: /QA/ })
            .filter({ hasText: "QA" })
            .first()
            .click();
          if (scenario === "delete") {
            await button(second, "Видалити шаблон QA").click();
            await button(second, "Видалити").click();
            await expect(second.getByText("Поки немає шаблонів")).toBeVisible();
          } else {
            await button(second, "Змінити").click();
            await second.getByLabel("Назва шаблону").fill("Оновлено");
            await button(second, "Розпустити групу").first().click();
            await button(second, "Прибрати з шаблону").last().click();
            await button(second, "Зберегти").click();
            await expect(button(second, "Почати: Оновлено")).toBeVisible();
            await expect(
              page.locator('button[aria-label*="Оновлено"]'),
            ).toHaveCount(1, { timeout: 30000 });
          }
          await expect(pending).toHaveCount(0, { timeout: 30000 });
          await button(page, "Викинути старе й почати нове").click();
          await expect(page.getByText("A1", { exact: true })).toBeVisible({
            timeout: 30000,
          });
          await expect(page.getByText("A2", { exact: true })).toBeVisible();
          return;
        }
        if (scenario === "remote" || lag || long) {
          await second.goto("/fizruk/history");
          await expect(
            second.getByRole("button", { name: /Жим штанги лежачи/ }).first(),
          ).toBeVisible({ timeout: 60000 });
          await second
            .getByRole("button", { name: /Жим штанги лежачи/ })
            .click();
          await expect(second).toHaveURL(old);
          const complete = async () => {
            await button(second, "Завершити").click();
            if (long) {
              await button(second, "Лишити як є").click();
              return;
            }
            await second
              .getByRole("alertdialog")
              .getByRole("button", { name: /завершити/i })
              .click();
          };
          await complete();
          if (lag) {
            await expect(
              second
                .getByTestId("toast-tray")
                .getByText(/Тренування не завершено/),
            ).toBeVisible();
            await expect(
              second.getByText("Тренування збережено.", { exact: true }),
            ).toHaveCount(0);
            await expect(finish).toBeVisible();
            await second.clock.setSystemTime(
              new Date(await page.evaluate(() => Date.now())),
            );
            await complete();
          }
          await expect(
            second.getByText("Тренування збережено.", { exact: true }),
          ).toBeVisible();
          await page.bringToFront();
          await expect(long ? button(page, "Лишити як є") : finish).toBeHidden({
            timeout: 25000,
          });
          await expect(page).toHaveURL(route);
          await second.goto("/fizruk/history");
          await expect(
            second.getByRole("button", { name: /Жим штанги лежачи/ }).first(),
          ).toBeVisible({ timeout: 60000 });
          await expect(
            second.getByRole("button", { name: /Жим штанги лежачи/ }),
          ).toHaveCount(1, { timeout: 25000 });
          await expect(
            second.getByText("Активне", { exact: true }),
          ).toHaveCount(0);
          return;
        }
        await second.goto("/fizruk/atlas");
        await expect(button(second, "Позначити на «Моє тіло»")).toBeVisible({
          timeout: 60000,
        });
        await button(second, "Позначити на «Моє тіло»").click();
        await second.getByRole("button", { name: /^Щось болить/ }).click();
        await second.getByRole("button", { name: /^Мʼязи/ }).click();
        await button(second, "Плечовий суглоб").click();
        const [sync] = await Promise.all([
          page.waitForResponse(
            async (r) =>
              r.url().includes("/sync/pull") &&
              r.ok() &&
              /fizruk_injuries/.test(await r.text().catch(() => "")) &&
              /shoulder/.test(await r.text()),
            { timeout: 30000 },
          ),
          button(second, "Позначити біль")
            .click()
            .then(() => page.bringToFront()),
        ]);
        await sync.finished();
        await finish.click();
        const dialog = page
          .getByRole("alertdialog")
          .filter({ hasText: /позначив біль/ });
        await expect(dialog).toBeVisible({ timeout: 10000 });
        await expect(page).toHaveURL(route);
        await dialog
          .getByRole("button", {
            name: accept ? "Почати все одно" : "Скасувати",
            exact: true,
          })
          .click();
        await expect(dialog).toBeHidden();
        if (accept) {
          await expect(page).toHaveURL(/\/fizruk\/workout\/[^/]+$/);
          expect(page.url()).not.toBe(old);
        } else {
          await expect(page).toHaveURL(route);
        }
        await second.bringToFront();
        await second.goto("/fizruk/history");
        await expect(
          second.getByRole("button", { name: /Жим штанги лежачи/ }).first(),
        ).toBeVisible({ timeout: 60000 });
        const first = second
          .getByRole("button", { name: /Жим штанги лежачи/ })
          .filter({ hasNotText: "Активне" });
        await expect(first).toHaveCount(1, { timeout: 25000 });
        await expect(first).not.toContainText("Активне");
        await expect(second.getByText("Активне", { exact: true })).toHaveCount(
          accept ? 1 : 0,
          { timeout: 25000 },
        );
        await first.click();
        await expect(second).toHaveURL(old);
      } finally {
        await other.close();
      }
    });
  }
}
