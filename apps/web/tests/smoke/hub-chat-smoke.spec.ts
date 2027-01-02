import { expect } from "@playwright/test";
import type { AttachmentTableResponse } from "@sergeant/shared";

import { seedFTUX } from "../utils/seedFTUX";
import { collectPageErrors } from "./smokeHelpers";
import { test } from "./storageContext";

/**
 * Module smoke — Hub chat (the dedicated `/chat` route).
 *
 * S10-X1: cold-load mount + quick-action chip → composer prefilled.
 * Audit `2026-05-13-testing-devx-roast.md` §P1-3.
 */

test("@critical hub-chat: cold-load mounts the /chat assistant surface", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux");
  const errors = await collectPageErrors(page);

  await page.goto("/chat", { waitUntil: "domcontentloaded" });

  const chatRegion = page
    .getByRole("region")
    .filter({ has: page.locator("#hub-chat-title") });
  await expect(chatRegion).toBeVisible({ timeout: 10_000 });
  await expect(page.locator("#hub-chat-title")).toHaveText("Сержант");

  const input = page.getByLabel("Повідомлення Сержанту");
  await expect(input).toBeVisible();
  await expect(input).toHaveValue("");

  // Exercise the composer prefill path through a quick-action chip.
  await page.getByTestId("chat-quick-action-create_transaction").click();
  await expect(input).toHaveValue("Додай витрату: ");

  expect(errors, "Uncaught page errors on /chat cold load").toEqual([]);
});

test("@critical hub-chat: chat API failure renders a retryable assistant message", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux");
  const errors = await collectPageErrors(page);

  await page.goto("/chat", { waitUntil: "domcontentloaded" });

  const chatRegion = page
    .getByRole("region")
    .filter({ has: page.locator("#hub-chat-title") });
  await expect(chatRegion).toBeVisible({ timeout: 10_000 });

  const input = page.getByLabel("Повідомлення Сержанту");
  await input.fill("Production readiness degraded-chat smoke ping.");

  const chatResponse = page.waitForResponse(
    (response) => {
      const url = new URL(response.url());
      return (
        url.pathname.endsWith("/chat") && response.request().method() === "POST"
      );
    },
    { timeout: 30_000 },
  );

  await page.getByRole("button", { name: "Надіслати" }).click();

  const response = await chatResponse;
  expect(response.status(), "POST /api/chat degraded status").toBe(503);
  await expect(chatRegion).toContainText(/Помилка|сервер|AI|503/i, {
    timeout: 15_000,
  });
  await expect(input).toBeEnabled({ timeout: 10_000 });

  expect(errors, "Uncaught page errors on degraded /chat send").toEqual([]);
});

test("@critical hub-chat: an interrupted stream keeps its text and retries the question", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux");
  const errors = await collectPageErrors(page);
  const question = "Скільки я витратив цього тижня?";
  const partial = "Порахував витрати за тиждень.";
  const answer = "Цього тижня ти витратив 960 грн.";
  const turns: Array<{
    stream: boolean;
    messages: Array<{ content: unknown }>;
  }> = [];

  await page.context().route(
    (url) => /^\/api\/(?:v\d+\/)?chat$/.test(url.pathname),
    async (route) => {
      const request = route.request();
      if (request.method() !== "POST") {
        await route.fallback();
        return;
      }
      turns.push(request.postDataJSON() as (typeof turns)[number]);
      const origin = request.headers()["origin"];
      await route.fulfill({
        contentType: "text/event-stream",
        headers: origin
          ? {
              "access-control-allow-origin": origin,
              "access-control-allow-credentials": "true",
            }
          : {},
        body:
          (turns.length === 1
            ? [{ t: partial }, { err: "Сержант тимчасово недоступний" }]
            : [{ t: answer }, { final: { text: answer } }]
          )
            .map((frame) => `data: ${JSON.stringify(frame)}\n\n`)
            .join("") + "data: [DONE]\n\n",
      });
    },
  );

  await page.goto("/chat", { waitUntil: "domcontentloaded" });
  const input = page.getByLabel("Повідомлення Сержанту");
  await input.fill(question);
  await page.getByRole("button", { name: "Надіслати" }).click();

  const replyText = page
    .getByRole("region", { name: "Сержант" })
    .getByRole("paragraph");
  await expect(replyText.filter({ hasText: partial })).toBeVisible();
  await expect(
    page.getByText("Відповідь обірвалась.", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Ще раз", exact: true }).click();
  await expect(replyText.filter({ hasText: answer })).toBeVisible();
  await expect(input).toBeEnabled();

  expect(turns).toHaveLength(2);
  expect(turns.map(({ stream }) => stream)).toEqual([true, true]);
  expect(turns.map(({ messages }) => messages.at(-1)?.content)).toEqual([
    question,
    question,
  ]);
  expect(turns[1]?.messages.map(({ content }) => content)).not.toContain(
    partial,
  );
  expect(errors).toEqual([]);
});

test("hub-chat: recovers after a malformed successful JSON reply", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux");
  const errors = await collectPageErrors(page);
  let sends = 0;
  await page.context().route(
    (url) => /^\/api\/(?:v\d+\/)?chat$/.test(url.pathname),
    async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      sends++;
      if (sends === 1) {
        await route.fulfill({ contentType: "application/json", body: "[]" });
        return;
      }
      await route.fulfill({ json: { text: "Запит оброблено після збою." } });
    },
  );
  await page.goto("/chat", { waitUntil: "domcontentloaded" });
  const input = page.getByLabel("Повідомлення Сержанту");
  const send = page.getByRole("button", { name: "Надіслати" });
  const chat = page.getByRole("region", { name: "Сержант" });
  await input.fill("Перше тестове питання.");
  await send.click();
  await expect(chat.getByRole("alert")).toBeVisible();
  await expect(input).toBeEnabled();
  await input.fill("Друге тестове питання.");
  await send.click();
  await expect(chat).toContainText("Запит оброблено після збою.");
  expect(sends).toBe(2);
  expect(errors).toEqual([]);
});

test("hub-chat: synthesis closes before its terminal frame", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux");
  const errors = await collectPageErrors(page);
  const partial = "Почав перевіряти витрати.";
  const tool = {
    id: "synthesis-smoke",
    name: "find_transaction",
    input: { query: "Тестова операція, якої немає" },
  };
  const turns: Array<{ tool_results?: unknown }> = [];

  await page.context().route(
    (url) => /^\/api\/(?:v\d+\/)?chat$/.test(url.pathname),
    async (route) => {
      const request = route.request();
      if (request.method() !== "POST") {
        await route.fallback();
        return;
      }
      const payload = request.postDataJSON() as (typeof turns)[number];
      turns.push(payload);
      const initial = payload.tool_results === undefined;
      const frame = initial
        ? {
            final: {
              tool_calls: [tool],
              tool_calls_raw: [{ type: "tool_use", ...tool }],
            },
          }
        : { t: partial };
      const origin = request.headers()["origin"];
      await route.fulfill({
        contentType: "text/event-stream",
        headers: origin
          ? {
              "access-control-allow-origin": origin,
              "access-control-allow-credentials": "true",
            }
          : {},
        body:
          `data: ${JSON.stringify(frame)}\n\n` +
          (initial ? "data: [DONE]\n\n" : ""),
      });
    },
  );

  await page.goto("/chat", { waitUntil: "domcontentloaded" });
  const input = page.getByLabel("Повідомлення Сержанту");
  await input.fill("Знайди тестову операцію у витратах.");
  await page.getByRole("button", { name: "Надіслати" }).click();

  const chat = page.getByRole("region", { name: "Сержант" });
  const reply = chat.getByRole("alert").filter({ hasText: partial });
  await expect(reply).toBeVisible();
  await expect(reply).toContainText("Відповідь обірвалась. Спробуй ще раз.");
  await expect(input).toBeEnabled();
  expect(turns).toHaveLength(2);
  expect(turns[1]?.tool_results).toEqual([
    expect.objectContaining({ tool_use_id: tool.id }),
  ]);
  expect(errors).toEqual([]);
});

test("hub-chat: reviews and saves an imported workout table", async ({
  page,
}) => {
  await seedFTUX(page, "post-ftux");
  const errors = await collectPageErrors(page);
  const table: AttachmentTableResponse = {
    source: "strong",
    header: ["Date", "Exercise Name", "Weight", "Reps"],
    rows: [
      ["2023-06-02 18:00:00", "Bench Press (Barbell)", "2.5", "5"],
      ["2023-06-03 18:00:00", "Bench Press (Barbell)", "22.5", "8"],
    ],
    mapping: {
      columns: {
        date: 0,
        exercise: 1,
        weight: 2,
        reps: 3,
        setOrder: null,
        workoutName: null,
        duration: null,
        distance: null,
        seconds: null,
        rpe: null,
      },
      weightUnit: "kg",
      distanceUnit: "m",
      dateOrder: "ymd",
      durationUnit: "text",
    },
  };

  await page.context().route(
    (url) => /^\/api\/(?:v\d+\/)?me\/preferences$/.test(url.pathname),
    async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: { ...(await response.json()), healthDataConsent: true },
      });
    },
  );
  await page.context().route(
    (url) => /^\/api\/(?:v\d+\/)?chat\/attachments\/table$/.test(url.pathname),
    async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await route.fulfill({ json: table });
    },
  );

  await page.goto("/chat", { waitUntil: "domcontentloaded" });
  await page.getByTestId("chat-attachment-input").setInputFiles({
    name: "workout-review.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [table.header, ...table.rows].map((row) => row.join(",")).join("\n"),
    ),
  });
  await page.getByRole("button", { name: "Надіслати" }).click();

  const card = page.getByTestId("attachment-card").filter({
    hasText: "Таблиця тренувань",
  });
  await expect(card).toContainText("Тренувань: 2, підходів: 2");
  await card.getByRole("button", { name: "Переглянути" }).click();

  const review = page.getByRole("dialog", { name: "Перевір перед записом" });
  const units = review.getByRole("combobox", { name: "Вага в таблиці" });
  const exercise = review.getByRole("combobox", {
    name: "Вправа для «Bench Press (Barbell)»",
  });
  await expect(units).toHaveValue("kg");
  await units.selectOption("lb");
  await expect(units).toHaveValue("lb");
  await exercise.selectOption("squat_barbell");
  await units.selectOption("kg");
  await expect(exercise).toHaveValue("squat_barbell");
  await exercise.selectOption({
    label: "Створити нову: Bench Press (Barbell)",
  });
  await expect(exercise.locator("option:checked")).toHaveText(
    "Створити нову: Bench Press (Barbell)",
  );
  await page.keyboard.press("Escape");
  await expect(review).toBeHidden();

  await card.getByRole("button", { name: "Записати", exact: true }).click();
  await expect(card.getByRole("status")).toHaveText(
    "Записав у Фізрук тренувань: 2.",
  );
  expect(errors).toEqual([]);
});
