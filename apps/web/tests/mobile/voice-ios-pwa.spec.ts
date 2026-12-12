import { expect, test, type Page } from "@playwright/test";

import { getWorld, QA_USER } from "../fixtures/worlds";
import { installWorld } from "../utils/scenario";
import { seedFTUX } from "../utils/seedFTUX";

/**
 * Голос у режимі «iPhone з домашнього екрана». Там `webkitSpeechRecognition`
 * існує, але мовчить (WebKit 185448), тож єдиний робочий шлях це запис
 * аудіо і `/api/transcribe`. Тест тримає дві речі: форма витрати і чат
 * обидва йдуть у `/api/transcribe`, і жоден не чіпає Web Speech.
 *
 * Це емуляція в Chromium (UA iPhone, `navigator.standalone`, фейковий
 * мікрофон), а не WebKit: кодек запису тут WebM/Opus, на справжньому
 * iPhone буде MP4/AAC. Живий прогін на пристрої цей тест не заміняє.
 * Потребує білда з `VITE_ENABLE_VOICE_INPUT=1` (див. конфіг лейну).
 */

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

test.use({
  userAgent: IPHONE_UA,
  viewport: { width: 393, height: 852 },
  isMobile: true,
  hasTouch: true,
  launchOptions: {
    ...(process.env["PW_CHROMIUM_PATH"]
      ? { executablePath: process.env["PW_CHROMIUM_PATH"] }
      : {}),
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
    ],
  },
});

type SpyWindow = Window & {
  __srStarts?: number;
  webkitSpeechRecognition?: { prototype: { start: () => void } };
};

interface TranscribeCall {
  readonly contentType: string | undefined;
  readonly bytes: number;
  readonly module: string | null;
  readonly language: string | null;
}

async function boot(page: Page, transcript: string) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", { get: () => true });
    const w = window as SpyWindow;
    w.__srStarts = 0;
    const SR = w.webkitSpeechRecognition;
    if (SR) {
      SR.prototype.start = function start() {
        w.__srStarts = (w.__srStarts ?? 0) + 1;
      };
    }
  });
  await installWorld(page, { ...getWorld("empty"), user: QA_USER });
  await seedFTUX(page, "post-ftux");

  const calls: TranscribeCall[] = [];
  // Реєструється після `installWorld`: пізніший роут Playwright бере першим.
  await page.context().route(/\/api\/(v\d+\/)?transcribe/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    calls.push({
      contentType: request.headers()["content-type"],
      bytes: request.postDataBuffer()?.length ?? 0,
      module: url.searchParams.get("module"),
      language: url.searchParams.get("language"),
    });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        text: transcript,
        durationSec: 2,
        model: "whisper-large-v3-turbo",
      }),
    });
  });
  return calls;
}

async function webSpeechStarts(page: Page): Promise<number> {
  return page.evaluate(() => (window as SpyWindow).__srStarts ?? 0);
}

test.describe("голос в iOS standalone-PWA", () => {
  test("форма витрати: надиктоване стає сумою і назвою", async ({ page }) => {
    const calls = await boot(page, "кава шістдесят гривень");
    await page.goto("/finyk", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Додати", exact: true }).click();
    await page.getByRole("button", { name: /Вручну/ }).click();

    await page.getByRole("button", { name: "Сказати голосом" }).click();
    const stop = page.getByRole("button", { name: "Зупинити запис" });
    await expect(stop).toBeVisible();
    await page.waitForTimeout(1500);
    await stop.click();

    // Чип підтвердження застосовує текст сам за 3 секунди.
    await expect(page.locator('input[name="amount"]')).toHaveValue("60", {
      timeout: 10_000,
    });
    await expect(page.locator('input[name="description"]')).toHaveValue("Кава");

    expect(calls).toHaveLength(1);
    expect(calls[0]?.contentType).toMatch(/^audio\//);
    expect(calls[0]?.bytes).toBeGreaterThan(1000);
    expect(calls[0]?.module).toBe("finyk");
    expect(calls[0]?.language).toBe("uk");
    expect(await webSpeechStarts(page)).toBe(0);
  });

  test("чат: мікрофон іде в /api/transcribe, не у Web Speech", async ({
    page,
  }) => {
    const transcript = "скільки я витратив цього тижня";
    const calls = await boot(page, transcript);
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page
      .getByRole("button", { name: "Відкрити Сержанта" })
      .first()
      .click();

    await page.getByRole("button", { name: "Голосовий ввід" }).click();
    const stop = page.getByRole("button", { name: "Зупинити запис" });
    await expect(stop).toBeVisible();
    await page.waitForTimeout(1500);
    await stop.click();

    await expect(page.getByText(transcript)).toBeVisible({ timeout: 10_000 });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.module).toBe("hub");
    expect(await webSpeechStarts(page)).toBe(0);
  });

  test("комора: надиктована назва лягає в поле без крапки Whisper", async ({
    page,
  }) => {
    const calls = await boot(page, "Молоко.");
    await page.goto("/nutrition/pantry", { waitUntil: "domcontentloaded" });
    const name = page.getByPlaceholder("Продукт", { exact: true });
    await name.waitFor({ state: "visible", timeout: 15_000 });

    await page.getByRole("button", { name: "Надиктувати продукт" }).click();
    const stop = page.getByRole("button", { name: "Зупинити запис" });
    await expect(stop).toBeVisible();
    await page.waitForTimeout(1500);
    await stop.click();

    await expect(name).toHaveValue("Молоко", { timeout: 10_000 });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.module).toBe("nutrition");
    expect(await webSpeechStarts(page)).toBe(0);
    await page.screenshot({ path: test.info().outputPath("pantry-voice.png") });
  });
});
