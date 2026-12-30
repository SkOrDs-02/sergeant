// Status: Active

import { expect, test, type Page } from "@playwright/test";
import { MERCHANT_MODEL_CATALOG_VERSION } from "@sergeant/finyk-domain/lib/merchantModelCategory";
import { MerchantCategoryResolveSchema } from "@sergeant/shared";

import { getWorld, type ScenarioWorld } from "../fixtures/worlds";
import { gotoWithAbortRetry } from "../smoke/routineHelpers";
import { collectPageErrors } from "../smoke/smokeHelpers";
import { applyScenario, installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";

/**
 * Крок 5 каскаду категорій Фініка (спека
 * `docs/work/specs/finyk-smart-categorization.md`, етап 2, § Верифікація
 * п. 7): операція в «Іншому» → підказка моделі → тап → категорія стоїть і
 * аркуш пропонує правило «Завжди так».
 *
 * Модель тут не викликається: відповідь `resolve` підставляє `page.route`,
 * як у `nutrition-pantry-category-refine.spec.ts`. Серверну половину (кеш,
 * черга, один виклик на ключ) покривають серверні тести, якість моделі
 * стенд `pnpm eval:models --pipeline=finyk-merchant`.
 *
 * Світ `finyk-month` плюс одна банківська витрата з непрозорою назвою без
 * MCC: її не впізнає ні правило, ні MCC, ні слова, тож вона в «Іншому» і
 * клієнт питає про неї сервер.
 */

const RESOLVE = /\/api\/(v\d+\/)?finyk\/merchant-categories\/resolve/;
const MERCHANT = "ТОВ Вектор Плюс";
const OTHER_MERCHANT = {
  daysAgo: 0,
  amount: -57_300,
  mcc: null,
  description: MERCHANT,
  categorySlug: null,
};

function worldWithOtherMerchant(): ScenarioWorld {
  const base = getWorld("finyk-month");
  return {
    ...base,
    mono: {
      transactions: [OTHER_MERCHANT, ...(base.mono?.transactions ?? [])],
    },
  };
}

interface ResolveCall {
  descriptions: string[];
}

async function mockResolve(page: Page, calls: ResolveCall[]) {
  // Роут на сторінці стоїть після контекстного роутера світу й тому
  // перехоплює `resolve` першим.
  await page.route(RESOLVE, async (route) => {
    const body = route.request().postDataJSON() as {
      merchants: Array<{ description: string }>;
    };
    calls.push({ descriptions: body.merchants.map((m) => m.description) });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        catalogVersion: MERCHANT_MODEL_CATALOG_VERSION,
        // Невпевнено (0,6): нижче порогу 0,8 категорія сама не ставиться,
        // а показується підказка.
        entries: body.merchants.map((m, i) => ({
          status: "resolved",
          merchantKey: `key-${i}`,
          categoryId: m.description === MERCHANT ? "home" : "other",
          confidence: m.description === MERCHANT ? 0.6 : 0,
        })),
      }),
    });
  });
}

test("Фінік: підказка моделі для «Іншого» ставить категорію і пропонує правило", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await seedFTUX(page, "post-ftux");
  const calls: ResolveCall[] = [];
  await mockResolve(page, calls);
  await applyScenario(
    page,
    "finyk-month",
    "/finyk/transactions",
    worldWithOtherMerchant(),
  );

  // Фоновий refiner питає сервер про мерчанта з «Іншого», а не про всіх.
  await expect
    .poll(() => calls.flatMap((c) => c.descriptions), { timeout: 30_000 })
    .toContain(MERCHANT);
  expect(
    calls.flatMap((c) => c.descriptions),
    "впізнаних мерчантів модель не питають",
  ).not.toContain("Сільпо");

  const row = page.getByRole("button").filter({ hasText: MERCHANT }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();

  const sheet = page.getByRole("dialog");
  const hint = sheet.getByTestId("merchant-model-suggestion");
  await expect(hint).toBeVisible({ timeout: 15_000 });
  await expect(hint).toContainText("Схоже на «Дім і ремонт»");

  await hint.getByRole("button", { name: "Поставити «Дім і ремонт»" }).click();

  // Категорію поставлено явно: підказка зникла, аркуш пропонує правило.
  await expect(hint).toBeHidden();
  await expect(
    sheet.getByRole("button", { name: /^Завжди так для / }),
  ).toBeVisible();
});

test("Фінік: «Не те» ховає підказку моделі для мерчанта", async ({ page }) => {
  test.setTimeout(150_000);
  await seedFTUX(page, "post-ftux");
  const calls: ResolveCall[] = [];
  await mockResolve(page, calls);
  await applyScenario(
    page,
    "finyk-month",
    "/finyk/transactions",
    worldWithOtherMerchant(),
  );
  await expect
    .poll(() => calls.flatMap((c) => c.descriptions), { timeout: 30_000 })
    .toContain(MERCHANT);

  const row = page.getByRole("button").filter({ hasText: MERCHANT }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();

  const sheet = page.getByRole("dialog");
  const hint = sheet.getByTestId("merchant-model-suggestion");
  await expect(hint).toBeVisible({ timeout: 15_000 });
  await hint.getByRole("button", { name: /^Не те/ }).click();

  // Категорію не поставлено: підказка зникла, правило не пропонується.
  await expect(hint).toBeHidden();
  await expect(
    sheet.getByRole("button", { name: /^Завжди так для / }),
  ).toHaveCount(0);

  // Після перезавантаження відхилення тримається.
  await page.reload();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(
    page.getByRole("dialog").getByTestId("merchant-model-suggestion"),
  ).toHaveCount(0);
});

test("Фінік: «Розібрати «Інше»» закриває продавця одним тапом", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  await seedFTUX(page, "post-ftux");
  await mockResolve(page, []);
  await applyScenario(
    page,
    "finyk-month",
    "/finyk/transactions",
    worldWithOtherMerchant(),
  );

  await page.getByRole("button", { name: /^Розібрати «Інше» · / }).click();
  const sheet = page.getByRole("dialog", { name: "Розібрати «Інше»" });
  const group = sheet.getByRole("listitem").filter({ hasText: MERCHANT });
  await expect(group).toContainText("Схоже на «Дім і ремонт»", {
    timeout: 30_000,
  });
  await testInfo.attach("finyk-other-queue", {
    body: await page.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });

  await group.getByRole("button", { name: "Поставити «Дім і ремонт»" }).click();
  await expect(group).toHaveCount(0);
  await expect(page.getByText(/^Правило збережено/)).toBeVisible();
  await testInfo.attach("finyk-other-queue-applied", {
    body: await page.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });
  await sheet.getByRole("button", { name: /Закрити/ }).click();

  const row = page.getByRole("button").filter({ hasText: MERCHANT }).first();
  await expect(row).toContainText("Дім і ремонт");
});

test.describe("Фінік: уточнення категорії після повернення онлайн", () => {
  test.use({ serviceWorkers: "block" });

  for (const first of ["pending", "503"] as const) {
    test(`відновлює запит після ${first}`, async ({ page, context }) => {
      test.setTimeout(90_000);
      const errors = await collectPageErrors(page);
      // Беремо сесію та банківську фікстуру світу. Один перехід замість
      // applyScenario: reload створив би іншу чергу уточнень.
      await installWorld(page, {
        ...getWorld("finyk-month"),
        mono: { transactions: [OTHER_MERCHANT] },
      });
      await seedFTUX(page, "post-ftux");

      let connected = true;
      const calls: string[][] = [];
      await page.route(/\/livez$/, (route) =>
        connected
          ? route.fulfill({ status: 200 })
          : route.abort("internetdisconnected"),
      );
      await page.route(RESOLVE, async (route) => {
        const body = MerchantCategoryResolveSchema.parse(
          route.request().postDataJSON(),
        );
        calls.push(body.merchants.map((item) => item.description));
        if (!connected) {
          await route.abort("internetdisconnected");
          return;
        }
        if (calls.length === 1 && first === "503") {
          await route.fulfill({
            status: 503,
            json: { message: "Unavailable" },
          });
          return;
        }
        const merchantKey = MERCHANT.toLowerCase();
        await route.fulfill({
          json: {
            catalogVersion: MERCHANT_MODEL_CATALOG_VERSION,
            entries: [
              calls.length === 1
                ? { status: "pending", merchantKey }
                : {
                    status: "resolved",
                    merchantKey,
                    categoryId: "home",
                    confidence: 0.96,
                  },
            ],
          },
        });
      });

      await page.clock.install();
      const [firstResponse] = await Promise.all([
        page.waitForResponse((response) => RESOLVE.test(response.url()), {
          timeout: 30_000,
        }),
        gotoWithAbortRetry(page, "/finyk/transactions"),
      ]);
      expect(firstResponse.status()).toBe(first === "503" ? 503 : 200);
      let navigations = 0;
      page.on("framenavigated", (frame) => {
        if (frame === page.mainFrame()) navigations += 1;
      });

      connected = false;
      await context.setOffline(true);
      expect(await page.evaluate(() => navigator.onLine)).toBe(false);
      // За 8 с офлайн спливают і 3 с опитування pending, і 6 с паузи 503.
      await page.clock.runFor(8_000);
      const row = page.getByRole("button").filter({ hasText: MERCHANT });
      await expect(row).toContainText("без категорії");
      expect(calls).toEqual([[MERCHANT]]);

      const resumedResponse = page.waitForResponse(
        (response) => RESOLVE.test(response.url()) && response.status() === 200,
        { timeout: 15_000 },
      );
      connected = true;
      await context.setOffline(false);
      await resumedResponse;
      await expect(row).toContainText("Дім і ремонт");
      expect(calls).toEqual([[MERCHANT], [MERCHANT]]);
      expect(navigations).toBe(0);
      expect(errors).toEqual([]);
    });
  }
});
