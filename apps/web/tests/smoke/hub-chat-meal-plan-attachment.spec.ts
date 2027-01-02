// Status: Active

import { expect, test, type Page, type Response } from "@playwright/test";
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

const firstMeal = "Тестова вівсянка з файла";
const replacementMeal = "Тестовий омлет з файла";

function isPlanPullResponse(response: Response): boolean {
  return (
    new URL(response.url()).pathname === "/api/v2/sync/pull" &&
    response.request().method() === "GET" &&
    response.ok()
  );
}

async function mockMealPlanChat(page: Page, pullGate?: Promise<void>) {
  await installWorld(page, { ...getWorld("empty"), user: QA_USER });
  await seedFTUX(page, "post-ftux");
  const errors = await collectPageErrors(page);
  const requests = { recognized: 0, pullsStarted: 0, pullsFulfilled: 0 };

  await page.route(
    (url) => url.pathname === "/api/v2/sync/pull",
    async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      requests.pullsStarted++;
      await pullGate;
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
      requests.pullsFulfilled++;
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
      const name = requests.recognized++ === 0 ? firstMeal : replacementMeal;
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
  return { errors, requests };
}

async function uploadPlan(page: Page, meal: string) {
  const file = page.getByTestId("chat-attachment-input");
  await file.setInputFiles({
    name: "day-plan.png",
    mimeType: "image/png",
    buffer: image,
  });
  await page.getByRole("button", { name: "Надіслати", exact: true }).click();
  const card = page.getByTestId("attachment-card").filter({ hasText: meal });
  await expect(card).toBeVisible();
  return card;
}

test("@storage hub chat attaches a day plan, warns on replacement, and displays the saved plan after reload", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { errors, requests } = await mockMealPlanChat(page);
  const initialPull = page.waitForResponse(isPlanPullResponse, {
    timeout: 45_000,
  });
  await gotoWithAbortRetry(page, "/chat");
  await initialPull;
  await waitForInitialSqliteRefresh(page, "nutrition");
  for (const meal of [firstMeal, replacementMeal]) {
    const card = await uploadPlan(page, meal);
    if (meal === replacementMeal) {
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
  await expect(page.getByText(replacementMeal, { exact: true })).toBeVisible({
    timeout: 25_000,
  });
  await expect(page.getByText(firstMeal, { exact: true })).toHaveCount(0);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText(replacementMeal, { exact: true })).toBeVisible({
    timeout: 25_000,
  });
  expect(requests.recognized).toBe(2);
  expect(errors).toEqual([]);
});

test("@storage hub chat warns about replacing the day plan before the first sync pull", async ({
  page,
}) => {
  test.setTimeout(100_000);
  const pullGate = Promise.withResolvers<void>();
  const { errors, requests } = await mockMealPlanChat(page, pullGate.promise);

  try {
    await gotoWithAbortRetry(page, "/chat");
    await waitForInitialSqliteRefresh(page, "nutrition");
    await expect.poll(() => requests.pullsStarted).toBeGreaterThan(0);

    const firstCard = await uploadPlan(page, firstMeal);
    await firstCard
      .getByRole("button", { name: "Записати", exact: true })
      .click();
    await expect(firstCard.getByRole("status")).toHaveText(
      "Записав раціон як план на день у Харчування.",
    );
    expect(requests.pullsFulfilled).toBe(0);

    const replacementCard = await uploadPlan(page, replacementMeal);
    await expect(replacementCard).toContainText(
      "Запис замінить поточний план харчування на день.",
    );
    expect(requests.pullsFulfilled).toBe(0);

    const initialPull = page.waitForResponse(isPlanPullResponse, {
      timeout: 45_000,
    });
    pullGate.resolve();
    await initialPull;

    await gotoWithAbortRetry(page, "/nutrition/menu/plan");
    await expect(page.getByText(firstMeal, { exact: true })).toBeVisible({
      timeout: 25_000,
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByText(firstMeal, { exact: true })).toBeVisible({
      timeout: 25_000,
    });
    await expect(page.getByText(replacementMeal, { exact: true })).toHaveCount(
      0,
    );
    expect(requests.recognized).toBe(2);
    expect(errors).toEqual([]);
  } finally {
    pullGate.resolve();
  }
});
