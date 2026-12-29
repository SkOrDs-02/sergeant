// Status: Active

import { expect, test } from "@playwright/test";
import type { AttachmentRecognizeResponse } from "@sergeant/shared";
import { getWorld, QA_USER } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";
import { gotoWithAbortRetry } from "./routineHelpers";
import { collectPageErrors, waitForInitialSqliteRefresh } from "./smokeHelpers";

const image = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
  "base64",
);

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

test("@storage hub chat attaches a day plan, warns on replacement, and displays the saved plan after reload", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await installWorld(page, { ...getWorld("empty"), user: QA_USER });
  await seedFTUX(page, "post-ftux");
  const errors = await collectPageErrors(page);
  const first = "Тестова вівсянка з файла";
  const replacement = "Тестовий омлет з файла";
  let recognized = 0;

  await page.route(
    (url) => url.pathname === "/api/v2/sync/pull",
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
        json: { ops: [], next_cursor: null },
      });
    },
  );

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
      const name = recognized++ === 0 ? first : replacement;
      const result: AttachmentRecognizeResponse = {
        records: [
          {
            id: "r0",
            kind: "meal_plan",
            sourceApp: null,
            files: [0],
            confidence: 0.95,
            status: "ok",
            checks: [],
            data: {
              title: `Раціон · ${name}`,
              days: [
                { label: "Пн", meals: [] },
                {
                  label: "Вт",
                  meals: [{ name, time: "08:00", kcal: 350, notes: null }],
                },
              ],
            },
          },
        ],
      };
      const origin = route.request().headers()["origin"];
      await route.fulfill({
        headers: origin
          ? {
              "access-control-allow-origin": origin,
              "access-control-allow-credentials": "true",
            }
          : {},
        json: result,
      });
    },
  );

  const initialPull = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/v2/sync/pull" &&
      response.request().method() === "GET" &&
      response.ok(),
    { timeout: 45_000 },
  );
  await gotoWithAbortRetry(page, "/chat");
  await initialPull;
  await waitForInitialSqliteRefresh(page, "nutrition");
  const cards = page.getByTestId("attachment-card");
  for (const name of [first, replacement]) {
    const file = page.getByTestId("chat-attachment-input");
    await file.setInputFiles({
      name: "day-plan.png",
      mimeType: "image/png",
      buffer: image,
    });
    await page.getByRole("button", { name: "Надіслати", exact: true }).click();
    const card = cards.filter({ hasText: name });
    await expect(card).toBeVisible();
    if (name === replacement) {
      await expect(card).toContainText(
        "Запис замінить поточний план харчування на день.",
      );
    }
    await card.getByRole("button", { name: "Записати", exact: true }).click();
    await expect(card.getByRole("status")).toHaveText(
      "Записав раціон як план на день у Харчування.",
    );
  }

  await gotoWithAbortRetry(page, "/nutrition/menu/plan");
  await expect(page.getByText(replacement, { exact: true })).toBeVisible();
  await expect(page.getByText(first, { exact: true })).toHaveCount(0);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText(replacement, { exact: true })).toBeVisible();
  expect(recognized).toBe(2);
  expect(errors).toEqual([]);
});
