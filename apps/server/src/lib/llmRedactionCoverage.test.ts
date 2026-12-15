/**
 * Last validated: 2026-07-26
 * Status: Active
 *
 * Гейт покриття маскуванням.
 *
 * AI-CONTEXT: **чесно про силу цього тесту.** Він НЕ перевіряє, що
 * маскування працює — це роблять `llmRedaction.test.ts` і тести
 * конкретних шляхів. Він перевіряє рівно одне: що ніхто не додав нового
 * виходу за периметр, не подивившись у цей список.
 *
 * Це і є справжня причина, чому маскування розсипається в кодових базах.
 * Не тому, що регексп поганий, а тому, що маску ставлять на два шляхи,
 * потім додають шість нових — і кожен окремо виглядає невинно. Реєстр
 * нижче робить таке додавання видимим: новий файл із викликом Anthropic
 * чи Voyage валить цей тест, і автор мусить свідомо вписати рядок.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SERVER_SRC = join(import.meta.dirname, "..");

/**
 * Маркери, за якими впізнаємо вихід за периметр до LLM-провайдера.
 * `anthropicMessages` покриває і non-stream, і stream-варіант.
 *
 * `api.groq.com` і `openrouter.ai` додані 2026-09-16: без них гейт не бачив
 * ДВОХ із чотирьох провайдерів, до яких репо реально ходить, і новий файл,
 * що покликав би їх напряму в обхід `invokeLLM`, проїхав би зеленим. Тобто
 * це була рівно та тиха відмова, проти якої гейт і будувався — «маску
 * поставили на два шляхи, потім додали шість нових». Витоку на момент
 * додавання не було (Groq отримує аудіо), але відсутність маркера — це
 * борг у самому детекторі, а не наслідок того, що зараз чисто.
 */
const EXIT_MARKERS = [
  "api.anthropic.com",
  "api.voyageai.com",
  "api.groq.com",
  "api.elevenlabs.io",
  "tts-rt.soniox.com",
  "openrouter.ai",
  "anthropicMessages(",
  "anthropicMessagesStream(",
];

/**
 * Реєстр відомих виходів. Ключ — шлях від `apps/server/src`, значення —
 * як саме цей шлях замаскований. Рядок `"неможливо"` дозволений і
 * навмисний: він фіксує чесний факт, а не приховує його.
 */
const KNOWN_EXITS: Record<string, string> = {
  "lib/anthropic.ts": "транспорт — маскують ті, хто будує payload",
  // Аудіо, а не текст: маскувати на вході нічим — Whisper отримує сирі
  // байти голосу, у яких немає полів для редакції. Маскується РЕЗУЛЬТАТ —
  // транскрипт іде далі звичайним шляхом через `invokeLLM`, тобто через
  // `maskGenerateOpts` у `lib/llm/provider.ts`.
  // Озвучка відповіді чату: текст іде немаскованим свідомо, бо замасковане
  // число в голосі зробило б відповідь неправдивою. Вихід задекларовано
  // людині (попередження при вмиканні озвучки) і в `llm-subprocessors.md`.
  "lib/elevenlabs.ts":
    "неможливо — текст відповіді озвучується дослівно, вихід задекларовано",
  "lib/openrouterTts.ts":
    "неможливо — текст відповіді озвучується дослівно (Gemini TTS через шлюз), вихід задекларовано; data_collection=deny",
  "lib/sonioxTts.ts":
    "неможливо — текст відповіді озвучується дослівно, вихід задекларовано",
  "lib/groq.ts": "неможливо — аудіо, маскується вже результат",
  "lib/llm/provider.ts": "маскує сам (maskGenerateOpts) для всіх invokeLLM",
  // Не вихід, а будівник промпту: згадка в docstring-у. Лишаємо в
  // реєстрі свідомо — краще один зайвий рядок, ніж послаблений маркер,
  // який перестане ловити справжні виходи.
  "lib/mcc/batchPrompt.ts": "не викликає нічого; промпт іде через invokeLLM",
  "modules/ai-memory/embeddings.ts": "маскує сам (callVoyage)",
  // Маскує `chat.ts` (context / messages / tool_results) і передає готовий
  // payload у два виходи: JSON-шлях із продовженням і стрім першого ходу.
  // Самого виклику моделі в `chat.ts` після С-1 (а) більше немає.
  "modules/chat/chatUpstream.ts": "отримує вже замаскований payload із chat.ts",
  "modules/chat/chatFirstTurnStream.ts":
    "отримує вже замаскований payload із chat.ts",
  "modules/chat/chatStream.ts": "отримує вже замаскований payload із chat.ts",
  // Тіньовий детектор інʼєкцій (Jev через OpenRouter, субпроцесор TypeSafe,
  // погоджений власником за умови ZDR + data_collection=deny). Сам не
  // маскує, бо отримує вже замаскований текст: `prepareToolResults`
  // проганяє `maskMachineText` і усічення ДО `wrapAndScanToolResults`, чий
  // `onScanned` і кличе детектор. Тобто Jev бачить те саме, що модель чату.
  "modules/chat/injectionShadowJev.ts":
    "отримує вже замаскований tool_result із prepareToolResults (maskMachineText + усічення); ZDR, data_collection=deny",
  "modules/chat/toolEval/jev.ts":
    "стенд евалу eval:tools:jev на синтетичних кейсах (toolSelectionCases, injectionCases); реальних даних користувачів не бачить",
  "modules/nutrition/analyze-label.ts":
    "неможливо, фото етикетки упаковки; персональних даних у кадрі не очікується, поля людина звіряє перед збереженням",
  "modules/nutrition/analyze-photo.ts":
    "неможливо — фото; замість маски попередження в UI",
  "modules/nutrition/refine-photo.ts":
    "фото неможливо, замість маски попередження в UI; текст уточнення (відповіді людини) іде через maskUserText",
  "modules/finyk/receipts/visionClient.ts":
    "неможливо — фото чека (receipts/analyze); замість маски бейдж «розпізнано з фото, перевір суми» на review-екрані (той самий патерн, що nutrition analyze-photo.ts)",
  "modules/finyk/import/visionClient.ts":
    "неможливо — фото скріна банкінгу (import/screenshot/analyze, масове ведення Фаза 2а); замість маски той самий бейдж «розпізнано з фото, перевір суми» на bulk-review, що receipts/visionClient.ts",
  "modules/attachments/visionClient.ts":
    "неможливо — фото й скріни, надіслані в чат (chat/attachments/recognize); замість маски попередження про приватність перед першим вкладенням і картка з даними на перевірку перед записом. Зразок CSV/XLSX (table.ts) іде сюди вже під maskMachineText з іменами контрагентів",
  // Не вихід, а докстрінг-згадка `anthropicMessages({allowOpenRouter:true})`
  // для контексту (LLM_RECEIPT_PROVIDER). Той самий випадок, що
  // lib/mcc/batchPrompt.ts вище — лишаємо в реєстрі свідомо.
  "env/aiRoutingEnv.ts":
    "не викликає нічого; docstring-згадка anthropicMessages()",
  // Третій випадок того самого класу: middleware-гейт наявності ключа.
  // Нічого нікуди не шле — `api.anthropic.com` згадано в докстрінгу
  // `requireChatUpstreamKey()`, який пояснює, ЧОМУ під шлюзом
  // Anthropic-ключ не потрібен. Рядок свідомий: послабити маркер, щоб
  // не ловити докстрінги, означало б перестати ловити справжні виходи.
  "http/requireAnthropicKey.ts":
    "не викликає нічого; docstring-згадка api.anthropic.com у requireChatUpstreamKey()",
  // Четвертий випадок того самого класу — і показовий: це РОУТЕР, який лише
  // розставляє middleware. Згадка `anthropicMessages()` у коментарі пояснює,
  // ЧОМУ зорові ендпоінти отримали інший гейт, ніж текстові.
  "routes/nutrition.ts":
    "не викликає нічого; docstring-згадка anthropicMessages() при поясненні розділення гейтів",
};

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "node_modules" || entry === "test") continue;
      walk(full, out);
      continue;
    }
    if (!entry.endsWith(".ts")) continue;
    if (entry.includes(".test.")) continue;
    out.push(full);
  }
  return out;
}

describe("покриття маскуванням перед LLM", () => {
  it("кожен вихід за периметр присутній у реєстрі", () => {
    const found = walk(SERVER_SRC)
      .filter((file) => {
        const src = readFileSync(file, "utf8");
        return EXIT_MARKERS.some((marker) => src.includes(marker));
      })
      .map((file) => file.slice(SERVER_SRC.length + 1).replaceAll("\\", "/"))
      .sort();

    // Порівнюємо саме множини, а не «кожен знайдений є в реєстрі»:
    // інакше видалений шлях назавжди лишався б у реєстрі й тихо
    // перетворював його на архів замість опису дійсності.
    expect(found).toEqual(Object.keys(KNOWN_EXITS).sort());
  });

  it("реєстр не має порожніх пояснень", () => {
    for (const [path, how] of Object.entries(KNOWN_EXITS)) {
      expect(
        how.trim().length,
        `порожнє пояснення для ${path}`,
      ).toBeGreaterThan(0);
    }
  });
});
