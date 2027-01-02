import { test, expect, type Page, type Route } from "@playwright/test";

import { seedFTUX } from "../utils/seedFTUX";
import {
  collectPageErrors,
  settleToasts,
  waitForInitialSqliteRefresh,
} from "./smokeHelpers";

/**
 * Module smoke — ФІНІК.
 *
 * S10-X1: cold-load mount + empty-state → primary CTA → sheet open.
 * Audit `2026-05-13-testing-devx-roast.md` §P1-3.
 */

test("@critical finyk: cold-load mounts module shell", async ({ page }) => {
  await seedFTUX(page, "post-ftux");
  const errors = await collectPageErrors(page);

  await page.goto("/?module=finyk", { waitUntil: "domcontentloaded" });

  await expect(
    page.getByTestId("module-header-title").filter({ hasText: "Фінік" }),
  ).toBeVisible({
    timeout: 10_000,
  });
  await expect(
    page.getByRole("navigation", { name: "Розділи хабу" }),
  ).toHaveCount(0);

  expect(errors, "Uncaught page errors on finyk cold load").toEqual([]);
});

for (const [kind, key] of [
  ["активи", "finyk_asset_link_suggestion_rejected_tx_v1"],
  ["пари переказів", "finyk_transfer_suggestion_rejected_v1"],
  ["операції переказів", "finyk_transfer_suggestion_rejected_tx_v1"],
] as const) {
  test(`@critical Фінік відкриває операції, якщо пошкоджені відмови: ${kind}`, async ({
    page,
  }) => {
    await seedFTUX(page, "post-ftux", {
      extra: {
        finyk_manual_only_v1: "1",
        [key]: JSON.stringify({ invalid: true }),
      },
    });

    await page.goto("/finyk/transactions", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Операцій ще немає")).toBeVisible({
      timeout: 15_000,
    });
    await page
      .getByTestId("corner-action")
      .getByRole("button", { name: "Додати" })
      .click();
    await expect(page.getByTestId("add-sources")).toBeVisible();
  });
}

const receiptPhoto = {
  name: "check.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
    "base64",
  ),
};

const isRecognition = (url: string) =>
  /^\/api\/(?:v\d+\/)?finyk\/receipts\/analyze$/.test(new URL(url).pathname);

async function openReceiptScanner(page: Page) {
  await page
    .getByTestId("corner-action")
    .getByRole("button", { name: "Додати" })
    .click();
  await page
    .getByTestId("add-sources")
    .getByRole("button", { name: /^Чек/ })
    .click();
}

async function fulfillReceiptRecognition(route: Route, store: string) {
  const origin = route.request().headers()["origin"];
  await route.fulfill({
    headers: origin
      ? {
          "access-control-allow-origin": origin,
          "access-control-allow-credentials": "true",
        }
      : {},
    json: {
      draft: {
        source: "vision",
        fiscalNum: null,
        store,
        storeTaxId: null,
        purchasedAt: "2026-12-01T10:00:00.000Z",
        totalKopiykas: 5200,
        items: [],
        confidence: null,
        rawPayload: {},
      },
    },
  });
}

for (const mode of ["single", "batch"] as const) {
  test(`finyk: closing ${mode} receipt scan cancels recognition and allows a new photo`, async ({
    page,
  }) => {
    await seedFTUX(page, "post-ftux", {
      extra: { "sergeant.finyk.receiptPrivacyAck.v1": "true" },
    });
    const errors = await collectPageErrors(page);
    let attempts = 0;
    await page.route(
      (url) => isRecognition(url.href),
      async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        attempts++;
        if (attempts === 1) return;
        await fulfillReceiptRecognition(route, "Тестова крамниця");
      },
    );
    await page.goto("/finyk/transactions", { waitUntil: "domcontentloaded" });
    await waitForInitialSqliteRefresh(page, "finyk");
    await openReceiptScanner(page);

    const fileInput = page.getByLabel("Завантажити фото чеків");
    await fileInput.setInputFiles(
      mode === "batch"
        ? [receiptPhoto, { ...receiptPhoto, name: "second.png" }]
        : receiptPhoto,
    );
    await expect.poll(() => attempts).toBe(1);
    const requestCancelled = page.waitForEvent("requestfailed", {
      predicate: (request) =>
        request.method() === "POST" && isRecognition(request.url()),
      timeout: 5_000,
    });
    await Promise.all([
      requestCancelled,
      page
        .getByRole("dialog", {
          name: mode === "batch" ? "Чеки пачкою" : "Сканувати чек",
        })
        .getByRole("button", { name: "Закрити", exact: true })
        .click(),
    ]);

    await openReceiptScanner(page);
    await fileInput.setInputFiles(receiptPhoto);
    await expect(
      page.getByRole("dialog", { name: "Перевір чек" }),
    ).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Магазин" })).toHaveValue(
      "Тестова крамниця",
    );
    expect(attempts).toBe(2);
    expect(errors).toEqual([]);
  });
}

test("finyk: editing a receipt total updates batch selection", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux", {
    extra: { "sergeant.finyk.receiptPrivacyAck.v1": "true" },
  });
  const errors = await collectPageErrors(page);
  let recognized = 0;
  await page.route(
    (url) => isRecognition(url.href),
    async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const store = recognized++ === 0 ? "Перша крамниця" : "Друга крамниця";
      await fulfillReceiptRecognition(route, store);
    },
  );
  await page.goto("/finyk/transactions", { waitUntil: "domcontentloaded" });
  await waitForInitialSqliteRefresh(page, "finyk");
  await openReceiptScanner(page);
  await page
    .getByLabel("Завантажити фото чеків")
    .setInputFiles([receiptPhoto, { ...receiptPhoto, name: "second.png" }]);

  const batch = page.getByRole("dialog", { name: "Чеки пачкою" });
  const row = batch.getByRole("listitem").filter({ hasText: "Перша крамниця" });
  await expect(
    batch.getByRole("button", { name: "Зберегти вибрані (2)" }),
  ).toBeEnabled();
  await row.getByRole("button", { name: "Редагувати" }).click();
  const review = page.getByRole("dialog", { name: "Перевір чек" });
  await review.getByLabel("Сума чека").fill("");
  await review.getByRole("button", { name: "Готово" }).click();

  await expect(
    batch.getByRole("button", { name: "Зберегти вибрані (1)" }),
  ).toBeEnabled();
  await expect(
    row.getByRole("button", { name: "Включити чек" }),
  ).toBeDisabled();
  await row.getByRole("button", { name: "Редагувати" }).click();
  await review.getByLabel("Сума чека").fill("52.10");
  await review.getByRole("button", { name: "Готово" }).click();

  await expect(
    batch.getByRole("button", { name: "Зберегти вибрані (2)" }),
  ).toBeEnabled();
  expect(errors).toEqual([]);
});

// Порожній список гарантовано порожній лише без акаунта: smoke-лейн ділить
// один акаунт на всі спеки, і витрата з `deep-module-crud` приїжджає сюди
// першим pull-ом (apps/web/AGENTS.md § E2E smoke, п. 8). Доки порожній стан
// встигав блимнути до pull-у, тест проходив на таймінгу; тепер поки тягнеться
// хмара, стоїть стан завантаження, і гонку видно. Анонімний режим хмари не має.
test.describe("finyk: порожній список без акаунта", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("@critical finyk: empty transactions → add-expense CTA opens sheet", async ({
    page,
  }) => {
    await seedFTUX(page, "post-ftux", {
      extra: { finyk_manual_only_v1: "1" },
    });
    const errors = await collectPageErrors(page);

    await page.goto("/finyk/transactions", { waitUntil: "domcontentloaded" });
    await waitForInitialSqliteRefresh(page, "finyk");

    // Порожній перший вхід у «Операції» більше НЕ повторює герой Огляду:
    // поставка F2/F1 (founder-UX audit round 2) дала Транзакціям власну
    // list-scoped заглушку, бо два порожні екрани поспіль казали те саме
    // слово в слово. Герой `ModuleEmptyState module="finyk"` лишився за
    // Оглядом. Місяць-порожній і фільтр-порожній стани тут не при ділі:
    // перший вимагає історії в інших місяцях, другий — рядків під фільтром.
    await expect(page.getByText("Операцій ще немає")).toBeVisible({
      timeout: 10_000,
    });

    // «+ Додати» в куті, далі рядок «Вручну» в аркуші джерел.
    await page
      .getByTestId("corner-action")
      .getByRole("button", { name: "Додати" })
      .click();
    await page
      .getByTestId("add-sources")
      .getByRole("button", { name: /^Вручну/ })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Додати витрату" }),
    ).toBeVisible();

    expect(errors, "Uncaught page errors on finyk CTA happy path").toEqual([]);
  });

  test("@critical Фінік повторює витрату без рахунку при типовій готівці", async ({
    browserName,
    page,
  }, testInfo) => {
    test.skip(
      browserName !== "chromium",
      "Сценарію потрібен робочий OPFS SAH після перезавантаження.",
    );
    test.setTimeout(90_000);
    page.setDefaultTimeout(10_000);
    await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
    await page.goto("/finyk/transactions", { waitUntil: "domcontentloaded" });
    await waitForInitialSqliteRefresh(page, "finyk");

    const sheet = page.getByRole("dialog", { name: "Додати витрату" });
    const cash = sheet.getByRole("radio", {
      name: "Готівка на руках",
      exact: true,
    });
    const withoutAccount = sheet.getByRole("radio", {
      name: "Без рахунку",
      exact: true,
    });
    const openExpense = async () => {
      await page
        .getByTestId("corner-action")
        .getByRole("button", { name: "Додати" })
        .click();
      await page
        .getByTestId("add-sources")
        .getByRole("button", { name: /^Вручну/ })
        .click();
      await expect(sheet).toBeVisible();
    };
    const openAccounts = async (form = sheet) => {
      if (!(await form.getByRole("radio", { name: "Без рахунку" }).isVisible()))
        await form.getByText("Теги й рахунок").click();
    };
    const save = async () => {
      await sheet
        .getByRole("button", { name: "Додати витрату", exact: true })
        .click();
      await expect(sheet).toBeHidden();
      await settleToasts(page);
    };

    const original = "Папір без рахунку";
    await openExpense();
    await sheet.getByLabel("Сума ₴").fill("90");
    await sheet.getByLabel("Назва").fill(original);
    await save();

    await openExpense();
    await sheet.getByLabel("Сума ₴").fill("40");
    await sheet.getByLabel("Назва").fill("Зошит за готівку");
    await openAccounts();
    await cash.click();
    await sheet
      .getByRole("textbox", { name: "Скільки готівки зараз?" })
      .fill("1000");
    await sheet.getByRole("button", { name: "Почати облік" }).click();
    await expect(cash).toBeChecked();
    await save();

    await page.reload();
    await waitForInitialSqliteRefresh(page, "finyk");
    await openExpense();
    await openAccounts();
    await expect(cash).toBeChecked();
    await sheet.getByRole("button", { name: "Закрити", exact: true }).click();
    await expect(sheet).toBeHidden();

    const repeat = page.getByRole("button", {
      name: `Повторити витрату ${original}`,
      exact: true,
    });
    const coarsePointer = await page.evaluate(
      () => matchMedia("(pointer: coarse)").matches,
    );
    if (!coarsePointer) await repeat.hover();
    await testInfo.attach("Дії ручної витрати", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    if (coarsePointer) await repeat.tap();
    else await repeat.click();
    await expect(sheet.getByLabel("Сума ₴")).toHaveValue("90");
    await openAccounts();
    await expect(withoutAccount).toBeChecked();

    const repeated = "Папір повторно";
    await sheet.getByLabel("Назва").fill(repeated);
    await sheet.getByLabel("Сума ₴").fill("95");
    await save();
    await page.reload();
    await waitForInitialSqliteRefresh(page, "finyk");

    await page.getByText(repeated, { exact: true }).click();
    const edit = page.getByRole("dialog", { name: repeated, exact: true });
    await expect(edit.getByLabel("Сума ₴")).toHaveValue("95");
    await openAccounts(edit);
    await expect(
      edit.getByRole("radio", { name: "Без рахунку" }),
    ).toBeChecked();
  });

  test("finyk: a manual expense excluded from stats stops informing merchant suggestions", async ({
    page,
  }) => {
    await seedFTUX(page, "post-ftux", { extra: { finyk_manual_only_v1: "1" } });
    const errors = await collectPageErrors(page);
    await page.goto("/finyk/transactions", { waitUntil: "domcontentloaded" });
    await waitForInitialSqliteRefresh(page, "finyk");
    const merchant = "Пекарня для підказок";
    const openExpense = async () => {
      await page
        .getByTestId("corner-action")
        .getByRole("button", { name: "Додати" })
        .click();
      await page
        .getByTestId("add-sources")
        .getByRole("button", { name: /^Вручну/ })
        .click();
    };
    const sheet = page.getByRole("dialog", { name: "Додати витрату" });
    for (const amount of ["25", "26"]) {
      await openExpense();
      await sheet.getByLabel("Сума ₴").fill(amount);
      await sheet.getByLabel("Назва").fill(merchant);
      await sheet
        .getByRole("button", { name: "Додати витрату", exact: true })
        .click();
      await expect(sheet).toBeHidden();
      await settleToasts(page);
    }

    const hint = sheet
      .getByRole("group", { name: "Нещодавні продавці" })
      .getByRole("button", { name: merchant, exact: true });
    await openExpense();
    await expect(hint).toBeVisible();
    await sheet.getByRole("button", { name: "Закрити", exact: true }).click();

    await page
      .getByRole("button", { name: "Вибрати кілька", exact: true })
      .click();
    const day = page.getByRole("button", { name: /^Сьогодні/ });
    if ((await day.getAttribute("aria-expanded")) === "false")
      await day.click();
    await page
      .getByRole("button", { name: /^Вибрати: Пекарня для підказок,/ })
      .first()
      .click();
    await page.getByRole("button", { name: "Ще", exact: true }).click();
    await page
      .getByRole("button", { name: "Не враховувати у статистиці", exact: true })
      .click();
    await expect(page.getByText(/Виключено зі статистики:/)).toBeVisible();
    await settleToasts(page);

    await openExpense();
    await expect(sheet.getByLabel("Назва")).toHaveValue("");
    await expect(hint).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});
