// Status: Active. Synthetic HubChat tool round-trip and module write.
import { expect, test, type Page } from "@playwright/test";

import { getWorld, QA_USER } from "../fixtures/worlds";
import { seedFTUX } from "../utils/seedFTUX";
import { installWorld } from "../utils/scenario";
import { signUp } from "../utils/liveJourneyHelpers";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
});

const EXPENSE_DESCRIPTION = "QA synthetic chat expense";
const USER_PROMPT = "Запиши витрату 123,45 грн за тестову каву.";
const SYNTHESIS = "Записав витрату 123,45 грн за тестову каву.";
const TOOL_ID = "tool_e2e_chat_expense";
const EXPENSE_ID = "e2e-chat-action-expense";

async function mockApi(page: Page): Promise<void> {
  await installWorld(page, { ...getWorld("empty"), user: QA_USER });
}

function kyivDayKey(): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Kyiv",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  if (!year || !month || !day) throw new Error("Could not derive Kyiv day key");
  return `${year}-${month}-${day}`;
}

test("chat tool call creates a Finyk record visible after reload", async ({
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Local preview URL is required");
  const previewOrigin = new URL(baseURL).origin;
  if (new URL(previewOrigin).hostname !== "127.0.0.1") {
    throw new Error("Local preview required");
  }

  // Тільки одноразовий локальний стенд. У цьому режимі створюється акаунт.
  const live = process.env["QA_CHAT_LOCAL_DB"] === "1";
  const delayedBack = process.env["QA_HOLD_BACK"] === "1";
  if (live && previewOrigin !== "http://127.0.0.1:4174") {
    throw new Error("Expected isolated local QA preview");
  }
  if (!live) await mockApi(page);

  const blockedExternal: string[] = [];
  const chatRequests: Record<string, unknown>[] = [];
  const expenseRequests: Record<string, unknown>[] = [];
  const recordedDay = kyivDayKey();

  await page.context().route("**/*", async (route) => {
    const requestUrl = new URL(route.request().url());
    const isPreview = requestUrl.origin === previewOrigin;
    const isLocalApi = requestUrl.origin === "http://127.0.0.1:3000";

    if (!isPreview && !isLocalApi) {
      blockedExternal.push(requestUrl.origin);
      await route.abort();
      return;
    }

    if (
      !live &&
      requestUrl.pathname === "/api/v2/sync/pull" &&
      route.request().method() === "GET"
    ) {
      await route.fulfill({ json: { ops: [], next_cursor: null } });
      return;
    }
    if (!live && requestUrl.pathname.endsWith("/chat/usage")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ plan: "free", limit: 5, remaining: 5 }),
      });
      return;
    }

    if (
      requestUrl.pathname.endsWith("/chat") &&
      route.request().method() === "POST"
    ) {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      chatRequests.push(body);

      if (chatRequests.length === 1) {
        const toolCall = {
          id: TOOL_ID,
          name: "create_transaction",
          input: {
            amount: 123.45,
            type: "expense",
            category: "restaurant",
            description: EXPENSE_DESCRIPTION,
            date: recordedDay,
          },
        };
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            text: null,
            tool_calls: [toolCall],
            tool_calls_raw: [{ type: "tool_use", ...toolCall }],
            round_trip_ticket: "8e6326b9-28f6-41c0-8b18-a3241c5629b3",
          }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ text: SYNTHESIS }),
      });
      return;
    }

    if (
      requestUrl.pathname.endsWith("/finyk/manual-expenses") &&
      route.request().method() === "POST"
    ) {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      expenseRequests.push(body);
      if (live) return route.continue();
      const timestamp = `${recordedDay}T12:00:00.000Z`;
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          expense: {
            id: EXPENSE_ID,
            amountKopiykas: 12_345,
            category: "restaurant",
            date: recordedDay,
            note: EXPENSE_DESCRIPTION,
            createdAt: timestamp,
            updatedAt: timestamp,
          },
        }),
      });
      return;
    }

    await route.fallback();
  });

  await seedFTUX(page, "post-ftux");
  if (live) {
    await signUp(page, "QA Chat", `qa.chat.${crypto.randomUUID()}@test.local`);
  }
  await page.goto("/chat", { waitUntil: "domcontentloaded" });
  if (delayedBack) {
    // Відтворити тап після виклику history.back(), але до доставки POP.
    await page.evaluate(() => {
      const back = history.back.bind(history);
      history.back = () => {
        history.back = back;
        document.documentElement.dataset.backRequested = "true";
        document.addEventListener("click", () => back(), { once: true });
      };
    });
  }

  const chatRegion = page
    .getByRole("region")
    .filter({ has: page.locator("#hub-chat-title") });
  await expect(chatRegion).toBeVisible();

  const composer = page.getByLabel("Повідомлення Сержанту");
  await composer.fill(USER_PROMPT);
  await page.getByRole("button", { name: "Надіслати" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Підтверди дію" });
  await expect(confirm).toContainText("Записати витрату або дохід");
  expect(expenseRequests).toHaveLength(0);
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/finyk/manual-expenses"),
  );
  await confirm.getByRole("button", { name: "Виконати" }).click();
  expect((await created).ok()).toBe(true);
  await expect(
    page.getByRole("paragraph").filter({ hasText: SYNTHESIS }),
  ).toBeVisible({ timeout: 20_000 });

  expect(chatRequests).toHaveLength(2);
  expect(chatRequests[0]?.["messages"]).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ role: "user", content: USER_PROMPT }),
    ]),
  );
  const synthesisRequest = chatRequests[1];
  expect(synthesisRequest?.["tool_results"]).toEqual([
    expect.objectContaining({
      tool_use_id: TOOL_ID,
      content: expect.stringContaining("Витрату 123,45 грн"),
    }),
  ]);
  expect(expenseRequests).toEqual([
    expect.objectContaining({
      amount: 12_345,
      category: "restaurant",
      note: EXPENSE_DESCRIPTION,
      date: recordedDay,
    }),
  ]);
  expect(blockedExternal).toEqual([]);

  const link = page.getByRole("link", { name: "Фінік", exact: true });
  if (delayedBack) {
    await expect(page.locator("html")).toHaveAttribute(
      "data-back-requested",
      "true",
    );
  }
  if (test.info().project.use.hasTouch) await link.tap();
  else await link.click();
  await expect(page).toHaveURL(/\/finyk(?:[/?#]|$)/, { timeout: 3500 });
  await expect(
    page.getByTestId("module-header-title").filter({ hasText: "Фінік" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Операції", exact: true }).click();
  await expect(
    page.getByText(EXPENSE_DESCRIPTION, { exact: true }),
  ).toBeVisible({
    timeout: 20_000,
  });

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    page.getByText(EXPENSE_DESCRIPTION, { exact: true }),
  ).toBeVisible({
    timeout: 20_000,
  });
});
