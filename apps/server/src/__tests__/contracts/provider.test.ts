// Provider-side contract verification for PR-42 (Pact contract testing).
//
// Loads the consumer-produced pact file from `packages/api-client/pacts/`
// and **replays each interaction against the real `createApp()` server**
// via supertest. Each handler's response (status + body) must match the
// pact's `response` block exactly.
//
// Why this exists alongside `pnpm api:check-openapi`:
//
//   - OpenAPI/Zod-types ensure **type-level** sync (compile-time).
//   - Pact ensures **wire-level** sync at runtime — the actual HTTP
//     response bytes from the route equal what the consumer expects.
//
// If the consumer's pact diverges from the real handler output (because
// either side was refactored without updating the other), this test
// fails before the PR can merge.
//
// **Coverage:** the pact file has 73 consumer interactions across 49
// unique routes, including the chat-usage extension, the
// billing/privat/finyk consumer expansion (2026-08-04), the
// preferences/profile consumer expansion (2026-08-04, pre-beta
// schema-debt audit: `healthDataConsent` + write-through `/api/me/profile`),
// the `activeModules` three-state expansion (2026-08-05, browser-audit
// finding B2 / migration 116 — three extra `/api/v1/me/preferences`
// interactions: `null` / `[]` / ordered array), and the receipt-scan +
// bulk-import consumer expansion (2026-08-17 — 14 interactions across 9
// new `/api/v1/finyk/{receipts,import}/*` routes), plus the
// other-bank-statement expansion (2026-08-25 — 2 interactions on ALREADY
// covered routes, no new route: `statement/preview` accepting the raw
// file (`file_base64`, XLSX/HTML-as-`.xls`/CSV in any encoding) and
// `screenshot/analyze` explaining an EMPTY draft via `dropped`/`truncated`).
// Of those, 11 routes are fully-verified here via supertest replay against
// `createApp()`:
//
//   - GET  /api/v1/me                       (hub persona)
//   - GET  /api/v1/me/preferences           (settings persona, healthDataConsent)
//   - GET  /api/v1/me/profile                (settings persona, defaults-not-404)
//   - PUT  /api/v1/me/profile                (settings persona, write-through roundtrip)
//   - GET  /api/v1/mono/accounts             (finyk persona, bigint coercion)
//   - GET  /api/v1/mono/sync-state           (finyk persona)
//   - GET  /api/v1/mono/transactions         (finyk persona, bigint coercion)
//   - GET  /api/v1/coach/memory              (hub persona)
//   - GET  /api/v1/barcode                   (nutrition persona)
//   - POST /api/v1/push/register             (fizruk persona, ios sibling)
//   - POST /api/v1/nutrition/day-plan        (nutrition persona, Anthropic-stubbed)
//
// The remaining 8 routes (`/api/v1/chat`, `/api/v1/chat/usage`,
// `/api/v1/nutrition/analyze-photo`, `/api/v1/food-search`, `/api/v2/sync/pull`,
// `/api/v2/sync/push`, `/api/v2/sync/snapshot`, `/api/v1/nutrition/parse-pantry`) are covered by the consumer pact but
// skipped on the provider side here because their handler chains require
// streaming or vision Anthropic stubs, full v2 sync log fixtures, or
// upstream/timeout simulation that are already covered by dedicated
// tests in `apps/server/src/modules/chat/*.test.ts`,
// `apps/server/src/modules/nutrition/*.test.ts`, and
// `apps/server/src/modules/sync/*.test.ts`. See
// `docs/engineering/architecture/api-contracts.md § Extending coverage`.
//
// The 8 remaining receipt-scan/bulk-import routes are likewise `it.todo`
// gap-marked below (§ "Finyk receipt-scan + bulk-import — explicit gap
// markers"): 5 of those handlers run multi-statement Postgres
// transactions (some with `SAVEPOINT`) and/or call an external service
// (DPS `chkAll`, the vision LLM) — replaying them here would duplicate
// the mock chains already exercised, against the SAME real handlers and
// SAME `.parse()` calls against the SAME `@sergeant/shared` schemas, by
// `apps/server/src/modules/finyk/{receipts,import}/*.test.ts` (every one
// of those tests calls the handler directly and inspects `res.body`/
// `res.statusCode` — i.e. the "real serializer" runtime proof already
// exists there, just not replayed via this pact file).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import request from "supertest";
import type { ImportCommitResponse } from "@sergeant/shared";
import { makeXlsx } from "@sergeant/tabular-import/__fixtures__/makeXlsx";

// ── Mocks (must be hoisted ABOVE `import { createApp }`) ─────────────────────

const { mockPool, queryMock, getSessionUserMock, invokeLLMMock } = vi.hoisted(
  () => {
    // Some handlers (`/api/mono/sync-state`, anything gated by the
    // Anthropic stack) read env vars at MODULE-LOAD time, not per-request.
    // Set them here so the imports below see a consistent configuration.
    process.env["MONO_WEBHOOK_ENABLED"] = "true";
    process.env["ANTHROPIC_API_KEY"] = "sk-pact-replay";
    process.env["AI_QUOTA_DISABLED"] = "true";
    // Провайдерний шар нижче замоканий у `{ name: "stub" }`, тож оголошуємо
    // це і в конфізі. Доти конфіг казав `openrouter` (дефолт) без ключа
    // шлюзу, а працювало воно лише тому, що `getLLMProvider()` fail-soft
    // підмінював провайдера заглушкою — збіг, а не намір. Гейт
    // `requireLlmUpstream("nutrition")` тепер читає саме цю змінну.
    process.env["LLM_NUTRITION_PROVIDER"] = "stub";

    const queryMock = vi.fn().mockResolvedValue({ rows: [{ "?column?": 1 }] });
    const mockPool = {
      query: queryMock,
      connect: vi.fn(),
      on: vi.fn(),
      totalCount: 0,
      idleCount: 0,
      waitingCount: 0,
    };
    const getSessionUserMock = vi.fn().mockResolvedValue(null);
    const invokeLLMMock = vi.fn();
    return { mockPool, queryMock, getSessionUserMock, invokeLLMMock };
  },
);

// Гейт вікна видалення в `requireSession` ходить у глобальний пул за
// міткою; тест його не мокає, тож без заглушки маршрут падав у 500 або
// з'їдав чужі `mockResolvedValueOnce`.
vi.mock("../../modules/me/dataRights.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../modules/me/dataRights.js")>()),
  getAccountDeletionStatus: vi.fn(async () => ({ pending: false })),
}));

vi.mock("./../../db.js", () => ({
  default: mockPool,
  pool: mockPool,
  query: queryMock,
  // RLS-контекст прозорий: `fn` отримує той самий мок, SQL-виклики не міняються.
  withUserContext: (_userId: string, fn: (db: unknown) => unknown) =>
    fn(mockPool),
  ensureSchema: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("./../../auth.js", () => ({
  auth: { handler: async () => new Response(null, { status: 404 }) },
  getSessionUser: getSessionUserMock,
  getSessionUserSoft: vi.fn().mockResolvedValue(null),
}));

// `rateLimitExpress` writes to `rate_limit_buckets` before the handler
// runs, polluting `queryMock.mock.calls[0]`. The rate-limiter itself is
// covered by `http/rateLimit.test.ts`; here we bypass it so the
// pact-replay assertions hit the handler SQL directly.
vi.mock("./../../http/rateLimit.js", async () => {
  const actual = await vi.importActual<
    typeof import("./../../http/rateLimit.js")
  >("./../../http/rateLimit.js");
  return {
    ...actual,
    rateLimitExpress: () => (_req: unknown, _res: unknown, next: () => void) =>
      next(),
  };
});

// Day-plan replay goes through `invokeLLM()` (nutrition uses
// `LLM_NUTRITION_PROVIDER`, default openrouter → stub without a key).
// Mock the provider layer — same pattern as `day-plan.test.ts`.
vi.mock("./../../lib/llm/provider.js", () => ({
  getLLMProvider: vi.fn(() => ({ name: "stub" })),
  invokeLLM: invokeLLMMock,
}));

import { createApp } from "./../../app.js";
import type { Mock } from "vitest";

const invokeLLM = invokeLLMMock as unknown as Mock;

// ── Pact file loading ────────────────────────────────────────────────────────

const HERE = fileURLToPath(new URL(".", import.meta.url));
const PACT_FILE = path.resolve(
  HERE,
  "../../../../../packages/api-client/pacts/sergeant-api-client-sergeant-server.json",
);

interface PactInteraction {
  description: string;
  providerStates?: { name: string }[];
  request: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: unknown;
  };
  response: {
    status: number;
    headers?: Record<string, string>;
    body?: unknown;
  };
}

interface PactFile {
  consumer: { name: string };
  provider: { name: string };
  interactions: PactInteraction[];
}

/**
 * AI-CONTEXT: consumer-тести @sergeant/api-client ПЕРЕЗАПИСУЮТЬ той самий
 * PACT_FILE під час свого прогону (PactV4 пише не-атомарно). Паралельний
 * turbo-запуск (`--concurrency=2`) зрідка читав файл посеред запису —
 * «SyntaxError: Unexpected end of JSON input» (CI-флейк, уперше зловлений
 * на PR #820 з web-only діфом). Структурний фікс — turbo.json:
 * `@sergeant/server#test` тепер dependsOn `@sergeant/api-client#test`,
 * тож provider-верифікація стартує лише ПІСЛЯ завершення consumer-запису.
 */
function loadPact(): PactFile {
  if (!fs.existsSync(PACT_FILE)) {
    throw new Error(
      `Pact file not found at ${PACT_FILE}. Run the consumer tests first:\n` +
        `  pnpm --filter @sergeant/api-client test -- src/__tests__/contracts/`,
    );
  }
  return JSON.parse(fs.readFileSync(PACT_FILE, "utf8")) as PactFile;
}

function findInteraction(
  pact: PactFile,
  method: string,
  pathStr: string,
): PactInteraction {
  const match = pact.interactions.find(
    (i) => i.request.method === method && i.request.path === pathStr,
  );
  if (!match) {
    throw new Error(
      `No interaction in pact for ${method} ${pathStr}. ` +
        `Pact has: ${pact.interactions
          .map((i) => `${i.request.method} ${i.request.path}`)
          .join(", ")}`,
    );
  }
  return match;
}

/**
 * `GET /api/v1/me/preferences` has two consumer interactions (consented +
 * legacy-server-without-healthDataConsent). `findInteraction` only returns
 * the first method+path match, so this variant additionally filters by a
 * substring of `description` for the routes where more than one
 * interaction shares the same method+path.
 */
function findInteractionByDescription(
  pact: PactFile,
  method: string,
  pathStr: string,
  descriptionIncludes: string,
): PactInteraction {
  const match = pact.interactions.find(
    (i) =>
      i.request.method === method &&
      i.request.path === pathStr &&
      i.description.includes(descriptionIncludes),
  );
  if (!match) {
    throw new Error(
      `No interaction in pact for ${method} ${pathStr} matching description "${descriptionIncludes}".`,
    );
  }
  return match;
}

// ── Test env / mock reset ────────────────────────────────────────────────────

// `ENV_KEYS` here are the per-test env vars (VAPID is module-load-once but
// safe to reset between tests; everything else cleared too). The
// MONO_WEBHOOK_ENABLED / ANTHROPIC_API_KEY / AI_QUOTA_DISABLED trio is
// pinned at module-load by `vi.hoisted` above — those persist for the
// whole file so the `env` singleton + the requireAnthropicKey/Quota
// middlewares see them unconditionally.
const ENV_KEYS = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_EMAIL"];
const savedEnv: Record<string, string | undefined> = {};
for (const k of ENV_KEYS) savedEnv[k] = process.env[k];

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockResolvedValue({ rows: [{ "?column?": 1 }] });
  getSessionUserMock.mockReset();
  getSessionUserMock.mockResolvedValue(null);
  invokeLLM.mockReset();
  for (const k of ENV_KEYS) delete process.env[k];
});

afterAll(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

// ── Replay tests ─────────────────────────────────────────────────────────────

const pact = loadPact();

describe("Pact provider replay — consumer=sergeant-api-client, provider=sergeant-server", () => {
  it("pact file has 101 expected consumer interactions across 58 routes", () => {
    expect(pact.consumer.name).toBe("sergeant-api-client");
    expect(pact.provider.name).toBe("sergeant-server");
    // 75, не 73: +2 інтеракції 2026-08-25 на ВЖЕ покритих маршрутах
    // (файлова гілка `statement/preview` і порожній draft
    // `screenshot/analyze` із причиною) — `expectedRoutes` нижче не росте.
    // 76, не 75: +1 інтеракція на НОВОМУ маршруті `import/recent` (#930),
    // тож цього разу росте і `expectedRoutes`.
    // 79, не 76: +3 інтеракції `hubPrefs` (PR-S13, міграція 137) на вже
    // покритому `GET /api/v1/me/preferences` — дзеркально до трьох, які
    // свого часу додав `activeModules`. Маршрут той самий, тож
    // `expectedRoutes` не росте: змінилась лише кількість інтеракцій.
    // 80, не 79: +1 інтеракція на вже покритому
    // `GET /api/v1/silpo/sync-state` — третій стан, якого контракт доти не
    // знав узагалі: підключено, але синк ПАДАЄ. Саме його відсутність на
    // дроті й робила два тижні мертвого синку невидимими (міграція 138).
    // Маршрут той самий, тож `expectedRoutes` не росте.
    // 81, не 80: ще одна на тому ж маршруті — відповідь СТАРОГО сервера,
    // без полів провалу. Web і server деплояться окремо, тож це не
    // гіпотетичний випадок, а вікно між двома деплоями.
    // 84, не 81: +3 інтеракції на НОВИХ маршрутах silpo — `PUT
    // /silpo/settings` і пара `pantry-claim` / `pantry-release` (кожен по
    // одній), тож росте і `expectedRoutes`.
    // 86, не 84: +2 інтеракції billing на ВЖЕ покритих маршрутах —
    // `GET /billing/status` зі `subscription.cancelAtPeriodEnd: true` і
    // `POST /billing/cancel` → 409 `NO_ACTIVE_SUBSCRIPTION`. Маршрути ті
    // самі, тож `expectedRoutes` не росте.
    // 87, не 86: +1 інтеракція на ВЖЕ покритому `statement/preview`
    // (logic-06): `mapping.creditCol` для виписок Дебет/Кредит.
    // `expectedRoutes` не росте.
    // 89, не 87: +2 інтеракції billing на ВЖЕ покритому `POST /billing/checkout`
    // (data-21): 409 `ALREADY_SUBSCRIBED` і 409 `CHECKOUT_PENDING`.
    // `expectedRoutes` не росте.
    // 90, не 89: +1 інтеракція на НОВОМУ маршруті `GET /api/v2/sync/state-hash`
    // (ADR-0106, крок 1), тож росте і `expectedRoutes`.
    // 93, не 90: +3 інтеракції ADR-0105 §3 - `410 sync_cursor_expired` на
    // вже покритому `GET /api/v2/sync/pull` і дві сторінки НОВОГО маршруту
    // `GET /api/v2/sync/snapshot` (росте й `expectedRoutes`). Обидва sync-
    // маршрути на провайдері не реплеяться (див. шапку файлу): поведінку
    // тримають `modules/sync/syncOpLogFloor.test.ts` і
    // `syncV2Snapshot.integration.test.ts`.
    // 96, не 93: +3 інтеракції ручного Premium (спека
    // manual-premium-request.md) - `access.manualAccess` на вже покритому
    // `GET /billing/status` і дві на НОВОМУ маршруті
    // `POST /billing/manual-access` (200 і 409), тож росте й `expectedRoutes`.
    // 97, не 96: +1 інтеракція на вже покритому `POST /api/v2/sync/push`
    // (data-51): `client_ts` у результаті `applied`, коли сервер обрізав
    // годинник пристрою. `expectedRoutes` не росте; поведінку тримає
    // `modules/sync/syncV2.test.ts`.
    // 98, не 97: +1 інтеракція на вже покритому `GET /mono/transactions`
    // (finyk-fx-nbu.md): операція валютної картки з `amountUah` і курсом
    // НБУ. `expectedRoutes` не росте.
    // 101, не 98: +3 інтеракції спеки silpo-pantry-confirm.md - пара на
    // НОВОМУ маршруті `/silpo/pantry-skips` (GET і POST, росте
    // `expectedRoutes`) і `pantry-release` з порожнім `itemIds` на вже
    // покритому маршруті.
    // 105, не 101: +4 інтеракції на НОВИХ маршрутах AI-ендпоінтів Харчування
    // (`refine-photo`, `recommend-recipes`, `week-plan`, `shopping-list`),
    // які раніше не мали пакту; росте й `expectedRoutes`. На провайдері не
    // реплеяться (Anthropic/vision-стаби): поведінку тримають
    // `modules/nutrition/*.test.ts`.
    // 111, не 105: +6 інтеракцій на 3 НОВИХ маршрутах одноразових нагадувань
    // з чату (`/reminders`: POST x3, GET x1, DELETE x2; росте й
    // `expectedRoutes`). На провайдері не реплеяться (потрібні стан
    // підписок і таблиця `chat_reminders`): поведінку тримає
    // `modules/reminders/chatReminders.test.ts`.
    // 112, не 111: +1 інтеракція на НОВОМУ маршруті позначки «чек уже в
    // коморі» (`POST /finyk/receipts/501/pantry-applied`, міграція 183). На
    // провайдері не реплеїться, як і решта чек-скану: поведінку тримає
    // `modules/finyk/receipts/pantryApplied.test.ts`.
    // 113, не 112: +1 інтеракція на НОВОМУ маршруті спільного кешу категорій
    // комори (фаза Б pantry-categorization-ai: `POST
    // /nutrition/category-cache/resolve`); росте й `expectedRoutes`. Дзеркала
    // (`GET`) немає свідомо: вільні назви несуть персональні дані. На
    // провайдері не реплеїться (потрібні таблиця кешу й резолвер моделі):
    // поведінку тримають
    // `modules/nutrition/category-cache.test.ts` і
    // `pantryCategoryCache.integration.test.ts`.
    // 115, не 113: +2 інтеракції на НОВОМУ маршруті розпізнавання вкладень
    // чату (`POST /chat/attachments/recognize`: змішана пачка і 403 без
    // згоди; росте й `expectedRoutes`). На провайдері не реплеїться (зоровий
    // виклик моделі): поведінку тримає `modules/attachments/recognize.test.ts`.
    // 118, не 115: +1 інтеракція на тому ж маршруті розпізнавання (PDF понад
    // 10 сторінок, 400 до моделі) і +2 на НОВОМУ маршруті таблиць
    // (`POST /chat/attachments/table`: сітка Strong і 422 не журнал
    // тренувань; росте й `expectedRoutes`). На провайдері не реплеїться
    // (виклик моделі): поведінку тримає `modules/attachments/table.test.ts`.
    // 119, не 118: +1 інтеракція на НОВОМУ маршруті кроку 5 каскаду
    // категорій Фініка (етап 2 finyk-smart-categorization: `POST
    // /finyk/merchant-categories/resolve`); росте й `expectedRoutes`. На
    // провайдері не реплеїться (потрібні таблиця кешу й резолвер моделі):
    // поведінку тримає `modules/finyk/merchantCategory/handler.test.ts`.
    // 122, не 119: +3 інтеракції на НОВИХ маршрутах спільної бази продуктів
    // і фото етикетки (spec nutrition-shared-products: `PUT
    // /nutrition/contributions/:barcode`, `POST .../report`, `POST
    // /nutrition/analyze-label`); росте й `expectedRoutes`. На провайдері не
    // реплеїться (таблиці внесків, виклик моделі): поведінку тримають
    // `modules/nutrition/productContributions.test.ts`, `analyze-label.test.ts`
    // і `http/crossUserIsolation.test.ts`.
    // 123, не 122: +1 інтеракція на НОВОМУ маршруті курсу НБУ на дату (спека
    // finyk-saved-fx-at-contribution: `POST /finyk/nbu-rates`); росте й
    // `expectedRoutes`. На провайдері не реплеїться (кеш `nbu_fx_rate` і
    // зовнішній НБУ): поведінку тримають `modules/fx/ratesHandler.test.ts` і
    // `modules/fx/nbuRate.test.ts`.
    expect(pact.interactions).toHaveLength(123);
    const expectedRoutes = new Set([
      // PR-42 baseline (5)
      "GET /api/v1/me",
      "GET /api/v1/mono/accounts",
      "GET /api/v1/mono/jars",
      "POST /api/v1/push/register",
      "POST /api/v1/nutrition/analyze-photo",
      "POST /api/v1/chat",
      // persona-extend (5)
      "GET /api/v1/mono/sync-state",
      "GET /api/v1/mono/transactions",
      "GET /api/v1/coach/memory",
      "GET /api/v1/barcode",
      "GET /api/v1/chat/usage",
      "POST /api/v1/nutrition/day-plan",
      // sync-v2 + food-search + parse-pantry extension (4)
      "GET /api/v1/food-search",
      "GET /api/v2/sync/pull",
      "POST /api/v2/sync/push",
      // ADR-0105 §3.3: знімок стану (1 маршрут, 2 інтеракції).
      "GET /api/v2/sync/snapshot",
      "POST /api/v1/nutrition/parse-pantry",
      // решта AI-ендпоінтів Харчування (4 інтеракції / 4 маршрути)
      "POST /api/v1/nutrition/refine-photo",
      "POST /api/v1/nutrition/recommend-recipes",
      "POST /api/v1/nutrition/week-plan",
      "POST /api/v1/nutrition/shopping-list",
      // спільний кеш категорій комори, фаза Б (1 інтеракція / 1 маршрут)
      "POST /api/v1/nutrition/category-cache/resolve",
      // billing + privat + finyk consumer expansion (10)
      "GET /api/v1/billing/providers",
      "GET /api/v1/billing/status",
      "POST /api/v1/billing/cancel",
      "POST /api/v1/billing/checkout",
      "POST /api/v1/billing/portal",
      "GET /api/v1/privat",
      "GET /api/v1/privat/status",
      "POST /api/v1/privat/connect",
      "POST /api/v1/privat/disconnect",
      "POST /api/v1/finyk/manual-expenses",
      // крок 5 каскаду категорій Фініка (1 інтеракція / 1 маршрут)
      "POST /api/v1/finyk/merchant-categories/resolve",
      // курс НБУ на дату для внесків у валютні активи (1 / 1)
      "POST /api/v1/finyk/nbu-rates",
      // preferences/profile consumer expansion (3) — pre-beta schema-debt
      // audit (2026-08-04): healthDataConsent + write-through user_profile.
      "GET /api/v1/me/preferences",
      "GET /api/v1/me/profile",
      "PUT /api/v1/me/profile",
      // activeModules (міграція 116, знахідка B2 браузерного аудиту
      // 2026-08-05) додала 3 інтеракції на вже наявний
      // `GET /api/v1/me/preferences` — маршрут той самий, тож набір
      // маршрутів не змінився, змінилась лише їх кількість (41 → 44).
      //
      // Receipt-scan + bulk-import consumer expansion (9 new routes, 14
      // interactions — 2026-08-17): receipt-scan v1
      // (`packages/api-client/src/__tests__/contracts/
      // finyk-receipts.contract.test.ts`) + Фаза 2 масового ведення
      // (`.../finyk-import.contract.test.ts`).
      "POST /api/v1/finyk/receipts/lookup",
      "POST /api/v1/finyk/receipts/analyze",
      "POST /api/v1/finyk/receipts",
      "GET /api/v1/finyk/receipts/501",
      "POST /api/v1/finyk/receipts/501/pantry-applied",
      "POST /api/v1/finyk/import/screenshot/analyze",
      "POST /api/v1/finyk/import/statement/preview",
      "POST /api/v1/finyk/import/commit",
      "GET /api/v1/finyk/import/batches/88",
      "DELETE /api/v1/finyk/import/batches/88",
      // плашка «залий документи» в Огляді Фініка (#930): 1 інтеракція /
      // 1 новий маршрут — дати останніх успішних батчів (75 → 76, 49 → 50).
      "GET /api/v1/finyk/import/recent",
      // silpo розлінк хибної пари (аудит 2026-08-24): 1 інтеракція / 1 маршрут
      "DELETE /api/v1/silpo/receipts/link/mono-tx-1",
      // silpo ручне привʼязування + «Повернути» (2026-08-25): 1 / 1
      "POST /api/v1/silpo/receipts/link/mono-tx-1",
      // silpo walking-skeleton (PR #819): 7 інтеракцій / 6 маршрутів
      // (sync-state має і success-, і disabled-інтеракцію; 44 → 51).
      "GET /api/v1/silpo/receipts",
      "GET /api/v1/silpo/receipts/rcpt-pact-0001",
      "GET /api/v1/silpo/sync-state",
      "POST /api/v1/silpo/disconnect",
      "POST /api/v1/silpo/sync",
      "POST /api/v1/silpo/wipe",
      // silpo кошик, трек G (PR #819): 5 інтеракцій / 3 маршрути
      // (preview має matched- і unmatched-інтеракцію, cart — звичайний,
      // порожній і schema-drift варіанти; 51 → 56).
      //
      // +1 інтеракція на вже наявний `GET /api/v1/silpo/receipts`
      // (фільтр `?transactionId=`, раунд-4 ревʼю) — маршрут той самий,
      // тож набір маршрутів не змінився, лише кількість інтеракцій.
      "GET /api/v1/silpo/cart",
      "POST /api/v1/silpo/cart/preview",
      "POST /api/v1/silpo/cart/apply",
      // silpo налаштування і комора: 3 інтеракції / 3 маршрути
      "PUT /api/v1/silpo/settings",
      "POST /api/v1/silpo/receipts/rcpt-pact-0001/pantry-claim",
      "POST /api/v1/silpo/receipts/rcpt-pact-0001/pantry-release",
      // «зазвичай не додаєш» (silpo-pantry-confirm.md): 2 інтеракції / 2 маршрути
      "GET /api/v1/silpo/pantry-skips",
      "POST /api/v1/silpo/pantry-skips",
      // хеш стану sync (ADR-0106, крок 1): 1 інтеракція / 1 маршрут
      "GET /api/v2/sync/state-hash",
      // ручний Premium з пейволу: 2 інтеракції / 1 новий маршрут
      "POST /api/v1/billing/manual-access",
      // одноразові нагадування з чату: 6 інтеракцій / 3 маршрути
      "POST /api/v1/reminders",
      "GET /api/v1/reminders",
      "DELETE /api/v1/reminders/7b0e4f7a-3c1d-4d6e-9a52-0f6a1c2b3d4e",
      // розпізнавання вкладень чату: 2 інтеракції / 1 маршрут
      "POST /api/v1/chat/attachments/recognize",
      // таблиці тренувань із чату: 2 інтеракції / 1 маршрут
      "POST /api/v1/chat/attachments/table",
      // спільна база продуктів і фото етикетки: 3 інтеракції / 3 маршрути
      "PUT /api/v1/nutrition/contributions/4820222760249",
      "POST /api/v1/nutrition/contributions/4820222760249/report",
      "POST /api/v1/nutrition/analyze-label",
    ]);
    const actualRoutes = new Set(
      pact.interactions.map((i) => `${i.request.method} ${i.request.path}`),
    );
    expect(actualRoutes).toEqual(expectedRoutes);
  });

  // ── GET /api/v1/me ─────────────────────────────────────────────────────────
  it("GET /api/v1/me replays against the real handler (hub persona)", async () => {
    const interaction = findInteraction(pact, "GET", "/api/v1/me");
    const expected = interaction.response.body as {
      user: {
        id: string;
        email: string;
        name: string;
        image: string | null;
        emailVerified: boolean;
        createdAt: string;
      };
    };

    // Translate the pact's expected response into the shape Better Auth's
    // `getSessionUser()` would have returned for the same user — the route
    // flattens this into the wire shape (matching the pact).
    getSessionUserMock.mockResolvedValueOnce({
      id: expected.user.id,
      email: expected.user.email,
      name: expected.user.name,
      image: expected.user.image,
      emailVerified: expected.user.emailVerified,
      createdAt: new Date(expected.user.createdAt),
    });

    const app = createApp();
    const res = await request(app)
      .get(interaction.request.path)
      .set("Authorization", "Bearer pact-replay");

    expect(res.status).toBe(interaction.response.status);
    expect(res.body).toEqual(expected);
  });

  // ── GET /api/v1/me/preferences ─────────────────────────────────────────────
  //
  // Single SELECT against `user_preferences`. Replays the "consented"
  // interaction (`healthDataConsent: true`) — the sibling "legacy server"
  // interaction is a pure consumer-side default-fallback test (no server
  // round-trip to replay: an old DB row simply has the column, migration
  // 111 backfills `DEFAULT false`).
  it("GET /api/v1/me/preferences replays against the real handler (settings persona, healthDataConsent)", async () => {
    const interaction = findInteractionByDescription(
      pact,
      "GET",
      "/api/v1/me/preferences",
      "consented",
    );
    const expected = interaction.response.body as {
      analytics: boolean;
      aiMemory: boolean;
      pushNotifications: boolean;
      sergeantNudges: boolean;
      pushDailyCap: number;
      healthDataConsent: boolean;
      aiTrainingConsent: boolean;
      activeModules: string[] | null;
      hubPrefs: Record<string, unknown> | null;
      timeZone: string | null;
      quietHoursEnabled: boolean;
      quietHoursStartMin: number;
      quietHoursEndMin: number;
      pushMonoTransactions: boolean;
      pushFinykAlerts: boolean;
      updatedAt: string | null;
    };

    getSessionUserMock.mockResolvedValue({ id: "user-pact-001" });
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          analytics: expected.analytics,
          ai_memory: expected.aiMemory,
          push_notifications: expected.pushNotifications,
          sergeant_nudges: expected.sergeantNudges,
          push_daily_cap: expected.pushDailyCap,
          health_data_consent: expected.healthDataConsent,
          // Міграція 189: згода на збір фото для навчання моделі.
          ai_training_consent: expected.aiTrainingConsent,
          // Nullable-колонка без DEFAULT (міграція 116): персона pact-а
          // ще не робила вибору модулів, тож `pg` віддає `null`, а
          // серіалізатор — `activeModules: null` («сервер не знає
          // вибору»), НЕ `[]` («вибір є і він порожній»).
          active_modules: expected.activeModules,
          // Nullable-колонка без DEFAULT (міграція 137), та сама трійця
          // станів, що в `active_modules` вище: персона pact-а ще не
          // синхронізувала налаштування хаба, тож `pg` віддає `null`, а
          // серіалізатор — `hubPrefs: null` («сервер не знає, лиши
          // локальні»), НЕ `{}` («знає, і всі дефолтні»).
          hub_prefs: expected.hubPrefs,
          // Міграція 168: пояс, тихі години і тумблер Monobank.
          time_zone: expected.timeZone,
          quiet_hours_enabled: expected.quietHoursEnabled,
          quiet_hours_start_min: expected.quietHoursStartMin,
          quiet_hours_end_min: expected.quietHoursEndMin,
          push_mono_transactions: expected.pushMonoTransactions,
          // Міграція 175: тумблер push Фініка.
          push_finyk_alerts: expected.pushFinykAlerts,
          updated_at: expected.updatedAt,
        },
      ],
    });

    const app = createApp();
    const res = await request(app)
      .get(interaction.request.path)
      .set("Authorization", "Bearer pact-replay");

    expect(res.status).toBe(interaction.response.status);
    expect(res.body).toEqual(expected);
    expect(typeof res.body.healthDataConsent).toBe("boolean");
    // Ключ мусить бути присутній навіть коли вибору немає — на цьому
    // тримається три-станова семантика на клієнті.
    expect(res.body).toHaveProperty("activeModules", null);
    // Те саме для `hubPrefs`: ключ мусить бути присутній навіть коли
    // серверних налаштувань немає — інакше клієнт не відрізнить «не знаю»
    // від «знаю, і все дефолтне», і затре локальні налаштування.
    expect(res.body).toHaveProperty("hubPrefs", null);
    // Міграція 168: ключі присутні завжди - веб за їх відсутністю впізнає
    // старий сервер і не показує контролів, які нічого не зберегли б.
    expect(res.body).toHaveProperty("timeZone", "America/New_York");
    expect(res.body).toHaveProperty("pushMonoTransactions", false);
  });

  // ── GET /api/v1/me/profile ─────────────────────────────────────────────────
  //
  // Write-through singleton (migration 115, NOT oplog-sync). No
  // `user_profile` row for this pact persona → the handler's "defaults,
  // not 404" branch fires: `{ profile: {}, updatedAt: null }`.
  it("GET /api/v1/me/profile replays against the real handler (settings persona, defaults-not-404)", async () => {
    const interaction = findInteraction(pact, "GET", "/api/v1/me/profile");
    const expected = interaction.response.body as {
      profile: Record<string, unknown>;
      updatedAt: string | null;
    };

    getSessionUserMock.mockResolvedValue({ id: "user-pact-003" });
    queryMock.mockResolvedValueOnce({ rows: [] });

    const app = createApp();
    const res = await request(app)
      .get(interaction.request.path)
      .set("Authorization", "Bearer pact-replay");

    expect(res.status).toBe(interaction.response.status);
    expect(res.body).toEqual(expected);
  });

  // ── PUT /api/v1/me/profile ─────────────────────────────────────────────────
  //
  // Single INSERT ... ON CONFLICT DO UPDATE ... RETURNING against
  // `user_profile`. The pact locks a small biometrics payload roundtrip.
  it("PUT /api/v1/me/profile replays against the real handler (settings persona, write-through roundtrip)", async () => {
    const interaction = findInteraction(pact, "PUT", "/api/v1/me/profile");
    const expected = interaction.response.body as {
      profile: Record<string, unknown>;
      updatedAt: string | null;
    };
    const sentBody = interaction.request.body as {
      profile: Record<string, unknown>;
    };

    getSessionUserMock.mockResolvedValue({ id: "user-pact-003" });
    // `upsertUserProfile` пише в транзакції (LWW-гард `memoryBank`):
    // BEGIN, SELECT … FOR UPDATE, INSERT … RETURNING, COMMIT на клієнті пулу.
    const client = {
      query: vi.fn(async (sql: string) =>
        String(sql).includes("RETURNING payload")
          ? {
              rows: [
                { payload: expected.profile, updated_at: expected.updatedAt },
              ],
            }
          : { rows: [] },
      ),
      release: vi.fn(),
    };
    mockPool.connect.mockResolvedValueOnce(client);

    const app = createApp();
    const res = await request(app)
      .put(interaction.request.path)
      .set("Authorization", "Bearer pact-replay")
      .set("X-Requested-With", "XMLHttpRequest")
      .send(sentBody);

    expect(res.status).toBe(interaction.response.status);
    expect(res.body).toEqual(expected);
    expect(typeof res.body.updatedAt).toBe("string");
  });

  // ── GET /api/v1/mono/accounts ──────────────────────────────────────────────
  it("GET /api/v1/mono/accounts replays against the real handler (finyk persona)", async () => {
    const interaction = findInteraction(pact, "GET", "/api/v1/mono/accounts");
    const expected = interaction.response.body as Array<{
      userId: string;
      monoAccountId: string;
      sendId: string | null;
      type: string | null;
      currencyCode: number;
      cashbackType: string | null;
      maskedPan: string[];
      iban: string | null;
      balance: number | null;
      creditLimit: number | null;
      lastSeenAt: string;
    }>;

    getSessionUserMock.mockResolvedValue({ id: expected[0]!.userId });
    // The handler runs ONE SELECT against `mono_account`. Return canned
    // rows that, after `normalizeMonoAccount` + zod parse, equal the
    // pact's expected response.
    queryMock.mockResolvedValueOnce({
      rows: expected.map((acct) => ({
        userId: acct.userId,
        monoAccountId: acct.monoAccountId,
        sendId: acct.sendId,
        type: acct.type,
        currencyCode: acct.currencyCode,
        cashbackType: acct.cashbackType,
        maskedPan: acct.maskedPan,
        iban: acct.iban,
        // `pg` returns bigint as string. Force-string the canned rows
        // so the normalizer's `toNumberOrNull` actually gets exercised
        // (the very Hard-Rule #1 coercion the contract guards against).
        balance: String(acct.balance),
        creditLimit: String(acct.creditLimit),
        lastSeenAt: acct.lastSeenAt,
      })),
    });

    const app = createApp();
    const res = await request(app)
      .get(interaction.request.path)
      .set("Authorization", "Bearer pact-replay");

    expect(res.status).toBe(interaction.response.status);
    expect(res.body).toEqual(expected);
    // Confirm the bigint-string → number coercion happened in the
    // serializer, not via test luck.
    expect(typeof res.body[0].balance).toBe("number");
  });

  // ── POST /api/v1/push/register (ios variant) ───────────────────────────────
  //
  // The pact currently encodes the **web** variant. Replaying that
  // verbatim requires `VAPID_PUBLIC_KEY` + `VAPID_PRIVATE_KEY` set
  // BEFORE the `apps/server/src/modules/push/push.ts` module is loaded
  // (vapidReady is computed at module-load). Because vitest mocks load
  // alongside the test file, we can't reliably manipulate that
  // module-load env in a hermetic way here.
  //
  // Instead we assert that **a parallel ios request — same auth /
  // contract envelope, different platform field — round-trips through
  // the production handler**. The push-register web case is fully
  // covered at the schema-level by the pact's request validation +
  // `apps/server/src/routes/apiV1.test.ts` (which exercises the same
  // path under vapid-disabled config and asserts the validation
  // boundary).
  it("POST /api/v1/push/register replays the platform=ios sibling-shape (fizruk persona)", async () => {
    const interaction = findInteraction(pact, "POST", "/api/v1/push/register");
    expect(interaction.response.status).toBe(200);

    getSessionUserMock.mockResolvedValue({ id: "user-pact-001" });
    queryMock.mockResolvedValue({ rowCount: 1, rows: [] });

    const app = createApp();
    const res = await request(app)
      .post("/api/v1/push/register")
      .set("Authorization", "Bearer pact-replay")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ platform: "ios", token: "t".repeat(64) });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, platform: "ios" });
    // The pact's web-shape and this ios-shape share the
    // `{ ok: true, platform }` envelope — verifying the envelope here
    // guards the consumer-side `PushRegisterResponseSchema` from drift
    // for all three platforms.
    expect(res.body.ok).toBe(true);
  });

  // ── GET /api/v1/mono/sync-state ────────────────────────────────────────────
  //
  // Handler runs **two** sequential SQL reads against `pool.query`:
  //   1) SELECT status, webhook_registered_at, last_event_at, last_backfill_at, created_at FROM mono_connection
  //   2) SELECT COUNT(*)::text AS count FROM mono_account
  //
  // We canned-respond in order so the handler assembles the exact wire
  // shape the consumer pact declared. Gated behind `MONO_WEBHOOK_ENABLED`
  // (pinned via `vi.hoisted` at the top of this file).
  it("GET /api/v1/mono/sync-state replays against the real handler (finyk persona)", async () => {
    const interaction = findInteraction(pact, "GET", "/api/v1/mono/sync-state");
    const expected = interaction.response.body as {
      status: string;
      webhookActive: boolean;
      lastEventAt: string | null;
      lastBackfillAt: string | null;
      accountsCount: number;
      connectedAt?: string | null;
    };

    getSessionUserMock.mockResolvedValue({ id: "user-pact-001" });
    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            status: expected.status,
            created_at: expected.connectedAt
              ? new Date(expected.connectedAt)
              : null,
            // webhookActive=true iff status='active' AND webhook_registered_at != null.
            webhook_registered_at: expected.webhookActive
              ? new Date("2026-05-10T00:00:00.000Z")
              : null,
            last_event_at: expected.lastEventAt,
            last_backfill_at: expected.lastBackfillAt,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ count: String(expected.accountsCount) }],
      });

    const app = createApp();
    const res = await request(app)
      .get(interaction.request.path)
      .set("Authorization", "Bearer pact-replay");

    expect(res.status).toBe(interaction.response.status);
    expect(res.body).toEqual(expected);
  });

  // ── GET /api/v1/mono/transactions ──────────────────────────────────────────
  //
  // Single SELECT against `mono_transaction`. We feed the handler stringified
  // bigint columns (just like `pg` itself does in production) so the
  // `normalizeMonoTransaction` coercion + Zod parse are actually exercised
  // — Hard Rule #1 sibling-test for the transactions path.
  it("GET /api/v1/mono/transactions replays against the real handler (finyk persona)", async () => {
    const interaction = findInteractionByDescription(
      pact,
      "GET",
      "/api/v1/mono/transactions",
      "with limit=2 and a date range",
    );
    interface PactTx {
      userId: string;
      monoAccountId: string;
      monoTxId: string;
      time: string;
      amount: number;
      operationAmount: number;
      currencyCode: number;
      mcc: number | null;
      originalMcc: number | null;
      hold: boolean | null;
      description: string | null;
      comment: string | null;
      cashbackAmount: number | null;
      commissionRate: number | null;
      balance: number | null;
      receiptId: string | null;
      invoiceId: string | null;
      counterEdrpou: string | null;
      counterIban: string | null;
      counterName: string | null;
      categorySlug: string | null;
      categoryOverridden: boolean;
      source: string;
      receivedAt: string;
    }
    const expected = interaction.response.body as {
      data: PactTx[];
      nextCursor: string | null;
    };

    getSessionUserMock.mockResolvedValue({ id: expected.data[0]!.userId });

    // The handler asks for `LIMIT $N` with `limit + 1` (cursor-pagination
    // peek). When we return `expected.data.length` rows (== limit), the
    // handler decides `hasMore=false` and the nextCursor is `null`. Our
    // pact says nextCursor="tx-pact-0002" (the second row's id), which
    // means hasMore=TRUE; so we must return one extra peek row that the
    // handler will trim off before serialising. Build that here.
    const peekRow = {
      ...expected.data[expected.data.length - 1]!,
      monoTxId: expected.data[expected.data.length - 1]!.monoTxId + "-peek",
    };
    const sqlRows = [...expected.data, peekRow].map((tx) => ({
      userId: tx.userId,
      monoAccountId: tx.monoAccountId,
      monoTxId: tx.monoTxId,
      time: tx.time,
      // `pg` returns bigint columns as **strings**. Force-string the
      // bigint-typed fields so the normaliser's `toNumberOrNull` is
      // actually exercised (otherwise the test "passes" by accident on
      // typeof number).
      amount: String(tx.amount),
      operationAmount: String(tx.operationAmount),
      currencyCode: tx.currencyCode,
      mcc: tx.mcc,
      originalMcc: tx.originalMcc,
      hold: tx.hold,
      description: tx.description,
      comment: tx.comment,
      cashbackAmount:
        tx.cashbackAmount == null ? null : String(tx.cashbackAmount),
      commissionRate:
        tx.commissionRate == null ? null : String(tx.commissionRate),
      balance: tx.balance == null ? null : String(tx.balance),
      receiptId: tx.receiptId,
      invoiceId: tx.invoiceId,
      counterEdrpou: tx.counterEdrpou,
      counterIban: tx.counterIban,
      counterName: tx.counterName,
      categorySlug: tx.categorySlug,
      categoryOverridden: tx.categoryOverridden,
      source: tx.source,
      receivedAt: tx.receivedAt,
    }));
    // Перший запит - добір `amount_uah` (finyk-fx-nbu.md): валютних рядків
    // без гривневої суми немає.
    queryMock.mockResolvedValueOnce({ rows: [] });
    queryMock.mockResolvedValueOnce({ rows: sqlRows });
    queryMock.mockResolvedValueOnce({ rows: [] }); // надгробки deletedIds

    const app = createApp();
    const res = await request(app)
      .get(interaction.request.path)
      .query({ from: "2026-05-01", to: "2026-05-13", limit: "2" })
      .set("Authorization", "Bearer pact-replay");

    expect(res.status).toBe(interaction.response.status);
    expect(res.body).toEqual(expected);
    // Coercion didn't fall through to "stringified number".
    expect(typeof res.body.data[0].amount).toBe("number");
    expect(typeof res.body.data[0].balance).toBe("number");
  });

  // Операція USD-картки з гривневою сумою за курсом НБУ (finyk-fx-nbu.md):
  // `amount_uah` (BIGINT) і `uah_per_unit` (NUMERIC) `pg` віддає рядками,
  // тож перевіряємо і коерсію, і зборку `fxRate` нормалізатором.
  it("GET /api/v1/mono/transactions replays the USD-account row priced at the NBU rate", async () => {
    const interaction = findInteractionByDescription(
      pact,
      "GET",
      "/api/v1/mono/transactions",
      "for a USD-account transaction",
    );
    const expected = interaction.response.body as {
      data: Array<
        Record<string, unknown> & {
          userId: string;
          amount: number;
          operationAmount: number;
          balance: number;
          amountUah: number;
          fxRate: { uahPerUnit: number; date: string };
        }
      >;
      nextCursor: string | null;
    };
    getSessionUserMock.mockResolvedValue({ id: expected.data[0]!.userId });
    const sqlRows = expected.data.map(({ fxRate, ...tx }) => ({
      ...tx,
      amount: String(tx.amount),
      operationAmount: String(tx.operationAmount),
      balance: String(tx.balance),
      amountUah: String(tx.amountUah),
      fxUahPerUnit: fxRate.uahPerUnit.toFixed(6),
      fxDate: fxRate.date,
    }));
    queryMock.mockResolvedValueOnce({ rows: [] });
    queryMock.mockResolvedValueOnce({ rows: sqlRows });
    queryMock.mockResolvedValueOnce({ rows: [] }); // надгробки deletedIds

    const app = createApp();
    const res = await request(app)
      .get(interaction.request.path)
      .query({ limit: "1" })
      .set("Authorization", "Bearer pact-replay");

    expect(res.status).toBe(interaction.response.status);
    expect(res.body).toEqual(expected);
    expect(typeof res.body.data[0].amountUah).toBe("number");
  });

  // ── GET /api/v1/coach/memory ───────────────────────────────────────────────
  //
  // Single SELECT against `coach_memory WHERE user_id=$1`. Returns either
  // `{ok:true, memory:null}` (no row) or `{ok:true, memory:<jsonb>}`. The
  // contract locks the second variant so the weeklyDigests envelope is
  // pinned for the hub-side `useCoachInsight` consumer.
  it("GET /api/v1/coach/memory replays against the real handler (hub persona)", async () => {
    const interaction = findInteraction(pact, "GET", "/api/v1/coach/memory");
    const expected = interaction.response.body as {
      ok: boolean;
      memory: unknown;
    };

    getSessionUserMock.mockResolvedValue({ id: "user-pact-001" });
    queryMock.mockResolvedValueOnce({
      rows: [{ data: expected.memory }],
    });

    const app = createApp();
    const res = await request(app)
      .get(interaction.request.path)
      .set("Authorization", "Bearer pact-replay");

    expect(res.status).toBe(interaction.response.status);
    expect(res.body).toEqual(expected);
  });

  // ── GET /api/v1/barcode ────────────────────────────────────────────────────
  //
  // Open Food Facts / USDA / UPCitemdb-backed handler. We don't want to
  // hit upstream during contract replay, so we stub `globalThis.fetch`
  // to return a canned OFF response. The handler's OFF branch fires
  // first; on success the cascade short-circuits and the OFF product is
  // returned, matching the pact's success envelope.
  it("GET /api/v1/barcode replays against the real handler (nutrition persona)", async () => {
    const interaction = findInteraction(pact, "GET", "/api/v1/barcode");
    const expected = interaction.response.body as {
      product: {
        name: string;
        brand: string | null;
        kcal_100g: number | null;
        protein_100g: number | null;
        fat_100g: number | null;
        carbs_100g: number | null;
        servingSize: string | null;
        servingGrams: number | null;
        source: "off" | "usda" | "upcitemdb";
        partial?: boolean;
        imageUrl?: string | null;
        nutrients?: {
          fiber_100g: number | null;
          sugars_100g: number | null;
          saturatedFat_100g: number | null;
          salt_100g: number | null;
          alcohol_100g: number | null;
        };
      };
    };

    // OFF JSON envelope. `status:1` + a `product` whose `nutriments` and
    // `serving_*` fields normalise into the pact's expected product.
    // `normalizeOFFBarcode` prefers `product_name_uk` over `product_name`
    // — we use the UK name field to match production behaviour.
    const offResponse = {
      status: 1,
      product: {
        product_name_uk: expected.product.name,
        product_name: expected.product.name,
        brands: expected.product.brand,
        // Нутрієнти теж їдуть із пакта, а не вписані тут окремо: інакше
        // мок і очікування розійшлися б, і тест перестав би бути доказом
        // того, що ці поля справді проходять шлях OFF → нормалізатор →
        // відповідь. `saturated-fat_100g` — саме з дефісом, так його
        // називає OFF.
        nutriments: {
          "energy-kcal_100g": expected.product.kcal_100g,
          proteins_100g: expected.product.protein_100g,
          fat_100g: expected.product.fat_100g,
          carbohydrates_100g: expected.product.carbs_100g,
          fiber_100g: expected.product.nutrients?.fiber_100g ?? null,
          sugars_100g: expected.product.nutrients?.sugars_100g ?? null,
          "saturated-fat_100g":
            expected.product.nutrients?.saturatedFat_100g ?? null,
          salt_100g: expected.product.nutrients?.salt_100g ?? null,
          alcohol_100g: expected.product.nutrients?.alcohol_100g ?? null,
        },
        serving_size: expected.product.servingSize,
        serving_quantity: expected.product.servingGrams,
        // Найдрібніший варіант — саме його бере нормалізатор першим.
        image_front_small_url: expected.product.imageUrl ?? undefined,
      },
    };

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify(offResponse), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    try {
      const app = createApp();
      const res = await request(app)
        .get(interaction.request.path)
        .query({ barcode: "4820010840443" })
        .set("Authorization", "Bearer pact-replay");

      expect(res.status).toBe(interaction.response.status);
      expect(res.body).toEqual(expected);
      expect(res.body.product.source).toBe("off");
      // Sanity: the OFF upstream was hit exactly once (USDA/UPCitemdb
      // would be additional fetch calls — they must not be reached).
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  // ── POST /api/v1/nutrition/day-plan (Anthropic-stubbed) ────────────────────
  //
  // LLM-gated. We stub `invokeLLM` to return the canned plan JSON the
  // consumer pact recorded. The pact's `rawText: null` enforces that the
  // handler's "JSON parse succeeded" branch fires (otherwise rawText would
  // be the raw model output). `AI_QUOTA_DISABLED=true` +
  // `ANTHROPIC_API_KEY=…` are pinned at module load via `vi.hoisted`.
  it("POST /api/v1/nutrition/day-plan replays against the real handler with Anthropic stub (nutrition persona)", async () => {
    const interaction = findInteraction(
      pact,
      "POST",
      "/api/v1/nutrition/day-plan",
    );
    const expected = interaction.response.body as {
      plan: {
        meals: Array<{
          type: string;
          label: string;
          name: string;
          description: string;
          ingredients: string[];
          kcal: number | null;
          protein_g: number | null;
          fat_g: number | null;
          carbs_g: number | null;
        }>;
        totalKcal: number | null;
        totalProtein_g: number | null;
        totalFat_g: number | null;
        totalCarbs_g: number | null;
        note: string;
      };
      rawText: string | null;
    };

    getSessionUserMock.mockResolvedValue({ id: "user-pact-001" });
    // КБЖВ-план стоїть за `requireHealthConsent()` (#1250): без згоди на
    // дані про здоровʼя роут віддає 403. Контракт описує людину, що згоду
    // дала, тож перший запит у БД (перевірка згоди) її й повертає.
    queryMock.mockResolvedValueOnce({
      rows: [{ health_data_consent: true }],
    });
    // The pact envelope is `{ plan, rawText: null }`. The day-plan
    // handler builds that envelope from the normalised plan + the raw
    // model output — for rawText to be `null` the model JSON must
    // already match the plan shape so `extractJsonFromText` succeeds.
    // We hand the mock exactly that JSON.
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify(expected.plan),
    });

    const app = createApp();
    const res = await request(app)
      .post(interaction.request.path)
      .set("Authorization", "Bearer pact-replay")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        targets: { kcal: 2000, protein_g: 120, fat_g: 70, carbs_g: 220 },
        pantry: [
          { name: "milk", qty: 1, unit: "L" },
          { name: "oats", qty: 500, unit: "g" },
          { name: "eggs", qty: 6, unit: "pcs" },
        ],
        locale: "uk-UA",
      });

    expect(res.status).toBe(interaction.response.status);
    expect(res.body).toEqual(expected);
    // Sanity: the LLM stub was actually called (no real upstream). Pact-
    // фікстура детерміновано далека від цілей макро (>25%), тож хендлер робить
    // рівно ОДНУ повторну спробу (D6); стаб її не обслуговує, і віддається
    // перша відповідь. Поведінку повтору тримають тести `day-plan.test.ts`.
    expect(invokeLLM).toHaveBeenCalledTimes(2);
  });

  // ── AI-flow endpoints — explicit gap markers ───────────────────────────────
  //
  // The remaining two interactions in the pact (chat, nutrition
  // analyze-photo) live behind Anthropic + AI-quota guards. Adding
  // full-handler replay here would duplicate the mock chains already
  // maintained in:
  //   - `apps/server/src/modules/chat/chat.test.ts`
  //   - `apps/server/src/modules/nutrition/*.test.ts`
  //
  // We instead lock the pact contract to a fixed expected wire-shape
  // and leave a `todo` marker so future maintenance knows where to
  // extend coverage. See `docs/engineering/architecture/api-contracts.md
  // § Extending coverage`.
  // `GET /api/v2/sync/state-hash` (ADR-0106): handler за прапорцем і з
  // REPEATABLE READ-транзакцією; форма відповіді перевірена проти справжнього
  // Postgres у `modules/sync/syncV2StateHash.integration.test.ts` і мок-тестом
  // `syncV2StateHash.test.ts`, як і решта sync v2 маршрутів.
  it.todo(
    "GET /api/v2/sync/state-hash — replay against real handler (requires sync table fixtures + SYNC_STATE_HASH_ENABLED)",
  );
  it.todo(
    "POST /api/v1/chat — replay against real chat handler (requires streaming Anthropic stub)",
  );
  it.todo(
    "POST /api/v1/nutrition/analyze-photo — replay against real handler (requires vision Anthropic stub)",
  );

  // ── Finyk receipt-scan + bulk-import — explicit gap markers ────────────────
  //
  // 8 remaining routes added by the receipt-scan v1 +
  // "Масове ведення" consumer expansion. Some handlers call an
  // external service (DPS `chkAll` XML lookup, the vision LLM) or runs a
  // multi-statement Postgres transaction (some with `SAVEPOINT` — the
  // mono-vs-manual-expense link decision in `save.ts`, the mono/dedup
  // tiers in `commit.ts`). Replaying them here would duplicate the mock
  // chains already exercised — against the SAME real handler code and
  // the SAME `.parse()` calls against the `@sergeant/shared` receipts/
  // import zod schemas — by the dedicated handler-level tests below
  // (every one of them calls the exported handler directly and asserts
  // `res.body`/`res.statusCode`, so the "real serializer" runtime proof
  // Hard Rule #3 asks for already exists, just not replayed via this
  // pact file):
  //   - `apps/server/src/modules/finyk/receipts/lookup.test.ts`
  //   - `apps/server/src/modules/finyk/receipts/analyze.test.ts`
  //   - `apps/server/src/modules/finyk/receipts/save.test.ts`
  //   - `apps/server/src/modules/finyk/receipts/get.test.ts`
  //   - `apps/server/src/modules/finyk/import/screenshotAnalyze.test.ts`
  //   - `apps/server/src/modules/finyk/import/commit.test.ts`
  //   - `apps/server/src/modules/finyk/import/batches.test.ts`
  //   - `apps/server/src/routes/finyk.route.test.ts` (auth-guard + wiring)
  it.todo(
    "POST /api/v1/finyk/receipts/lookup — replay against real handler (requires DPS chkAll HTTP stub)",
  );
  it.todo(
    "POST /api/v1/finyk/receipts/analyze — replay against real handler (requires vision LLM stub)",
  );
  it.todo(
    "POST /api/v1/finyk/receipts — replay against real handler (transactional save + mono matcher)",
  );
  it("GET /api/v1/finyk/receipts/{id} replays against the real receipt handler", async () => {
    const interaction = findInteraction(
      pact,
      "GET",
      "/api/v1/finyk/receipts/501",
    );
    const userId = "user-pact-001";
    const storedAt = new Date("2026-01-15T12:35:00.000Z");
    getSessionUserMock.mockResolvedValue({ id: userId });
    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            id: "501",
            user_id: userId,
            source: "dps",
            fiscal_num: "4000123456",
            store_name: "Сільпо",
            store_tax_id: "30363252",
            purchased_at: new Date("2026-01-15T12:32:10.000Z"),
            total_kopiykas: "15000",
            created_at: storedAt,
            updated_at: storedAt,
            pantry_applied_at: null,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: "9001",
            receipt_id: "501",
            position: 1,
            name: "Молоко",
            qty: "1.000",
            price_kopiykas: "3200",
            sum_kopiykas: "3200",
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ tx_kind: "mono", tx_ref: "mono-tx-777" }],
      });

    const res = await request(createApp())
      .get(interaction.request.path)
      .set(interaction.request.headers ?? {});

    expect(res.status).toBe(interaction.response.status);
    expect(res.type).toBe(interaction.response.headers?.["content-type"]);
    expect(res.body).toMatchObject(interaction.response.body as object);
    expect(res.body.receipt).toHaveProperty("pantryAppliedAt", null);
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining("FROM receipts"),
      [501, userId],
    );
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining("FROM receipt_items"),
      [501],
    );
    expect(queryMock).toHaveBeenCalledWith(
      expect.stringContaining("FROM finyk_tx_receipt_links"),
      [501],
    );
  });
  it.todo(
    "POST /api/v1/finyk/import/screenshot/analyze — replay against real handler (requires vision LLM stub)",
  );
  it.each([
    "mono autoprofile",
    "unrecognised format",
    "debit/credit mapping",
    "raw XLSX file",
  ])(
    "POST /api/v1/finyk/import/statement/preview replays %s against the real handler",
    async (variant) => {
      const interaction = findInteractionByDescription(
        pact,
        "POST",
        "/api/v1/finyk/import/statement/preview",
        `(${variant})`,
      );
      const body = { ...(interaction.request.body as Record<string, unknown>) };
      getSessionUserMock.mockResolvedValue({ id: "user-pact-001" });
      queryMock.mockResolvedValue({ rows: [] });
      if (variant === "mono autoprofile") {
        queryMock.mockResolvedValueOnce({
          rows: [
            {
              date: "2026-01-17",
              amount: "120.00",
              kind: "expense",
              count: "1",
            },
          ],
        });
      }
      if (variant === "raw XLSX file") {
        // Pact uses placeholder bytes. Replace them with a real synthetic workbook.
        const cell = (text: string) => ({ kind: "inline" as const, text });
        const workbook = makeXlsx({
          sharedStrings: [],
          rows: [
            [cell("Виписка з рахунку")],
            [cell("Період 01.08.2026 — 25.08.2026")],
            [],
            [
              "Дата",
              "Категорія",
              "Опис операції",
              "Сума в валюті рахунку",
              "Валюта рахунку",
            ].map(cell),
            [
              { kind: "date", serial: 46250 },
              cell("Продукти"),
              cell("АТБ-Маркет"),
              { kind: "number", value: -123.45 },
              cell("UAH"),
            ],
            [
              { kind: "date", serial: 46252 },
              cell("Подорожі"),
              cell("Оплата бронювання"),
              { kind: "number", value: -50 },
              cell("EUR"),
            ],
          ],
        });
        body["file_base64"] = workbook.toString("base64");
      }

      const res = await request(createApp())
        .post(interaction.request.path)
        .set(interaction.request.headers ?? {})
        .set("Authorization", "Bearer pact-replay")
        .set("X-Requested-With", "XMLHttpRequest")
        .send(body);

      expect(res.status).toBe(interaction.response.status);
      expect(res.type).toBe(interaction.response.headers?.["content-type"]);
      expect(res.body).toMatchObject(interaction.response.body as object);
    },
  );
  it("POST /api/v1/finyk/import/commit replays against the real commit handler", async () => {
    const interaction = findInteraction(
      pact,
      "POST",
      "/api/v1/finyk/import/commit",
    );
    const userId = "user-pact-001";
    const storedAt = new Date("2026-01-16T10:00:00.000Z");
    const client = {
      query: vi
        .fn<
          (
            sql: string,
            params?: unknown[],
          ) => Promise<{ rows: unknown[]; rowCount?: number }>
        >()
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // sync op-log lock
        .mockResolvedValueOnce({
          rows: [{ ord: "1", mono_tx_id: "pact-tx-1", day_diff: 0 }],
        })
        .mockImplementationOnce(async (_sql, params) => {
          const [ids, , blobs] = params as [string[], string, string[]];
          return {
            rows: ids.map((id, i) => ({
              id,
              data_json: JSON.parse(blobs[i]!),
              created_at: storedAt,
              updated_at: storedAt,
              deleted_at: null,
              inserted: true,
            })),
          };
        })
        .mockImplementationOnce(async (_sql, params) => {
          const [owner, source, total, created, skipped, rowIds] = params as [
            string,
            string,
            number,
            number,
            number,
            string,
          ];
          return {
            rows: [
              {
                id: "88",
                user_id: owner,
                source,
                status: "completed",
                rows_total: total,
                rows_created: created,
                rows_linked: 0,
                rows_skipped: skipped,
                created_row_ids: JSON.parse(rowIds),
                created_at: storedAt,
                updated_at: storedAt,
              },
            ],
          };
        })
        .mockResolvedValueOnce({ rows: [], rowCount: 2 }) // emitted ops
        .mockResolvedValueOnce({ rows: [] }), // COMMIT
      release: vi.fn(),
    };
    getSessionUserMock.mockResolvedValue({ id: userId });
    mockPool.connect.mockResolvedValueOnce(client);

    const res = await request(createApp())
      .post(interaction.request.path)
      .set(interaction.request.headers ?? {})
      .set("Authorization", "Bearer pact-replay")
      .set("X-Requested-With", "XMLHttpRequest")
      .send(interaction.request.body as Record<string, unknown>);

    expect(res.status).toBe(interaction.response.status);
    expect(res.type).toBe(interaction.response.headers?.["content-type"]);
    const actual = res.body as ImportCommitResponse;
    const expected = interaction.response.body as ImportCommitResponse;
    // Pact uses illustrative row IDs. The provider allocates the real IDs.
    expect({
      ...actual,
      rows: actual.rows.map(({ id: _id, ...row }) => row),
    }).toEqual({
      ...expected,
      rows: expected.rows.map(({ id: _id, ...row }) => row),
    });
    const rowIds = actual.rows.map(({ id }) => id);
    expect(rowIds).toEqual(
      expected.rows.map(() => expect.stringMatching(/^imp1:.+$/)),
    );
    expect(new Set(rowIds).size).toBe(rowIds.length);
    const createdIds = actual.rows
      .filter(({ status }) => status === "created")
      .map(({ id }) => id);
    expect(client.query).toHaveBeenNthCalledWith(
      4,
      expect.stringContaining("INSERT INTO finyk_manual_expenses"),
      [createdIds, userId, expect.any(Array)],
    );
    expect(client.query).toHaveBeenNthCalledWith(
      5,
      expect.stringContaining("INSERT INTO import_batches"),
      [userId, "bank_statement", 3, 2, 1, JSON.stringify(createdIds)],
    );
    expect(client.query).toHaveBeenNthCalledWith(7, "COMMIT");
    expect(client.release).toHaveBeenCalledOnce();
  });
  it("GET /api/v1/finyk/import/batches/{id} replays against the real handler", async () => {
    const interaction = findInteraction(
      pact,
      "GET",
      "/api/v1/finyk/import/batches/88",
    );
    const userId = "user-pact-001";
    const storedAt = new Date("2026-01-16T10:00:00.000Z");
    getSessionUserMock.mockResolvedValue({ id: userId });
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: "88",
          user_id: userId,
          source: "bank_statement",
          status: "completed",
          rows_total: 3,
          rows_created: 2,
          rows_linked: 0,
          rows_skipped: 1,
          created_row_ids: ["imp88:abc", "imp88:def"],
          created_at: storedAt,
          updated_at: storedAt,
        },
      ],
    });

    const res = await request(createApp())
      .get(interaction.request.path)
      .set(interaction.request.headers ?? {});

    expect(res.status).toBe(interaction.response.status);
    expect(res.type).toBe(interaction.response.headers?.["content-type"]);
    expect(res.body).toMatchObject(interaction.response.body as object);
    expect(queryMock).toHaveBeenCalledWith(expect.any(String), [88, userId]);
  });
  it("DELETE /api/v1/finyk/import/batches/{id} replays against the real undo handler", async () => {
    const interaction = findInteraction(
      pact,
      "DELETE",
      "/api/v1/finyk/import/batches/88",
    );
    const userId = "user-pact-001";
    const createdAt = new Date("2026-01-16T10:00:00.000Z");
    const undoneAt = new Date("2026-01-16T10:05:00.000Z");
    const rowIds = ["imp88:abc", "imp88:def"];
    const batch = {
      id: "88",
      user_id: userId,
      source: "bank_statement",
      status: "completed",
      rows_total: 3,
      rows_created: 2,
      rows_linked: 0,
      rows_skipped: 1,
      created_row_ids: rowIds,
      created_at: createdAt,
      updated_at: createdAt,
    };
    const client = {
      query: vi
        .fn()
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // sync op-log lock
        .mockResolvedValueOnce({ rows: [batch] })
        .mockResolvedValueOnce({
          rows: rowIds.map((id) => ({ id, deleted_at: undoneAt })),
          rowCount: rowIds.length,
        })
        .mockResolvedValueOnce({ rows: [], rowCount: rowIds.length }) // emitted delete ops
        .mockResolvedValueOnce({
          rows: [{ ...batch, status: "undone", updated_at: undoneAt }],
        })
        .mockResolvedValueOnce({ rows: [] }), // COMMIT
      release: vi.fn(),
    };
    getSessionUserMock.mockResolvedValue({ id: userId });
    mockPool.connect.mockResolvedValueOnce(client);

    const res = await request(createApp())
      .delete(interaction.request.path)
      .set(interaction.request.headers ?? {})
      .set("Authorization", "Bearer pact-replay")
      .set("X-Requested-With", "XMLHttpRequest");

    expect(res.status).toBe(interaction.response.status);
    expect(res.type).toBe(interaction.response.headers?.["content-type"]);
    expect(res.body).toEqual(interaction.response.body);
    expect(client.query).toHaveBeenNthCalledWith(
      3,
      expect.stringContaining("FOR UPDATE"),
      [88, userId],
    );
    expect(client.query).toHaveBeenNthCalledWith(
      4,
      expect.stringContaining("UPDATE finyk_manual_expenses"),
      [userId, rowIds],
    );
    expect(client.query).toHaveBeenNthCalledWith(7, "COMMIT");
    expect(client.release).toHaveBeenCalledOnce();
  });
});
