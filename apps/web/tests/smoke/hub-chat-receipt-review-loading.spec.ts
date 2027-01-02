/** Status: Active */
import { expect, test } from "@playwright/test";
import type { AttachmentRecognizeResponse } from "@sergeant/shared";
import { getWorld, QA_USER } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { gotoWithAbortRetry } from "./routineHelpers";
import { collectPageErrors } from "./smokeHelpers";

const image = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
  "base64",
);

const store = "Тестовий магазин";
const recognition: AttachmentRecognizeResponse = {
  records: [
    {
      id: "r1",
      kind: "receipt",
      sourceApp: null,
      files: [0],
      confidence: 0.9,
      status: "ok",
      checks: [],
      data: {
        source: "vision",
        fiscalNum: null,
        store,
        storeTaxId: null,
        purchasedAt: "2026-12-12T10:00:00+02:00",
        totalKopiykas: 12_350,
        items: [
          {
            position: 1,
            name: "Хліб",
            qty: 1,
            priceKopiykas: 12_350,
            sumKopiykas: 12_350,
          },
        ],
        confidence: 0.9,
        rawPayload: {},
      },
    },
  ],
};

const editorChunk = /\/assets\/ReceiptReviewEditor-[^/]+\.js$/;

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

test("@extended HubChat показує завантаження редактора чека й зберігає вибір категорії", async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(60_000);
  if (!baseURL) throw new Error("Smoke baseURL is required");
  const appOrigin = new URL(baseURL).origin;
  // Локальні API-відповіді підставляють маршрути світу та цього сценарію.
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === appOrigin && !url.pathname.startsWith("/api/"))
      return route.continue();
    return route.abort();
  });
  await installWorld(page, { ...getWorld("empty"), user: QA_USER });
  await seedFTUX(page, "post-ftux");
  const errors = await collectPageErrors(page);

  await page.route(
    (url) => url.pathname.endsWith("/me/preferences"),
    async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const origin = route.request().headers()["origin"];
      await route.fulfill({
        headers: origin
          ? {
              "access-control-allow-origin": origin,
              "access-control-allow-credentials": "true",
            }
          : {},
        json: {
          analytics: false,
          aiMemory: false,
          pushNotifications: false,
          healthDataConsent: true,
          updatedAt: null,
        },
      });
    },
  );
  await page.route(
    (url) => url.pathname.endsWith("/chat/attachments/recognize"),
    async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const origin = route.request().headers()["origin"];
      await route.fulfill({
        headers: origin
          ? {
              "access-control-allow-origin": origin,
              "access-control-allow-credentials": "true",
            }
          : {},
        json: recognition,
      });
    },
  );

  let releaseEditor!: () => void;
  const editorGate = new Promise<void>((resolve) => {
    releaseEditor = resolve;
  });
  await page.route(editorChunk, async (route) => {
    await editorGate;
    await route.continue();
  });

  try {
    await gotoWithAbortRetry(page, "/chat");
    const input = page.getByTestId("chat-attachment-input");
    await expect(input).toBeAttached({ timeout: 20_000 });
    await input.setInputFiles({
      name: "receipt.png",
      mimeType: "image/png",
      buffer: image,
    });
    await page.getByRole("button", { name: "Надіслати", exact: true }).click();

    const card = page.getByTestId("attachment-card").filter({ hasText: store });
    const review = card.getByRole("button", { name: "Переглянути" });
    await expect(review).toBeVisible();
    const dialog = page.getByRole("dialog", { name: "Перевір перед записом" });
    const status = dialog.getByRole("status");
    const category = dialog.getByRole("combobox", { name: "Категорія" });
    await Promise.all([
      page.waitForRequest(editorChunk, { timeout: 10_000 }),
      review.click(),
    ]);
    await expect(status).toBeVisible();
    await expect(status).toHaveText("Завантаження…");
    await expect(category).toHaveCount(0);

    const editorResponse = page.waitForResponse(editorChunk, {
      timeout: 10_000,
    });
    releaseEditor();
    expect((await editorResponse).ok()).toBe(true);
    await expect(category).toBeVisible();
    await expect(status).toHaveCount(0);
    await category.selectOption("food");
    await expect(category).toHaveValue("food");

    await dialog.getByRole("button", { name: "Закрити" }).last().click();
    await expect(dialog).toBeHidden();
    await review.click();
    await expect(category).toHaveValue("food");
    await expect(status).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    releaseEditor();
  }
});
