import { expect, test, type Page } from "@playwright/test";
import { MERCHANT_MODEL_CATALOG_VERSION } from "@sergeant/finyk-domain/lib/merchantModelCategory";

import { getWorld, type ScenarioWorld } from "../fixtures/worlds";
import { applyScenario } from "../utils/scenario";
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

function worldWithOtherMerchant(): ScenarioWorld {
  const base = getWorld("finyk-month");
  return {
    ...base,
    mono: {
      transactions: [
        {
          daysAgo: 0,
          amount: -57300,
          mcc: null,
          description: MERCHANT,
          categorySlug: null,
        },
        ...(base.mono?.transactions ?? []),
      ],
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
