import { z } from "zod";
import { SPEECH_PROVIDER_IDS } from "@sergeant/shared";

import { aiRoutingEnvShape } from "./aiRoutingEnv.js";
import {
  CHAT_VIA_OPENROUTER_DEFAULT,
  COACH_TIER_MODEL_DEFAULT,
  defaultChatModel,
} from "./chatModels.js";
import { parseKeyRing } from "../lib/keyRing.js";
// Хелпери винесені в `./envHelpers.js` цією гілкою; main паралельно
// забрав LLM_*-ключі у `aiRoutingEnvShape` (PR #634), тож
// `llmProviderEnum` тут більше не потрібен — `aiRoutingEnv.ts` тримає
// власну копію.
import {
  boolFromEnv,
  coerceInt,
  enumBoolFromEnv,
  intFromEnv,
  founderIdsFromEnv,
  jsonRecordOfNonNegIntFromEnv,
  optionalIsoInstantFromEnv,
  optionalStrictBoolFromEnv,
  optionalSecretFromEnv,
  optionalUrl,
  strictBoolFromEnv,
  stringWithDefault,
} from "./envHelpers.js";
import { aiMemoryEnvShape } from "./aiMemoryEnv.js";
import { costBudgetEnvShape } from "./costBudgetEnv.js";
import { pgEnvShape } from "./pgEnv.js";
import { syncEnvShape } from "./syncEnv.js";
import { telegramEnvShape } from "./telegramEnv.js";
import { checkWebhookHmacPosture } from "./webhookHmacStartup.js";

const envSchema = z.object({
  ...aiRoutingEnvShape,

  NODE_ENV: z
    .enum(["production", "development", "test"])
    .default("development"),

  APP_ENV: z.string().optional(),

  PORT: coerceInt.default(3000),

  TRUST_PROXY: z.string().optional(),

  /**
   * Спільний секрет підпису IP клієнта між Vercel Edge Middleware
   * (`apps/web/middleware.ts`) і сервером (rel-03). Опційний: без нього
   * (на будь-якому з боків) `x-sergeant-client-ip` ігнорується і IP береться
   * з `req.ip`, як і раніше. Порожній рядок = не задано. Мін. 32 символи
   * (`openssl rand -hex 32`). Той самий рядок — у Vercel web-проєкті.
   */
  SERGEANT_CLIENT_IP_SECRET: optionalSecretFromEnv(32),

  REQUEST_TIMEOUT_MS: intFromEnv(120_000),

  COMPRESSION_ENABLED: boolFromEnv(true),

  ...pgEnvShape,

  REDIS_URL: stringWithDefault(""),

  REDIS_MAX_RETRIES: intFromEnv(10),

  REDIS_RECONNECT_DELAY_MS: intFromEnv(100),

  REDIS_MAX_RECONNECT_DELAY_MS: intFromEnv(3_000),

  RATE_LIMIT_FAIL_CLOSED_AUTH: z
    .enum(["true", "false", "1", "0", ""])
    .default("true")
    .transform((v) => v === "" || v === "true" || v === "1"),

  BETTER_AUTH_URL: z.string().url().optional(),
  BETTER_AUTH_SECRET: z.string().optional(),

  /**
   * Origin веб-застосунку (Vercel у проді, Vite локально). Використовується
   * як `callbackURL` у транзакційних листах Better Auth — куди повертається
   * користувач після кліку «Підтвердити email».
   *
   * Окремий від `BETTER_AUTH_URL`: фронт і API живуть на різних хостах
   * (Vercel ↔ Coolify), а API не роздає SPA (`config.servesFrontend === false`),
   * тож редирект на API-домен дає 404.
   *
   * Необовʼязковий: без нього `getWebAppOrigin()` бере перший http(s)-запис
   * із `ALLOWED_ORIGINS` — у проді там уже стоїть домен Vercel. Задавай явно
   * лише тоді, коли перший allowed-origin не є основним доменом застосунку.
   * Значення автоматично потрапляє у `trustedOrigins` (див. `auth.ts`).
   */
  WEB_APP_URL: z.string().url().optional(),

  BETTER_AUTH_CROSS_SITE_COOKIES: z.string().optional(),

  BETTER_AUTH_TOKEN_ENC_KEY: z.string().optional(),

  BETTER_AUTH_TOKEN_ENC_KEYS: z.string().optional(),

  BETTER_AUTH_TOKEN_ENC_KEY_CURRENT_VERSION: z.string().optional(),
  MIN_PASSWORD_LENGTH: coerceInt.positive().default(10),

  MAX_PASSWORD_LENGTH: coerceInt.positive().max(256).default(256),

  REQUIRE_EMAIL_VERIFICATION: enumBoolFromEnv(),

  /**
   * sec-46 / priv-29: з цього моменту нові акаунти email+пароль входять
   * лише після підтвердження адреси, а реєстрація відповідає нейтрально
   * («перевір пошту») і для нової, і для зайнятої адреси. Акаунти, створені
   * раніше, входять як і досі. Не задано = вимкнено. Формат і поведінку
   * описують `env-vars.md` і `auth/emailVerificationGate.ts`.
   */
  EMAIL_VERIFICATION_REQUIRED_FROM: optionalIsoInstantFromEnv(
    "EMAIL_VERIFICATION_REQUIRED_FROM",
  ),

  /**
   * sec-08 (аудит 2026-10-01): вмикає Better Auth `expo()` плагін
   * (анонімний `GET /api/auth/expo-authorization-proxy` + origin-override з
   * `expo-origin`). Мобільний RN-контур на паузі (ADR-0094), тож у production
   * без явного значення плагін ВИМКНЕНО; у dev/test без значення — увімкнено,
   * щоб `apps/mobile` працював локально. `undefined` = «не задано», рішення
   * приймає `auth.ts` за `NODE_ENV`. `bearer()` від цього прапорця не залежить
   * (його використовує Capacitor-shell). Реєстр: feature-flags.md § 3.2.
   */
  AUTH_EXPO_PLUGIN_ENABLED: optionalStrictBoolFromEnv(),

  ALLOWED_ORIGINS: z.string().optional(),

  ALLOWED_ORIGIN_REGEX: z.string().optional(),

  GIT_SHA: z.string().optional(),

  // Coolify підставляє SOURCE_COMMIT (build-arg при «Include Source Commit in
  // Build» і/або runtime env). Fallback після GIT_SHA — див. buildIdHeader.ts.
  SOURCE_COMMIT: z.string().optional(),

  GIT_COMMIT: z.string().optional(),

  VERCEL_GIT_COMMIT_SHA: z.string().optional(),

  GITHUB_SHA: z.string().optional(),

  npm_package_version: z.string().optional(),

  ANTHROPIC_API_KEY: stringWithDefault(""),

  CHAT_MODEL_FIRST_TURN: stringWithDefault(defaultChatModel("firstTurn")),

  CHAT_MODEL_SYNTHESIS: stringWithDefault(defaultChatModel("synthesis")),

  // Транспорт чату: `true` (дефолт з 2026-08-05) — шлюз OpenRouter, `false` —
  // прямий Anthropic. Лише `/api/chat`. Виміри й умова відкату — в
  // `env/chatModels.ts`; без `OPENROUTER_API_KEY` прапорець не діє.
  //
  // Дефолт береться з `CHAT_VIA_OPENROUTER_DEFAULT`, а не з літерала: цю ж
  // константу читає ран-таймний `chatViaOpenRouter()`, і коли число стояло
  // тут окремо, воно розійшлося з ран-таймом (схема ON, ран-тайм OFF).
  CHAT_VIA_OPENROUTER: boolFromEnv(CHAT_VIA_OPENROUTER_DEFAULT),

  CHAT_STRICT_TOOLS: boolFromEnv(true),

  CHAT_TOOL_SEARCH: boolFromEnv(true),

  /**
   * Слати на турі синтезу лише ті tool-визначення, які згадані у
   * відтвореному `tool_calls_raw`, замість усього реєстру.
   *
   * Діє лише там, де tool search недоступний (шлюз OpenRouter) — на Anthropic
   * payload лишається старим, щоб не фрагментувати спільний prompt-cache.
   * Обґрунтування й вимір — у `chat/promptCache.ts::buildSynthesisToolsPayload`.
   * `false` — миттєвий відкат без редеплою.
   */
  CHAT_SYNTHESIS_TRIM_TOOLS: boolFromEnv(true),

  /**
   * Тіньовий Jev-детектор інʼєкцій у `tool_result` (`chat/injectionShadowJev.ts`):
   * лише метрика, нічого не блокує. Без `OPENROUTER_API_KEY` не діє.
   * Вимкнений за замовчуванням з 2026-10-19 (аудит приватності `priv-10`):
   * TypeSafe, що отримує кожен `tool_result`, ще не названий у політиці
   * приватності (`AI_PROCESSORS`) і в `llm-subprocessors.md`, а політика
   * обіцяє повідомляти про нового субпроцесора за 30 днів. Вмикати
   * `CHAT_INJECTION_JEV_SHADOW=true` лише після публікації власником
   * оновленого переліку субпроцесорів і повідомлення.
   * Умова зняття - `docs/work/specs/planning/jev-injection-shadow.md`.
   */
  CHAT_INJECTION_JEV_SHADOW: boolFromEnv(false),

  /**
   * Верифікація чисел у відповідях чату (ADR-0097, `chat/numberVerify/`).
   *
   *   `off`     - нічого не рахується, жодних метрик;
   *   `shadow`  - дефолт: число звіряється з поданим, результат іде лише в
   *               метрики й лог без чисел і тексту, відповідь не змінюється;
   *   `enforce` - парсер приймає значення, але ДО PR3 серії воно поводиться
   *               як `shadow`: повторної генерації й вирізання цифр ще немає.
   *
   * Незадане або порожнє значення дає `shadow`; регістр і крайні пробіли не
   * важливі; будь-що інше валить старт (на прапорці, що колись переписуватиме
   * текст людині, гадати не можна).
   * Умова зняття - `docs/engineering/architecture/feature-flags.md` § 3.1.
   */
  CHAT_NUMBER_VERIFY: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toLowerCase() || undefined : v),
    z.enum(["off", "shadow", "enforce"]).default("shadow"),
  ),

  /**
   * Вибірковий реєстр інструментів першого ходу (`chat/chatToolScope.ts`):
   *
   *   `off`    - дефолт: повний реєстр (як було);
   *   `screen` - коли клієнт передав `active_module` і модель БЕЗ tool search
   *              (шлюзові gemini/deepseek/glm), моделі йдуть інструменти цього
   *              модуля + крос-модульні + utility + memory + мета-інструмент
   *              `more_tools`; виклик `more_tools` сервер не віддає клієнту, а
   *              один раз повторює хід із повним реєстром.
   *
   * На `claude-*` (tool search) не діє: зміна набору ламає кеш префікса.
   * Регістр і пробіли не важливі; будь-що інше валить старт.
   * Умова зняття - `docs/engineering/architecture/feature-flags.md`.
   */
  CHAT_TOOL_SCOPE: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toLowerCase() || undefined : v),
    z.enum(["off", "screen"]).default("off"),
  ),

  CHAT_CACHE_TTL_1H: boolFromEnv(true),

  CHAT_RESPONSE_CACHE_TTL_MS: intFromEnv(60_000),

  CHAT_RESPONSE_CACHE_MAX_ENTRIES: intFromEnv(500),

  CHAT_MAX_TEXT_CONTINUATIONS: intFromEnv(3),

  AI_CIRCUIT_BREAKER_THRESHOLD: intFromEnv(5),

  AI_CIRCUIT_BREAKER_RESET_MS: intFromEnv(30_000),

  AI_QUOTA_CIRCUIT_THRESHOLD: intFromEnv(5),

  AI_QUOTA_CIRCUIT_WINDOW_MS: intFromEnv(60_000),

  AI_QUOTA_CIRCUIT_OPEN_MS: intFromEnv(300_000),

  GROQ_API_KEY: z.string().optional(),

  GROQ_TRANSCRIBE_MODEL: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z
      .enum(["whisper-large-v3-turbo", "whisper-large-v3"])
      .default("whisper-large-v3-turbo"),
  ),

  // Озвучка відповідей чату (`POST /api/speech`, спека
  // `docs/work/specs/hubchat-voice-reply-elevenlabs.md`). Без ключа або id
  // голосу ендпоінт віддає 503, і веб озвучує голосом пристрою.
  // `SPEECH_PROVIDER` задає типового провайдера озвучки: `elevenlabs`
  // (потрібні ключ і id голосу нижче), `gemini` (Gemini TTS через шлюз
  // OpenRouter, ключ `OPENROUTER_API_KEY` уже є) або `soniox`
  // (`SONIOX_API_KEY`).
  SPEECH_PROVIDER: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.enum(SPEECH_PROVIDER_IDS).default("elevenlabs"),
  ),
  OPENROUTER_TTS_MODEL: stringWithDefault(
    "google/gemini-3.1-flash-tts-preview",
  ),
  OPENROUTER_TTS_VOICE: stringWithDefault("Zephyr"),
  SONIOX_API_KEY: z.string().optional(),
  SONIOX_TTS_MODEL: stringWithDefault("tts-rt-v2"),
  SONIOX_TTS_VOICE: stringWithDefault("Adrian"),
  // Денна стеля витрат на озвучку на людину, мікродолари ($0.25, рішення
  // власника 2026-12-14). `0` вимикає стелю.
  SPEECH_USD_CAP_DAILY_MICROS: intFromEnv(250_000),
  ELEVENLABS_API_KEY: z.string().optional(),
  ELEVENLABS_VOICE_ID: z.string().optional(),
  // v4 Turbo коштує стільки ж, як Flash, рідше помиляється в наголосах і
  // слухається знака наголосу (`modules/speech/stressMarks.ts`), але
  // починає говорити приблизно на секунду пізніше. Flash лишається для відкату.
  ELEVENLABS_TTS_MODEL: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z
      .enum(["eleven_v4_turbo", "eleven_flash_v2_5", "eleven_multilingual_v2"])
      .default("eleven_v4_turbo"),
  ),

  AI_QUOTA_DISABLED: enumBoolFromEnv(),

  // `AI_DAILY_ANON_LIMIT` прибрано: анонімної гілки квоти більше немає —
  // `/api/chat` та решта AI-роутів стоять за `requireSession()` (A1,
  // `docs/work/specs/audits/ai-abuse-2026-08-05.md`), тож дожити до квоти без
  // сесії неможливо. Схема не `.strict()`, тому змінна, що ще лишилась в
  // ops-конфігу, просто ігнорується.

  AI_QUOTA_TOOL_COST: coerceInt.nonnegative().optional(),

  AI_QUOTA_TOOL_LIMITS: jsonRecordOfNonNegIntFromEnv("AI_QUOTA_TOOL_LIMITS"),

  AI_QUOTA_TOOL_DEFAULT_LIMIT: coerceInt.nonnegative().optional(),

  AI_QUOTA_FOUNDER_IDS: founderIdsFromEnv("AI_QUOTA_FOUNDER_IDS"),

  // AI-LEGACY: expires 2027-02-28 — рубильник закритого доступу після бети;
  // прибирання — https://github.com/SkOrDs-02/sergeant/blob/97e477e90b711b210184ff2b9426b4452c1cd43f/docs/work/specs/beta-launch/README.md § Що прибрати.
  // Кома-розділений список `userId`, яким дозволено входити; порожнє
  // значення лишає продукт відкритим. Логіка — `auth/accessGate.ts`.
  ACCESS_ALLOWLIST_USER_IDS: z.string().optional(),

  AI_TIERED_PRO_ENABLED: strictBoolFromEnv("AI_TIERED_PRO_ENABLED", true),

  /**
   * Повернути Free/анона на premium-модель синтезу (стан до 2026-08-06).
   *
   * Default `false`: неоплачений трафік іде standard-тиром. Читає його
   * `aiQuota.ts::freeOnPremiumEnabled()` напряму з `process.env` (як решта
   * прапорців того модуля); тут — щоб змінна була видима в єдиному реєстрі env.
   */
  AI_FREE_ON_PREMIUM: boolFromEnv(false),

  AI_PRO_PREMIUM_DAILY_LIMIT: coerceInt.nonnegative().default(20),

  AI_PRO_STANDARD_DAILY_LIMIT: coerceInt.nonnegative().default(80),

  AI_PRO_STANDARD_CHAT_MODEL: stringWithDefault(defaultChatModel("standard")),

  AI_PRO_FLOOR_CHAT_MODEL: stringWithDefault(defaultChatModel("floor")),

  AI_PRO_STANDARD_COACH_MODEL: stringWithDefault(COACH_TIER_MODEL_DEFAULT),

  AI_PRO_FLOOR_COACH_MODEL: stringWithDefault(COACH_TIER_MODEL_DEFAULT),

  SSE_HEARTBEAT_MS: coerceInt.positive().default(15_000),

  VAPID_PUBLIC_KEY: z.string().optional(),

  VAPID_PRIVATE_KEY: z.string().optional(),

  VAPID_EMAIL: z.string().optional(),

  PUSH_SEND_TARGET_LIMIT: z
    .string()
    .optional()
    .transform((v) => {
      if (v === undefined || v === "") return 10;
      const n = Number.parseInt(v, 10);
      return Number.isFinite(n) && n > 0 ? n : 10;
    }),

  PUSH_SEND_TARGET_WINDOW_MS: z
    .string()
    .optional()
    .transform((v) => {
      if (v === undefined || v === "") return 60_000;
      const n = Number.parseInt(v, 10);
      return Number.isFinite(n) && n > 0 ? n : 60_000;
    }),

  PUSH_INTERNAL_ALLOWED_IPS: stringWithDefault(""),

  // Опційний IP-allowlist для ВСЬОГО `/api/internal/*` (аудит ai-pipeline B27).
  // Порожньо = перевірка не монтується (навіть у production): легітимні
  // викликачі (n8n/Coolify-крони, scripts/replay-*.mjs) приходять з адрес,
  // які треба спершу інвентаризувати, інакше fail-closed 503 зламає їх усіх.
  INTERNAL_ALLOWED_IPS: stringWithDefault(""),

  APNS_P8_KEY: z.string().optional(),
  APNS_KEY_ID: z.string().optional(),
  APNS_TEAM_ID: z.string().optional(),
  APNS_BUNDLE_ID: z.string().optional(),

  APNS_PRODUCTION: z.string().optional(),

  FCM_SERVICE_ACCOUNT_JSON: z.string().optional(),

  /**
   * Стеля часу на ОДИН HTTP-виклик до FCM v1 (`messages:send`).
   *
   * AI-DANGER: без явного `signal` undici бере власний `headersTimeout`
   * у 300 с. Помножити на `MAX_ATTEMPTS = 3` у `push/send.ts` — і один
   * завислий пуш тримає задачу до 15 хвилин. У слот нагадувань
   * (09:00/12:00/20:00) такі зависання накопичуються паралельно й з'їдають
   * пам'ять 4 ГБ VPS. 10 с — це «FCM або відповів, або його вже нема»:
   * той самий порядок, що й `webpushSend` (`timeoutMs: 10_000`).
   */
  PUSH_FCM_TIMEOUT_MS: coerceInt.positive().default(10_000),

  /**
   * Стеля часу на один запит до APNs у `@parse/node-apn`.
   *
   * Тут проблеми зависання НЕ було: бібліотека має власний дефолт
   * `requestTimeout: 5000` (`node_modules/@parse/node-apn/lib/config.js`).
   * Виставляємо те саме значення ЯВНО, щоб стеля була нашим рішенням, а не
   * успадкованим дефолтом, який мовчки поміняє наступний bump залежності.
   * Дефолт навмисно 5_000, а не 10_000 як у FCM — щоб не погіршити
   * поточну поведінку.
   */
  PUSH_APNS_REQUEST_TIMEOUT_MS: coerceInt.positive().default(5_000),

  RESEND_API_KEY: stringWithDefault(""),

  RESEND_FROM: z.string().optional(),

  SENTRY_DSN: stringWithDefault(""),
  SENTRY_ENVIRONMENT: z.string().optional(),
  SENTRY_RELEASE: z.string().optional(),

  SENTRY_TRACES_SAMPLE_RATE: z.string().optional(),

  SENTRY_SAMPLE_PROFILE: z.enum(["minimal", "prod", "aggressive"]).optional(),

  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace"])
    .optional(),

  LOG_PRETTY: z.string().optional(),

  METRICS_TOKEN: z.string().optional(),

  GRAFANA_CLOUD_LOKI_URL: optionalUrl(),

  GRAFANA_CLOUD_LOKI_USERNAME: z.string().optional(),

  GRAFANA_CLOUD_LOKI_TOKEN: z.string().optional(),

  POSTHOG_API_KEY: z.string().optional(),

  POSTHOG_PROJECT_ID: z.string().optional(),

  POSTHOG_HOST: z.string().optional(),

  POSTHOG_PROJECT_API_KEY: z.string().optional(),

  // Ініціатива 0025 (PostHog AI Observability). Project ingestion key
  // (`phc_…`) для `$ai_generation` з `lib/anthropic.ts` через `posthog-node`.
  // Задано → увімкнено; не задано → AI-івенти не шлються взагалі (dev/test).
  // Окремий від `POSTHOG_PROJECT_API_KEY` навмисно — це незалежний тумблер
  // AI-шару (реєстр: docs/engineering/architecture/feature-flags.md § 3.3).
  // Умова зняття: Фаза 2 закрита і дашборд/алерти живі — тоді ключ стає
  // обовʼязковим у проді.
  POSTHOG_AI_OBSERVABILITY_KEY: z.string().optional(),

  CSP_REPORT_ONLY: z.string().optional(),

  SECURITY_EVENTS_MUTED: boolFromEnv(false),

  MONO_WEBHOOK_ENABLED: z
    .enum(["true", "false", "1", "0", ""])
    .optional()
    .transform((v) => v === "true" || v === "1"),

  MONO_TOKEN_ENC_KEY: z.string().optional(),

  MONO_TOKEN_ENC_KEYS: z.string().optional(),

  MONO_TOKEN_ENC_KEY_CURRENT_VERSION: z.string().optional(),

  PUBLIC_API_BASE_URL: z.string().optional(),

  // ─── Silpo MCP integration (walking-skeleton experiment, 2026-08-17) ────
  // Spec: docs/work/specs/silpo-mcp-integration.md § Експеримент.
  // Exact parity with the MONO_TOKEN_ENC_KEY* triplet above — same KeyRing
  // helper (`parseKeyRing`), same validation shape below. Default `false`:
  // merging this experiment must never turn the integration on by itself
  // (offer/ToS gate is still open — see spec § Відкриті гейти).
  SILPO_ENABLED: boolFromEnv(false),

  SILPO_MCP_URL: stringWithDefault("https://mcp.silpo.ua/mcp"),

  SILPO_OAUTH_CLIENT_ID: z.string().optional(),

  SILPO_TOKEN_ENC_KEY: z.string().optional(),

  SILPO_TOKEN_ENC_KEYS: z.string().optional(),

  SILPO_TOKEN_ENC_KEY_CURRENT_VERSION: z.string().optional(),

  STRIPE_SECRET_KEY: z
    .string()
    .regex(
      /^sk_(test|live)_[A-Za-z0-9]+$/,
      "STRIPE_SECRET_KEY must start with sk_test_ or sk_live_",
    )
    .optional(),

  STRIPE_WEBHOOK_SECRET: z
    .string()
    .regex(
      /^whsec_[A-Za-z0-9]+$/,
      "STRIPE_WEBHOOK_SECRET must start with whsec_",
    )
    .optional(),

  STRIPE_WEBHOOK_TOLERANCE_SECONDS: intFromEnv(300),

  STRIPE_PRICE_ID_PRO_MONTHLY: z
    .string()
    .regex(
      /^price_[A-Za-z0-9]+$/,
      "STRIPE_PRICE_ID_PRO_MONTHLY must match Stripe `price_*` format",
    )
    .optional(),

  STRIPE_ENABLED: z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v === "") return false;
      const lower = v.trim().toLowerCase();
      if (lower === "true" || lower === "1") return true;
      if (lower === "false" || lower === "0") return false;
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "STRIPE_ENABLED must be one of true/false/1/0 — refusing to guess on a billing flag",
      });
      return z.NEVER;
    }),

  LIQPAY_ENABLED: boolFromEnv(false),

  /**
   * Reverse trial 7 днів Premium для нових акаунтів
   * (`modules/billing/reverseTrial.ts`). Дефолт false: AI-квоти діють і без
   * білінгу, тож trial до запуску Premium означав би зміну витрат. Зняти,
   * коли Premium запущено і trial став постійною політикою.
   */
  BILLING_REVERSE_TRIAL_ENABLED: boolFromEnv(false),

  LIQPAY_PUBLIC_KEY: z.string().optional(),
  LIQPAY_PRIVATE_KEY: z.string().optional(),

  PLATA_ENABLED: boolFromEnv(false),

  PLATA_TOKEN: z.string().optional(),

  PLATA_MODE: z.enum(["test", "live"]).default("test"),

  PRO_MONTHLY_UAH_KOPIYKAS: coerceInt.positive().default(19900),

  NUTRITION_BACKUP_KEY_SECRET: z.string().optional(),

  USDA_API_KEY: z.string().optional(),
  /**
   * UPCitemdb — третє (останнє) джерело каскаду штрихкодів.
   *
   * AI-DANGER: до 2026-07-25 endpoint був **захардкоджений** на
   * `prod/trial` — 100 запитів на добу **на весь продукт**, не на
   * користувача, і без жодного способу це змінити без релізу. Ризик не був
   * задокументований ніде (на відміну від USDA `DEMO_KEY`, який хоча б
   * згаданий в `env-vars.md`). Дефолт лишається тріальним — щоб нічого не
   * зламати, — але тепер його видно і його можна замінити змінною оточення.
   *
   * Дослідження джерел і рекомендована послідовність дій:
   * `docs/work/research/2026-07-25-barcode-sources-and-moderation.md`.
   */
  UPCITEMDB_BASE_URL: stringWithDefault("https://api.upcitemdb.com/prod/trial"),

  UPCITEMDB_API_KEY: z.string().optional(),

  /**
   * Глобальний добовий бюджет запитів до UPCitemdb на всі інстанси
   * (`modules/nutrition/upstreamBudget.ts`, rel-35). Порожній дає 90, тобто
   * нижче стелі тріалу (100 на добу на продукт). На платному плані підніми
   * під його стелю, лишаючи запас.
   */
  UPCITEMDB_DAILY_BUDGET: coerceInt.positive().optional(),

  /**
   * Точковий запит картки zakaz.ua за невідомим штрихкодом
   * (`modules/nutrition/zakazLookup.ts`, рішення власника 2026-12-14).
   *
   * AI-DANGER: `stores-api.zakaz.ua/robots.txt` закриває API для ботів, а
   * умови zakaz.ua забороняють копіювати вміст без письмового дозволу.
   * Власник свідомо прийняв ризик точкового запиту (одна картка на скан,
   * масової викачки немає). Дефолт `false`: мерж сам джерело не вмикає, а
   * вимкнення змінною прибирає його без релізу. Рядки, що вже лягли в
   * каталог, прибираються `DELETE FROM product_catalog WHERE source = 'zakaz'`.
   */
  ZAKAZ_LOOKUP_ENABLED: boolFromEnv(false),

  /**
   * Магазини zakaz.ua, у яких шукати картку, через кому, по черзі до
   * першого збігу. Кожен магазин це ще один запит на невідомий код, тож
   * дефолт один: NOVUS Осокорки, Київ.
   */
  ZAKAZ_STORE_IDS: stringWithDefault("48201070"),

  /**
   * Глобальний погодинний бюджет запитів до zakaz.ua на всі інстанси.
   * Порожній дає 60, тобто в середньому не частіше за запит на хвилину.
   */
  ZAKAZ_HOURLY_BUDGET: coerceInt.positive().optional(),

  /**
   * Глобальний годинний бюджет запитів до USDA FDC з власним ключем
   * (`USDA_FDC_API_KEY`). Порожній дає 450: половина ковзної стелі
   * api.data.gov (1000 на годину), бо вікна бюджету вирівняні за годиною.
   * На DEMO_KEY діють фіксовані 15 на годину і 45 на добу.
   */
  USDA_HOURLY_BUDGET: coerceInt.positive().optional(),

  /**
   * Скільки чекаємо на завершення in-flight HTTP-запитів після SIGTERM.
   *
   * AI-DANGER: стеля прив'язана до stop-grace платформи, а не до наших
   * побажань. До 2026-09-16 тут стояло 15_000 із коментарем про Railway
   * (grace ~30 с). Railway виведено з експлуатації (ADR-0074); зараз
   * Coolify/Docker, а `docker stop` за замовчуванням дає **10 секунд** до
   * SIGKILL. Тобто 15-секундний grace не встигав НІКОЛИ — процес помирав
   * посеред drain-у, і весь graceful-код був декорацією.
   *
   * 5_000 обрано так, щоб увесь graceful-шлях вліз у ці 10 с БЕЗ ручного
   * налаштування поза репо. Піднімати це значення можна лише разом зі
   * `stop_grace_period` у Coolify — див. шапку `index.ts`.
   */
  SHUTDOWN_GRACE_MS: coerceInt.nonnegative().default(5_000),

  /**
   * Абсолютний запасний вихід: після цього часу процес виходить сам,
   * незалежно від того, що ще не додренувалось.
   *
   * 9_000 — на секунду менше за дефолтні 10 с `docker stop`, щоб вийти
   * САМИМ із правильним кодом, а не отримати SIGKILL. Бюджет фаз рахується
   * від цього числа мінус `SHUTDOWN_TAIL_MARGIN_MS` (`index.ts`), тож
   * hard-таймер спрацьовує лише на справжньому зависанні.
   */
  SHUTDOWN_HARD_TIMEOUT_MS: coerceInt.nonnegative().default(9_000),

  INTERNAL_API_KEY: stringWithDefault(""),

  WEBHOOK_HMAC_SECRET: stringWithDefault(""),

  /**
   * Чи відхиляти непідписані запити на `/api/internal/*` (401), а не лише
   * логувати розбіжність. Дефолт `true` з 2026-09-16 (рішення власника).
   *
   * AI-CONTEXT: дефолт був `false` як grace-вікно на час поетапної міграції
   * 25 n8n-воркфлоу на підпис. n8n виведено з експлуатації ADR-0090, тож
   * grace-вікно лишилось без предмета — єдині внутрішні caller-и тепер
   * CI/admin-тулінг, який ми контролюємо.
   *
   * AI-DANGER: `true` тут НЕ вмикає перевірку сам по собі. `verifyWebhookRequest`
   * виходить із `{ ok: true }`, коли `WEBHOOK_HMAC_SECRET` порожній, тож без
   * секрета цей прапорець не робить нічого. `assertStartupEnv` попереджає про
   * таку конфігурацію при старті — див. warning `WEBHOOK_HMAC_REQUIRED=true`.
   */
  WEBHOOK_HMAC_REQUIRED: strictBoolFromEnv("WEBHOOK_HMAC_REQUIRED", true),

  WEBHOOK_HMAC_TS_TOLERANCE_SEC: intFromEnv(300),

  /**
   * Персональний токен ДПС (Електронний кабінет → «Токени публічної
   * частини») для `GET /ws/api_public/rro/chkAll` — чек-скан v1, QR/ДПС-шлях
   * (`docs/work/specs/receipt-scan.md`). Один спільний токен
   * founder-а на всіх користувачів — дані чека публічні. Відсутність —
   * толерантний стан: `POST /api/finyk/receipts/lookup` віддає 503 з
   * людським повідомленням; vision-шлях (`/analyze`) від цього не залежить.
   */
  DPS_API_TOKEN: stringWithDefault(""),

  AUTH_RATE_LIMIT_MAX: intFromEnv(5),

  AUTH_RATE_LIMIT_WINDOW_SEC: intFromEnv(60),

  // Per-account credential bucket (F2). Keyed on the targeted email, not the
  // caller's IP, so renting more IPs does not buy more guesses. 10 per 15 min
  // is deliberately looser than the per-IP 5/60s: it must not fire during
  // ordinary "I mistyped my password four times" use, only against sustained
  // guessing. Window, not permanent lockout — a permanent one would let an
  // attacker lock any account out of its own login.
  AUTH_ACCOUNT_RATE_LIMIT_MAX: intFromEnv(10),

  AUTH_ACCOUNT_RATE_LIMIT_WINDOW_SEC: intFromEnv(900),

  SYNC_AUDIT_ADMIN_USER_IDS: stringWithDefault(""),

  MONO_ENRICHMENT_WORKER_ENABLED: boolFromEnv(false),

  MONO_ENRICHMENT_BATCH_SIZE: intFromEnv(5),

  MONO_ENRICHMENT_INTERVAL_MS: intFromEnv(5_000),

  MONO_ENRICHMENT_MAX_ATTEMPTS: intFromEnv(5),

  /**
   * Трекінг останнього візиту (`lib/lastSeen.ts`).
   *
   * Дефолт `true`: без нього прохід підштовхувань не має за чим відрізнити
   * відсутнього юзера від присутнього і мовчить. Прапорець існує як
   * рубильник (зайвий UPDATE на юзера щогодини) і щоб глушити фонову
   * телеметрію у тестах: маршрутні тести мокають пул чергою одноразових
   * відповідей, і будь-який позаплановий запит її зʼїдає.
   */
  LAST_SEEN_TRACKING_ENABLED: boolFromEnv(true),

  /**
   * Хвилинний прохід нагадувань (`lib/reminders/scheduler.ts`).
   *
   * Дефолт `true`: без нього нагадування про звички / їжу / тренування не
   * доходять при закритому застосунку взагалі — локальні таймери у
   * сервіс-воркері помирають разом із ним. Прапорець існує як аварійний
   * рубильник (раптовий потік дублів, деградація БД) і щоб глушити
   * планувальник у тестах та скриптах, які піднімають увесь app.
   */
  REMINDER_SWEEP_ENABLED: boolFromEnv(true),

  /**
   * Push «Серія під загрозою» (вечірнє зведення о 20:00 за годинником
   * пристрою, `lib/reminders/streakRiskSweep.ts`). Дефолт `true`. Працює лише
   * під `REMINDER_SWEEP_ENABLED`; окремий рубильник на випадок, коли саме це
   * зведення дає потік скарг чи навантаження на БД, а решту нагадувань
   * вимикати не треба. Вимкнений крок нічого не читає й не пише.
   */
  ROUTINE_STREAK_RISK_PUSH_ENABLED: boolFromEnv(true),

  /**
   * Тижневий підсумок пушем (понеділок вранці за поясом пристрою,
   * `lib/reminders/weeklyDigestPush.ts`). Дефолт `false`: власник вмикає сам.
   * Працює лише під `REMINDER_SWEEP_ENABLED`; адресат - люди з opt-in
   * `user_preferences.sergeant_nudges` і push-підпискою.
   */
  WEEKLY_DIGEST_PUSH_ENABLED: boolFromEnv(false),

  MCC_BATCH_HOURLY_ENABLED: boolFromEnv(false),

  MCC_BATCH_MAX_SIZE: intFromEnv(100),

  MCC_BATCH_INTERVAL_MS: intFromEnv(3_600_000),

  AI_MEMORY_ENABLED: boolFromEnv(false),

  // Sync v2 рубильники й бюджети — у `syncEnv.ts` (Hard Rule #18).
  ...syncEnvShape,

  // Voyage і AI-memory — у `aiMemoryEnv.ts` (Hard Rule #18).
  ...aiMemoryEnvShape,

  DIGEST_AI_MEMORY_INGEST_ENABLED: boolFromEnv(true),

  N8N_WEBHOOK_BASE_URL: stringWithDefault(""),

  SERGEANT_ALERT_BOT_TOKEN: stringWithDefault(""),

  SERGEANT_OPS_CHAT_ID: stringWithDefault(""),

  // Telegram waitlist/beta-invite fields — moved to `telegramEnv.ts` purely
  // to shave lines off this file (Hard Rule #18). Spread keeps the merged
  // shape (and therefore `Env`/`env.TELEGRAM_*`) byte-identical.
  ...telegramEnvShape,

  WEBHOOK_EVENTS_RETENTION_DAYS: intFromEnv(30),

  WEBHOOK_EVENTS_RETENTION_POLL_INTERVAL_MS: intFromEnv(60 * 60 * 1000),

  // In-process полер `gdpr_cleanup_queue` (modules/gdpr/cleanupPoller.ts).
  // Та сама філософія, що WEBHOOK_EVENTS_RETENTION_POLL_INTERVAL_MS:
  // default — година, 0 → off. Default УВІМКНЕНО: без полера черга не
  // дренується взагалі (Railway/n8n cron-и мертві — ADR-0074).
  GDPR_CLEANUP_POLL_INTERVAL_MS: intFromEnv(60 * 60 * 1000),

  // Добивач акаунтів, у яких минуло вікно на скасування видалення
  // (modules/me/deletionPoller.ts). Default година, 0 означає off.
  // Увімкнено за замовчуванням: без добивача позначені акаунти висять
  // вічно, тобто ми не дотримуємо власної обіцянки видалити дані.
  ACCOUNT_DELETION_POLL_INTERVAL_MS: intFromEnv(60 * 60 * 1000),

  LOG_ARCHIVE_ENABLED: boolFromEnv(false),

  LOG_RETENTION_DAYS: intFromEnv(30),

  LOG_ARCHIVE_POLL_INTERVAL_MS: intFromEnv(60 * 60 * 1000),

  LOG_ARCHIVE_BATCH_SIZE: intFromEnv(1000),

  GCS_LOG_ARCHIVE_BUCKET: stringWithDefault(""),

  ...costBudgetEnvShape,

  // Модель, яку коуч шле в Anthropic (прямий провайдер або fallback під
  // OpenRouter-ом). WHY окрема змінна: раніше тут стояв
  // `CHAT_MODEL_SYNTHESIS`, а він тепер може нести OpenRouter-only id —
  // Anthropic на такий відповість 404 і зніме коучу останню сітку безпеки.
  COACH_MODEL_ANTHROPIC: stringWithDefault("claude-sonnet-4-6"),

  NUTRITION_MODEL: stringWithDefault("claude-sonnet-4-6"),

  DIGEST_MODEL: stringWithDefault("claude-sonnet-4-6"),

  CLASSIFY_MODEL: stringWithDefault("claude-haiku-4-5-20251001"),

  MONO_ENRICHMENT_MODEL: stringWithDefault("claude-haiku-4-5-20251001"),
});

export type Env = z.infer<typeof envSchema>;

function parseEnv(): Env {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    const formatted = result.error.issues
      .map((i) => `  ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment variables:\n${formatted}`);
  }
  return result.data;
}

export const env: Env = parseEnv();

export function isDeployedProduction(
  procEnv: NodeJS.ProcessEnv = process.env,
): boolean {
  return (
    procEnv["NODE_ENV"] === "production" || procEnv["APP_ENV"] === "production"
  );
}

export function assertStartupEnv(): void {
  const isProduction = isDeployedProduction();

  const warnings: string[] = [];

  if (!env.DATABASE_URL) {
    if (isProduction) {
      throw new Error(
        "DATABASE_URL is required in production. Set it to a Postgres connection string.",
      );
    }
    warnings.push(
      "DATABASE_URL is not set — database features will be unavailable.",
    );
  }

  // Дефолтна конфігурація — gateway-only (усі LLM_*_PROVIDER=openrouter,
  // CHAT/VISION_VIA_OPENROUTER=true), тож відсутній Anthropic-ключ сам по
  // собі нічого не ламає — він лише вимикає FallbackProvider і прямий
  // транспорт. До 2026-08-29 warning тут погрожував 500-ками на chat/coach/
  // nutrition — неправда з часів до-OpenRouter, яка вела ops додавати ключ,
  // що ніде не використовується. Жорстке попередження лишається рівно для
  // конфігурації без ЖОДНОГО upstream-ключа.
  if (!env.ANTHROPIC_API_KEY && !env.OPENROUTER_API_KEY) {
    warnings.push(
      "Neither OPENROUTER_API_KEY nor ANTHROPIC_API_KEY is set — every AI endpoint will 503 (or serve StubProvider text).",
    );
  } else if (!env.ANTHROPIC_API_KEY) {
    warnings.push(
      "ANTHROPIC_API_KEY is not set — direct-Anthropic fallback is disabled; AI runs gateway-only via OpenRouter.",
    );
  }

  const openrouterProviders = [
    env.LLM_PROVIDER,
    env.LLM_READONLY_PROVIDER,
    env.LLM_DIGEST_PROVIDER,
    env.LLM_COACH_PROVIDER,
    env.LLM_NUTRITION_PROVIDER,
    env.LLM_MONO_PROVIDER,
    env.LLM_RECEIPT_PROVIDER,
  ];
  if (openrouterProviders.includes("openrouter") && !env.OPENROUTER_API_KEY) {
    warnings.push(
      "OPENROUTER_API_KEY is not set but LLM_*_PROVIDER=openrouter — those paths will degrade to StubProvider.",
    );
  }

  if (!env.DPS_API_TOKEN) {
    warnings.push(
      "DPS_API_TOKEN is not set — POST /api/finyk/receipts/lookup returns 503; /analyze (vision) is unaffected.",
    );
  }

  // Відкат тут повний (`chatViaOpenRouter()` вимагає ключа, тож і транспорт,
  // і model-id повертаються на Anthropic разом), тому чат лишається робочим.
  // Але прапорець виставили не просто так — мовчати про те, що він не подіяв,
  // означає лишити ops у переконанні, що міграція відбулась.
  if (env.CHAT_VIA_OPENROUTER && !env.OPENROUTER_API_KEY) {
    warnings.push(
      "CHAT_VIA_OPENROUTER is on (now the default) but OPENROUTER_API_KEY is not set — chat stays on direct Anthropic with Anthropic model ids. Set the key to activate the gateway, or CHAT_VIA_OPENROUTER=false to silence this.",
    );
  }

  if (env.VISION_VIA_OPENROUTER && !env.OPENROUTER_API_KEY) {
    warnings.push(
      "VISION_VIA_OPENROUTER is on (now the default) but OPENROUTER_API_KEY is not set — analyze-photo/refine-photo stay on direct Anthropic with NUTRITION_MODEL. Set the key to activate the gateway, or VISION_VIA_OPENROUTER=false to silence this.",
    );
  }

  if (!env.REDIS_URL) {
    warnings.push(
      "REDIS_URL is not set — rate limiting falls back to in-memory (per-process, not global).",
    );
  }

  if (isProduction && !env.METRICS_TOKEN) {
    throw new Error(
      "METRICS_TOKEN is required in production. Without it `GET /metrics` is publicly reachable, leaking route latency, AI cost, and circuit-breaker telemetry — and the OTel Prometheus exporter has a HIGH-severity crash advisory exploitable from the same surface. Generate one with `openssl rand -hex 32` and set it on the deployment.",
    );
  } else if (!env.METRICS_TOKEN) {
    warnings.push(
      "METRICS_TOKEN is not set — /metrics endpoint is unprotected.",
    );
  }

  if (isProduction && !env.BETTER_AUTH_URL) {
    throw new Error(
      "BETTER_AUTH_URL is required in production. Without it Better Auth falls back to `http://localhost:$PORT`, and `getAdvancedCookieOptions()` in auth.ts silently drops Secure / SameSite=None from the session cookie — sessions ship over plaintext and cross-site login stops working. Set it to the public HTTPS API URL.",
    );
  }

  if (isProduction) {
    const insecureUrls: string[] = [];
    if (env.BETTER_AUTH_URL && !env.BETTER_AUTH_URL.startsWith("https://")) {
      insecureUrls.push(`BETTER_AUTH_URL=${env.BETTER_AUTH_URL}`);
    }
    if (
      env.PUBLIC_API_BASE_URL &&
      !env.PUBLIC_API_BASE_URL.startsWith("https://")
    ) {
      insecureUrls.push(`PUBLIC_API_BASE_URL=${env.PUBLIC_API_BASE_URL}`);
    }
    // `WEB_APP_URL` їде у листи як `callbackURL` і додається у
    // `trustedOrigins`. http-значення у проді означало б, що ми самі
    // надсилаємо користувачам посилання на незахищений origin.
    if (env.WEB_APP_URL && !env.WEB_APP_URL.startsWith("https://")) {
      insecureUrls.push(`WEB_APP_URL=${env.WEB_APP_URL}`);
    }
    if (insecureUrls.length > 0) {
      throw new Error(
        `Production deploys must use HTTPS for public URLs. Insecure values detected: ${insecureUrls.join(
          ", ",
        )}. Better Auth requires \`https://\` to set Secure / SameSite=None on session cookies; an HTTP base URL silently ships cookies plaintext.`,
      );
    }
  }

  if (isProduction && !env.NUTRITION_BACKUP_KEY_SECRET) {
    throw new Error(
      "NUTRITION_BACKUP_KEY_SECRET is required in production. Without it nutrition backup file paths are derivable per-user and brute-forceable. Generate one with `openssl rand -hex 32`.",
    );
  } else if (!env.NUTRITION_BACKUP_KEY_SECRET) {
    warnings.push(
      "NUTRITION_BACKUP_KEY_SECRET is not set — /api/nutrition/backup-{upload,download} will return 503.",
    );
  }

  if (isProduction && (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY)) {
    throw new Error(
      "VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are required in production. Without them /api/push/* silently returns 503. Generate a keypair with `npx web-push generate-vapid-keys`.",
    );
  } else if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    warnings.push(
      "VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY not set — web push is unavailable (/api/push/* → 503).",
    );
  }

  if (isProduction && env.STRIPE_ENABLED && !env.STRIPE_SECRET_KEY) {
    throw new Error(
      "STRIPE_ENABLED=true requires STRIPE_SECRET_KEY in production. With enforcement on and no Stripe wiring, gated routes return 402 while /api/billing/checkout returns 503 — users would be locked out with no way to upgrade. Set the key or flip STRIPE_ENABLED off.",
    );
  }

  if (isProduction && env.STRIPE_SECRET_KEY) {
    if (!env.STRIPE_WEBHOOK_SECRET) {
      throw new Error(
        "STRIPE_WEBHOOK_SECRET is required in production when STRIPE_SECRET_KEY is set. Without it the Stripe webhook endpoint cannot verify signatures and any caller can mutate billing state. Set the value from Stripe Dashboard → Developers → Webhooks → Signing secret.",
      );
    }
    if (!env.STRIPE_PRICE_ID_PRO_MONTHLY) {
      throw new Error(
        "STRIPE_PRICE_ID_PRO_MONTHLY is required in production when STRIPE_SECRET_KEY is set. Without it `/api/billing/checkout` throws BillingConfigurationError → 503 the first time a user clicks Upgrade. Copy the value from Stripe Dashboard → Products → Pro → Pricing (must match `price_*` format).",
      );
    }
    if (env.STRIPE_WEBHOOK_TOLERANCE_SECONDS <= 0) {
      throw new Error(
        "STRIPE_WEBHOOK_TOLERANCE_SECONDS must be > 0 in production when STRIPE_SECRET_KEY is set. A value of 0 (or negative) disables the timestamp replay-window check entirely, turning any captured signed webhook payload into an unbounded replay primitive against the billing endpoint. Default 300s; only set explicitly if your platform has unusual clock skew, and never set <= 0 in production. See https://stripe.com/docs/webhooks/signatures § 'Preventing replay attacks'.",
      );
    }
  }

  if (
    env.LIQPAY_ENABLED &&
    (!env.LIQPAY_PUBLIC_KEY || !env.LIQPAY_PRIVATE_KEY)
  ) {
    throw new Error(
      "LIQPAY_ENABLED=true requires LIQPAY_PUBLIC_KEY and LIQPAY_PRIVATE_KEY. Without them /api/billing/checkout throws BillingConfigurationError → 503 the first time a UA user picks LiqPay. Set both from the LiqPay merchant cabinet (ФОП), or flip LIQPAY_ENABLED off.",
    );
  }
  if (env.PLATA_ENABLED && !env.PLATA_TOKEN) {
    throw new Error(
      "PLATA_ENABLED=true requires PLATA_TOKEN (monopay merchant X-Token). Without it /api/billing/checkout and the Plata recurring scheduler fail. Set it from the monobank acquiring cabinet (ФОП), or flip PLATA_ENABLED off.",
    );
  }

  // Три асерти вище ловлять «провайдер увімкнений, але недоналаштований».
  // Протилежна конфігурація — жоден провайдер не ввімкнений у ПРОДІ —
  // мовчки стартувала, і саме вона найдорожча: `requirePlan` тоді
  // пропускає всіх, тобто весь Pro роздається безкоштовно, а ті, хто
  // заплатив, платять за відкрите. Симптомів у логах немає, бо з погляду
  // коду все «працює».
  //
  // Warning, а не throw: зупиняти прод через конфігурацію білінгу — гірше
  // за саму проблему (сервіс лежить замість того, щоб працювати зі
  // знятими гейтами). Але мовчати про це не можна.
  if (
    isProduction &&
    !env.STRIPE_ENABLED &&
    !env.LIQPAY_ENABLED &&
    !env.PLATA_ENABLED
  ) {
    warnings.push(
      "No billing provider is enabled in production (STRIPE_ENABLED, LIQPAY_ENABLED, PLATA_ENABLED all false). `requirePlan` therefore enforces nothing and every Pro-gated route is open to free users. Enable the provider you actually sell through, or accept that paid gates are off.",
    );
  }

  if (env.AI_MEMORY_ENABLED && !env.VOYAGE_API_KEY) {
    if (isProduction) {
      throw new Error(
        "VOYAGE_API_KEY is required in production when AI_MEMORY_ENABLED=true. Without it embedding-calls throw MissingVoyageApiKeyError on first request (HTTP 503 у /api/ai-memory/recall, BullMQ skip у ingest) — fail-loud at boot instead of silently shipping a half-wired feature. Set the key from voyageai.com → API keys, або вимкни `AI_MEMORY_ENABLED=false` доки key не буде доступний. Activation runbook: docs/work/specs/launch/tech/ai-memory-activation.md.",
      );
    }
    warnings.push(
      "AI_MEMORY_ENABLED=true but VOYAGE_API_KEY is not set — embedding calls will throw MissingVoyageApiKeyError on the first request. Set VOYAGE_API_KEY or disable AI_MEMORY_ENABLED.",
    );
  }

  if (isProduction && env.AI_QUOTA_DISABLED) {
    throw new Error(
      "AI_QUOTA_DISABLED MUST NOT be set in production. It disables every per-user / per-IP AI cap and lets clients burn the entire Anthropic budget. If you really need this in production (e.g. emergency disable of the quota subsystem itself), unset NODE_ENV / APP_ENV for that run, document the reason in the runbook, and remove the override immediately after.",
    );
  }

  if (isProduction) {
    const leftoverPats: string[] = [];
    if (process.env["OPENCLAW_GITHUB_PAT"]) {
      leftoverPats.push("OPENCLAW_GITHUB_PAT");
    }
    if (process.env["Git_PAT"]) {
      leftoverPats.push("Git_PAT");
    }
    if (leftoverPats.length > 0) {
      throw new Error(
        `Hard Rule #20 violated: ${leftoverPats.join(", ")} present in production. Remove the legacy PAT(s) from the secret-store — the OpenClaw Gateway is decommissioned and no component authenticates with these tokens. See docs/start/instructions/rotate-secrets.md.`,
      );
    }
  }

  if (env.MONO_WEBHOOK_ENABLED) {
    if (!env.MONO_TOKEN_ENC_KEYS && !env.MONO_TOKEN_ENC_KEY) {
      throw new Error(
        "MONO_TOKEN_ENC_KEY (or MONO_TOKEN_ENC_KEYS) is required when MONO_WEBHOOK_ENABLED=true. Must be 32-byte hex (64 chars).",
      );
    }
    try {
      parseKeyRing({
        keysCsv: env.MONO_TOKEN_ENC_KEYS,
        currentVersion: env.MONO_TOKEN_ENC_KEY_CURRENT_VERSION,
        legacyKey: env.MONO_TOKEN_ENC_KEY,
        envName: "MONO_TOKEN_ENC_KEY",
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`MONO_TOKEN_ENC_KEY[S] is invalid: ${detail}`);
    }
    if (!env.PUBLIC_API_BASE_URL) {
      throw new Error(
        "PUBLIC_API_BASE_URL is required when MONO_WEBHOOK_ENABLED=true.",
      );
    }
  }

  if (env.SILPO_ENABLED) {
    if (!env.SILPO_TOKEN_ENC_KEYS && !env.SILPO_TOKEN_ENC_KEY) {
      throw new Error(
        "SILPO_TOKEN_ENC_KEY (or SILPO_TOKEN_ENC_KEYS) is required when SILPO_ENABLED=true. Must be 32-byte hex (64 chars).",
      );
    }
    try {
      parseKeyRing({
        keysCsv: env.SILPO_TOKEN_ENC_KEYS,
        currentVersion: env.SILPO_TOKEN_ENC_KEY_CURRENT_VERSION,
        legacyKey: env.SILPO_TOKEN_ENC_KEY,
        envName: "SILPO_TOKEN_ENC_KEY",
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`SILPO_TOKEN_ENC_KEY[S] is invalid: ${detail}`);
    }
    if (!env.SILPO_OAUTH_CLIENT_ID) {
      throw new Error(
        "SILPO_OAUTH_CLIENT_ID is required when SILPO_ENABLED=true (one-time Dynamic Client Registration output — see docs/engineering/integrations/env-vars.md § Silpo MCP).",
      );
    }
    if (!env.PUBLIC_API_BASE_URL) {
      throw new Error(
        "PUBLIC_API_BASE_URL is required when SILPO_ENABLED=true (OAuth callback URL).",
      );
    }
  }

  const hasKeyRing = Boolean(
    env.BETTER_AUTH_TOKEN_ENC_KEYS || env.BETTER_AUTH_TOKEN_ENC_KEY,
  );
  if (hasKeyRing) {
    try {
      parseKeyRing({
        keysCsv: env.BETTER_AUTH_TOKEN_ENC_KEYS,
        currentVersion: env.BETTER_AUTH_TOKEN_ENC_KEY_CURRENT_VERSION,
        legacyKey: env.BETTER_AUTH_TOKEN_ENC_KEY,
        envName: "BETTER_AUTH_TOKEN_ENC_KEY",
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`BETTER_AUTH_TOKEN_ENC_KEY[S] is invalid: ${detail}`);
    }
  } else if (isProduction && env.DATABASE_URL) {
    throw new Error(
      "BETTER_AUTH_TOKEN_ENC_KEY (or _KEYS) is required in production. Generate one with `openssl rand -hex 32`.",
    );
  } else if (env.DATABASE_URL) {
    warnings.push(
      "BETTER_AUTH_TOKEN_ENC_KEY is not set — OAuth tokens will be stored as plaintext (insecure; allowed in dev only).",
    );
  }

  // AIP-20260805-B27: порожній HMAC-секрет при увімкненому прапорці —
  // throw у проді, warning поза ним. Деталі в webhookHmacStartup.ts.
  checkWebhookHmacPosture(env, isProduction, warnings);

  if (isProduction && !env.SENTRY_DSN) {
    throw new Error(
      "SENTRY_DSN is required in production. Without it server exceptions are invisible — the Sentry → n8n → Telegram alert chain never fires while /health stays green. Copy the DSN from sentry.io → Project Settings → Client Keys (DSN). For a deliberate no-Sentry run, unset NODE_ENV/APP_ENV for that run and document the reason in the runbook.",
    );
  } else if (!env.SENTRY_DSN) {
    warnings.push("SENTRY_DSN is not set — error tracking is disabled.");
  }

  if (warnings.length > 0) {
    for (const w of warnings) console.warn(`[env_warning] ${w}`);
  }
}
