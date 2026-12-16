import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
 *
 * Мікрофон тут грає файл: 0.3 с тиші, тон до третьої секунди, далі тиша.
 * Так запис має «мову» і паузу після неї, і видно, що він завершується
 * сам, без другого тапу.
 */

const SPEECH_END_SEC = 3;

function fakeSpeechWav(): string {
  const rate = 16_000;
  const samples = rate * 8;
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) {
    const t = i / rate;
    const voiced = t >= 0.3 && t < SPEECH_END_SEC;
    const v = voiced ? Math.sin(2 * Math.PI * 220 * t) * 0.3 : 0;
    data.writeInt16LE(Math.round(v * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  const file = join(mkdtempSync(join(tmpdir(), "voice-e2e-")), "speech.wav");
  writeFileSync(file, Buffer.concat([header, data]));
  return file;
}

const FAKE_MIC_FILE = fakeSpeechWav();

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
      `--use-file-for-fake-audio-capture=${FAKE_MIC_FILE}%noloop`,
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
    // Другого тапу немає: підказка каже, що запис іде, індикатор показує,
    // що голос чути, а після паузи запис завершується сам.
    const status = page.locator("[data-voice-phase]");
    await expect(status).toHaveText("Слухаю. Договориш, зупинюсь сам.");
    await expect(page.locator("[data-voice-level]")).not.toHaveAttribute(
      "data-voice-level",
      "0",
    );
    await page.screenshot({ path: test.info().outputPath("listening.png") });
    await expect(status).toBeHidden({ timeout: 8_000 });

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
    // Ручна зупинка посеред мови лишається робочою.
    const stop = page.getByRole("button", { name: "Зупинити запис" });
    await expect(stop).toBeVisible();
    await expect(
      page.getByText("Слухаю. Договориш, зупинюсь сам."),
    ).toBeVisible();
    // Стовпчики гучності в чаті показують, що голос чути.
    await expect(page.locator("[data-voice-level]")).not.toHaveAttribute(
      "data-voice-level",
      "0",
    );
    await page.screenshot({
      path: test.info().outputPath("chat-listening.png"),
    });
    await stop.click();

    await expect(page.getByText(transcript)).toBeVisible({ timeout: 10_000 });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.module).toBe("hub");
    expect(await webSpeechStarts(page)).toBe(0);
  });

  test("чат: відповідь на голосове звучить природним голосом через /api/speech", async ({
    page,
  }) => {
    const reply =
      "За тиждень ти витратив 1 250 грн, це на 12,5% менше, ніж минулого. Найбільше пішло на продукти та кафе.";
    test.setTimeout(90_000);
    await boot(page, "скільки я витратив цього тижня");
    // Обидва тумблери ввімкнені: озвучка відповідей на голосові і природний
    // голос (його людина вмикає через попередження в налаштуваннях).
    await page.addInitScript(() => {
      localStorage.setItem(
        "hub_prefs_v1",
        JSON.stringify({ voiceReplyTts: true, cloudVoice: true }),
      );
    });
    await page.context().route(/\/api\/(v\d+\/)?chat$/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ text: reply }),
      });
    });
    const speechTexts: string[] = [];
    await page.context().route(/\/api\/(v\d+\/)?speech$/, async (route) => {
      const body = route.request().postDataJSON() as { text: string };
      speechTexts.push(body.text);
      // Справжній сервер віддає mp3; тут той самий WAV, що грає мікрофон
      // (тон до третьої секунди), щоб відтворення тривало помітний час.
      await route.fulfill({
        status: 200,
        contentType: "audio/wav",
        body: readFileSync(FAKE_MIC_FILE),
      });
    });

    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page
      .getByRole("button", { name: "Відкрити Сержанта" })
      .first()
      .click();
    await page.getByRole("button", { name: "Голосовий ввід" }).click();
    // Зупиняємо, коли мікрофон уже чує голос: коротший запис відкидається.
    await expect(page.locator("[data-voice-level]")).not.toHaveAttribute(
      "data-voice-level",
      "0",
    );
    await page.getByRole("button", { name: "Зупинити запис" }).click();

    await expect(
      page.getByRole("paragraph").filter({ hasText: reply }),
    ).toBeVisible({
      timeout: 15_000,
    });
    // Кнопка «зупинити озвучення» зʼявляється, лише коли аудіо справді грає.
    const stopSpeech = page.getByRole("button", { name: "Зупинити озвучення" });
    await expect(stopSpeech).toBeVisible({ timeout: 10_000 });
    // Числа йдуть словами, а текст частинами по реченнях: друга частина
    // запитується наперед, поки грає перша.
    expect(speechTexts).toEqual([
      "За тиждень ти витратив 1250 гривень, це на 12 цілих 5 десятих відсотка менше, ніж минулого.",
      "Найбільше пішло на продукти та кафе.",
    ]);
    await page.screenshot({
      path: test.info().outputPath("chat-speaking.png"),
    });

    // Після кінця обох частин (по 8 с кожна) на місці кнопки знову мікрофон.
    await expect(
      page.getByRole("button", { name: "Голосовий ввід" }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(stopSpeech).toBeHidden();
  });

  test("комора: надиктована назва лягає в поле без крапки Whisper", async ({
    page,
  }) => {
    const calls = await boot(page, "Молоко.");
    await page.goto("/nutrition/pantry", { waitUntil: "domcontentloaded" });
    const name = page.getByPlaceholder("Продукт", { exact: true });
    await name.waitFor({ state: "visible", timeout: 15_000 });

    await page.getByRole("button", { name: "Надиктувати продукт" }).click();
    await expect(
      page.getByRole("button", { name: "Зупинити запис" }),
    ).toBeVisible();

    await expect(name).toHaveValue("Молоко", { timeout: 10_000 });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.module).toBe("nutrition");
    expect(await webSpeechStarts(page)).toBe(0);
    await page.screenshot({ path: test.info().outputPath("pantry-voice.png") });
  });
});
