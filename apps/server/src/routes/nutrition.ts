import { Router } from "express";
import type { Pool } from "pg";
import {
  rateLimitExpress,
  requireAiQuota,
  requireLlmUpstream,
  requireSession,
  setModule,
} from "../http/index.js";
import { requireFeature } from "../modules/billing/index.js";
import {
  requireHealthConsent,
  scrubHealthFieldsWithoutConsent,
} from "../lib/healthConsent.js";
import analyzePhoto from "../modules/nutrition/analyze-photo.js";
import parsePantry from "../modules/nutrition/parse-pantry.js";
import refinePhoto from "../modules/nutrition/refine-photo.js";
import photoFeedback from "../modules/nutrition/photo-feedback.js";
import { requireRefineGrantOrQuota } from "../modules/nutrition/photoRefineGrant.js";
import recommendRecipes from "../modules/nutrition/recommend-recipes.js";
import weekPlan from "../modules/nutrition/week-plan.js";
import backupUpload from "../modules/nutrition/backup-upload.js";
import backupDownload from "../modules/nutrition/backup-download.js";
import dayPlan from "../modules/nutrition/day-plan.js";
import shoppingList from "../modules/nutrition/shopping-list.js";
import {
  reportContributionHandler,
  saveContributionHandler,
  withdrawContributionHandler,
} from "../modules/nutrition/contributions.js";
import analyzeLabel from "../modules/nutrition/analyze-label.js";
import {
  resolveCategoryCacheHandler,
  resolveNamesCost,
} from "../modules/nutrition/category-cache.js";

/**
 * Усі `/api/nutrition/*` endpoint-и мають спільний set guard-ів:
 *   - `setModule("nutrition")` — для логера/метрик
 *   - pre-auth IP-лімітер ("api:nutrition:ip") — стоїть ПЕРЕД
 *     `requireSession()`. `requireSession()` на невдачі шле 401 і не кличе
 *     `next()`, тож без цього гейта безсесійний флуд (відсутня/підроблена
 *     кука) взагалі не діставався б до per-user бакета нижче, а
 *     `getSessionUser` усе одно робить lookup у session-store на кожен
 *     такий запит. Окремий `key` (суфікс `:ip`), ліміт 600/хв = 5×
 *     per-user 120/хв.
 *   - `requireSession()` — лише авторизовані користувачі (cookie або Bearer)
 *   - broad rate-limit ("api:nutrition") — гасить shotgun-атаки, per-user
 *     (`requireSession()` стоїть ПЕРЕД лімітером, щоб `rateLimitSubject`
 *     бачив `req.user.id`, а не фолбечився на IP — PR-A3)
 *
 * Per-endpoint rate-limit + AI-guards навішуємо нижче: backup-endpoint-и не
 * ходять у Anthropic і не мають тратити квоту, тому `requireAnthropicKey` /
 * `requireAiQuota` до них не застосовуємо.
 *
 * Пакетування за реєстром доступу (`docs/work/specs/access-tiers.md`):
 *   - `analyze-photo` списує 1 з окремого тижневого відра фото (`week:photo`,
 *     Free 3 на тиждень) і не чіпає спільні дії. `refine-photo` того самого
 *     знімка нічого не списує (це продовження тієї самої дії; «той самий»
 *     сервер визначає за SHA-256 кадру з analyze за останні 24 год), а refine
 *     іншого кадру списує те саме відро фото.
 *   - `week-plan` тільки для Premium (`requireFeature("nutrition.weekPlan")`),
 *     гейт стоїть ПЕРЕД квотою, щоб Free отримав 402 до списання.
 *   - Решта nutrition-AI (денний план, рецепти, покупки, комора) коштує 1 дію
 *     з тижневих `ai.actions`.
 */
export function createNutritionRouter({ pool }: { pool: Pool }): Router {
  const r = Router();
  r.use("/api/nutrition", setModule("nutrition"));
  r.use(
    "/api/nutrition",
    rateLimitExpress({
      key: "api:nutrition:ip",
      limit: 600,
      windowMs: 60_000,
    }),
  );
  // requireSession() йде ПЕРЕД per-user rateLimitExpress навмисно (рецидив
  // знахідки B31, PR-A3 у `docs/work/specs/audits/2026-09-13-product-full-review.md`):
  // `rateLimitSubject` (`http/rateLimit.ts`) читає `req.user.id` і
  // фолбечиться на `ip:<addr>` лише коли сесії немає. Якщо лімітер стоїть ДО
  // requireSession, `req.user` завжди unset у момент перевірки — бакет
  // завжди per-IP. Див. еталон у `chat.ts`.
  r.use("/api/nutrition", requireSession());
  r.use(
    "/api/nutrition",
    rateLimitExpress({ key: "api:nutrition", limit: 120, windowMs: 60_000 }),
  );

  // Два різні гейти, бо два різні транспорти — і це не косметика.
  //
  // `analyze-photo` / `refine-photo` кличуть `anthropicMessages()` напряму
  // (їм потрібен `image`-блок), тож ключ їм треба той, який обере
  // `pickTransport()` під `VISION_VIA_OPENROUTER`. Решта йде через
  // `getLLMProvider()` з `LLM_NUTRITION_PROVIDER`, який fail-soft віддає
  // `StubProvider` без потрібного ключа — тобто 200 із заглушкою замість
  // помилки. Спільний `requireAnthropicKey()` не описував ЖОДЕН із двох
  // випадків: питав про ключ, який під дефолтним шлюзом не використовується.
  // Докстрінг `requireLlmUpstream`, знахідка B31 у решті роутів.
  const aiText = [requireLlmUpstream("nutrition"), requireAiQuota()];

  // Vision API call (~5–10s upstream, ~10–20KB image upload). Cost 3 makes
  // a 20-token bucket effectively ~6 photo-analyses per minute. See
  // `RateLimitOptions.cost`.
  r.post(
    "/api/nutrition/analyze-photo",
    rateLimitExpress({
      key: "nutrition:analyze-photo",
      limit: 20,
      windowMs: 60_000,
      cost: () => 3,
    }),
    // Фото страв — дані про здоровʼя (GDPR Art. 9, `privacyDocument.ts`). Гейт
    // стоїть ПЕРЕД квотою: людина, якій треба дати згоду, не платить за це.
    requireHealthConsent(),
    requireLlmUpstream("vision"),
    requireAiQuota("photo"),
    analyzePhoto,
  );
  r.post(
    "/api/nutrition/parse-pantry",
    rateLimitExpress({
      key: "nutrition:parse-pantry",
      limit: 60,
      windowMs: 60_000,
    }),
    ...aiText,
    parsePantry,
  );
  // Same Vision shape as analyze-photo — same cost (3).
  r.post(
    "/api/nutrition/refine-photo",
    rateLimitExpress({
      key: "nutrition:refine-photo",
      limit: 20,
      windowMs: 60_000,
      cost: () => 3,
    }),
    requireHealthConsent(),
    requireLlmUpstream("vision"),
    // Refine ТОГО САМОГО знімка нічого не списує (ADR-0100): сервер впізнає
    // його за SHA-256 кадру, який analyze-photo успішно проаналізував для цього
    // користувача за останні 24 год. Будь-який інший кадр коштує 1 фото з
    // `week:photo`, як analyze: без цього refine з порожнім `prior_result` був
    // безкоштовним повним vision-аналізом довільного фото (sec-14).
    requireRefineGrantOrQuota(),
    refinePhoto,
  );
  // Версія людини для датасету фото страв (міграція 189): малий JSON із
  // SHA-256 кадру, без моделі й без квоти. Згоду на збір перевірено ще на
  // analyze-photo: без неї рядка для кадру просто немає.
  r.post(
    "/api/nutrition/photo-feedback",
    rateLimitExpress({
      key: "nutrition:photo-feedback",
      limit: 30,
      windowMs: 60_000,
    }),
    photoFeedback,
  );
  // Anthropic text generation — medium-weight (~5–8s, smaller payloads
  // than chat-stream). Cost 2.
  r.post(
    "/api/nutrition/recommend-recipes",
    rateLimitExpress({
      key: "nutrition:recommend-recipes",
      limit: 20,
      windowMs: 60_000,
      cost: () => 2,
    }),
    scrubHealthFieldsWithoutConsent(),
    ...aiText,
    recommendRecipes,
  );
  // Heaviest plan — generates 7 days of meals at once (~10–15s, larger
  // prompt). Cost 3 leaves the bucket at ~3 plans/min before tightening.
  r.post(
    "/api/nutrition/week-plan",
    rateLimitExpress({
      key: "nutrition:week-plan",
      limit: 10,
      windowMs: 60_000,
      cost: () => 3,
    }),
    requireFeature(pool, "nutrition.weekPlan"),
    scrubHealthFieldsWithoutConsent(),
    ...aiText,
    weekPlan,
  );
  // Day plan is ~3× lighter than week-plan — cost 2.
  r.post(
    "/api/nutrition/day-plan",
    rateLimitExpress({
      key: "nutrition:day-plan",
      limit: 15,
      windowMs: 60_000,
      cost: () => 2,
    }),
    // День-план будується від КБЖВ-цілей: це калорії, тобто дані про здоровʼя.
    requireHealthConsent(),
    ...aiText,
    dayPlan,
  );
  r.post(
    "/api/nutrition/shopping-list",
    rateLimitExpress({
      key: "nutrition:shopping-list",
      limit: 12,
      windowMs: 60_000,
    }),
    ...aiText,
    shoppingList,
  );
  // Спільний кеш категорій комори (фаза Б спеки pantry-categorization-ai).
  // Фонова категоризація НЕ списує AI-дії користувача: він її не запускав і не
  // бачить (§8, тихе уточнення). Тому тут немає `requireAiQuota` і
  // `requireLlmUpstream`: без ключа моделі кеш-хіти віддаються як завжди, а
  // відсутні лишаються `pending`. Витрати стримують бюджет-стоп, годинна
  // стеля викликів і паралельність резолвера (`pantryCategoryResolver.ts`), а
  // тут: хвилинний бакет запитів і добовий бакет НАЗВ (cost = кількість
  // назв), щоб один акаунт не прогнав через модель тисячі вигаданих рядків.
  r.post(
    "/api/nutrition/category-cache/resolve",
    rateLimitExpress({
      key: "nutrition:category-resolve",
      limit: 20,
      windowMs: 60_000,
    }),
    rateLimitExpress({
      key: "nutrition:category-resolve:names-daily",
      limit: 600,
      windowMs: 24 * 60 * 60_000,
      // Без бакета за IP (рішення власника 2026-12-12): без
      // `SERGEANT_CLIENT_IP_SECRET` (rel-03) усі веб-користувачі за одним
      // вузлом Vercel ділили б його, і фонове уточнення мовчки вимикалось би
      // для всіх. Витрати на модель і так тримають годинна стеля викликів і
      // бюджет-стоп резолвера.
      cost: resolveNamesCost,
    }),
    resolveCategoryCacheHandler,
  );
  // Спільна база продуктів (спека `nutrition-shared-products.md`). Без моделі
  // й квот: лише запис у Postgres. Сесія вже обовʼязкова вище (Р2: анонім не
  // ділиться).
  const contributionsLimit = rateLimitExpress({
    key: "nutrition:contributions",
    limit: 20,
    windowMs: 60_000,
  });
  r.put(
    "/api/nutrition/contributions/:barcode",
    contributionsLimit,
    saveContributionHandler,
  );
  r.delete(
    "/api/nutrition/contributions/:barcode",
    contributionsLimit,
    withdrawContributionHandler,
  );
  r.post(
    "/api/nutrition/contributions/:barcode/report",
    contributionsLimit,
    reportContributionHandler,
  );
  // Розпізнавання етикетки (Р6, Р10, Р11 спеки): той самий vision-транспорт,
  // що й фото страв, але окреме тижневе відро `week:label` (Free 10) і БЕЗ
  // `requireHealthConsent()`: етикетка упаковки не є даними про здоровʼя
  // людини (рішення власника 2026-12-14).
  r.post(
    "/api/nutrition/analyze-label",
    rateLimitExpress({
      key: "nutrition:analyze-label",
      limit: 20,
      windowMs: 60_000,
      cost: () => 3,
    }),
    requireLlmUpstream("vision"),
    requireAiQuota("label"),
    analyzeLabel,
  );
  r.post(
    "/api/nutrition/backup-upload",
    rateLimitExpress({
      key: "nutrition:backup-upload",
      limit: 20,
      windowMs: 60_000,
    }),
    backupUpload,
  );
  r.post(
    "/api/nutrition/backup-download",
    rateLimitExpress({
      key: "nutrition:backup-download",
      limit: 30,
      windowMs: 60_000,
    }),
    backupDownload,
  );
  return r;
}
