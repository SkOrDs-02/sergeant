# Pino logging redaction policy

> **Last touched:** 2026-12-14 by @claude (хеш-censor на всі ключі з суфіксом `userId`/`user_id` і `actorId`, числові ID теж хешуються; раніше 2026-09-16, W4: hash-censor для явного `userId`/`user_id`). **Next review:** 2027-11-15.
> **Status:** Active.
> **Hard rule:** [#21 — Pino redaction policy enforced](../../../AGENTS.md#hard-rules-do-not-break).
> **Stack-pulse initiative:** [PR-16](https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/initiatives/archive/stack-pulse-2026-05/archive/pr-16-pino-redaction-policy.md).
> **Related:** [`docs/governance/security/pii-handling.md`](./pii-handling.md) — single source of truth для класифікації полів.

## TL;DR

Sergeant-сервер використовує Pino для всіх structured-логів. Логи течуть у три незалежних консьюмери:

1. **Container stdout під Coolify** → container-логи Coolify; далі `pino-loki` має шипити їх у Grafana Loki (retention 14 днів), але за останнім заміром у [`SLO.md`](../../operations/observability/SLO.md) § «Зламано» транспорт мовчки не доставляє. Політика редакції від цього не залежить — стосується рядка на виході з Pino, куди б він далі не їхав.
2. **Sentry breadcrumbs** через `apps/server/src/obs/logger.ts → sentryStream` (90 днів).
3. **Local pretty-print** у dev (`LOG_PRETTY=1`).

Будь-який raw-аргумент типу `req` / `res` / `req.headers` / `req.body` у `logger.x(...)` миттєво розкриває `Authorization`, `Cookie`, `X-Mono-Webhook-Secret`, Better Auth `sessionToken`, бот-API-tokens у Telegram-webhook body та custom proxy-headers — у трьох консьюмерах одразу. Це GDPR-ризик (sub-processor data sharing без DPA) і incident-vector (повна сесія у Sentry breadcrumbs з 1 строчки коду).

Policy має **три шари**:

| Layer                                | Що ловить                                                 | Реалізація                                                                                | Severity |
| ------------------------------------ | --------------------------------------------------------- | ----------------------------------------------------------------------------------------- | -------- |
| L1 — Pino `redact: { paths }`        | Відомі sensitive-ключі за іменем у JSON-output            | `redactPaths` у [`apps/server/src/obs/logger.ts`](../../../apps/server/src/obs/logger.ts) | runtime  |
| L2 — Sentry `scrubPII()`             | Рекурсивна очистка `event.extra` / `breadcrumbs.data`     | `redactKeyNames` у тому ж файлі + `scrubPII()` у `apps/server/src/sentry.ts`              | runtime  |
| L3 — ESLint `no-raw-req-in-pino-log` | Compile-time блок на raw-`req`/`res` як аргумент logger-у | `packages/eslint-plugin-sergeant-design/index.js` (rule `no-raw-req-in-pino-log`)         | lint     |

L1 + L2 — **net** (захоплюють відоме). L3 — **forcing function** (робить контракт «що логуємо» видимим у diff).

## Rule contract

ESLint-правило [`sergeant-design/no-raw-req-in-pino-log`](../../../packages/eslint-plugin-sergeant-design/index.js) (severity `error`, scope `apps/server/**/*.{ts,js,mjs}`) блокує наступні форми:

### Forbidden

```ts
// 1. Identifier — вся форма Express Request / Response / headers bag.
logger.info(req);
logger.error(res, "request failed");
logger.warn(headers);
req.log.fatal(body);

// 2. MemberExpression — окремий bag з відомою назвою.
logger.error(req.headers, "request failed");
logger.info(res.body);
logger.warn(req.cookies);
logger.debug(req.user); // Better Auth attached the full session
logger.trace(req.session);
logger.error(req.signedCookies);
logger.info(req.params);
logger.info(req.query);

// 3. Object-shorthand — pino розгортає shorthand у raw-payload.
logger.warn({ req }, "slow request");
logger.error({ res }, "5xx");
logger.info({ headers }, "incoming");
```

ESLint-receivers (`<R>.x()`), що матчаться як logger-style:

- `logger.*`, `log.*`, `pino.*` (case-insensitive).
- `childLogger.*`, `httpLogger.*`, `appLogger.*`, `reqLogger.*`, `baseLogger.*`.
- Member-chains: `<X>.log.*`, `<X>.logger.*`, `<X>.pino.*` (наприклад, `req.log.info(...)`, `ctx.logger.error(...)`).

Logger-методи: `info`, `warn`, `error`, `debug`, `trace`, `fatal`.

### Allowed

```ts
// 1. Explicit destructure — те, що дійсно потрібно.
logger.info(
  { url: req.url, method: req.method, status: res.statusCode },
  "request completed",
);

// 2. Error-arg — pino-конвенція, не raw-payload.
logger.error(err, "handler failed");
logger.error({ err }, "handler failed");

// 3. Computed/non-shorthand object literals.
logger.info({ urls: [req.url] }, "msg");
logger.warn({ traceId: ctx.traceId }, "ok");
```

## Як додати нове sensitive поле

Завжди — **спочатку поле потрапляє у redaction, потім код починає його логувати**, не навпаки. Інакше один pre-merge run у CI протече дані у Sentry / Loki ще до того, як рулі стане за замок.

1. **Класифікуй**. Подивись [`docs/governance/security/pii-handling.md`](./pii-handling.md). Class A (секрети) → ротація при витоку. Class B (PII) → hash/redact. Class C (контент) → опціонально опт-аут.
2. **Додай у `REDACT_KEY_NAMES`** — канонічне (DOM-free) джерело у [`packages/shared/src/lib/pii.ts`](../../../packages/shared/src/lib/pii.ts). `apps/server/src/obs/logger.ts` лише ре-експортує його як `redactKeyNames` (`export const redactKeyNames = REDACT_KEY_NAMES`), тож додавати треба у shared, не в logger. Це покриває Sentry-скрабер на будь-якій глибині (case-insensitive) і web-Sentry SDK.
3. **Додай у `redactPaths`** з конкретними шляхами + wildcard-варіантами (Pino redact матчить wildcard рівно на одну глибину):
   - Top-level: `"newSecret"`.
   - Wildcard 1-2 levels: `"*.newSecret"`, `"*.*.newSecret"`.
   - Якщо приходить як header: `'req.headers["x-new-secret"]'`.
   - Якщо приходить як body: `"req.body.newSecret"`.
4. **Якщо це HTTP-header** — додай також у `redactSensitiveUrl()` ([`apps/server/src/obs/sensitiveUrl.ts`](../../../apps/server/src/obs/sensitiveUrl.ts)), якщо може з'явитися у URL-path / query.
5. **Розшир `apps/server/src/obs/logger.test.ts`** — додай тест-сценарій з фейковим payload-ом, де поле виставлене, і перевір, що `[redacted]` присутнє у логах.
6. **Якщо потрібен новий receiver-name** для logger-у (наприклад, `myAppLogger.info(...)`) — розшир `PINO_LOGGER_RECEIVER_RE` у [`packages/eslint-plugin-sergeant-design/index.js`](../../../packages/eslint-plugin-sergeant-design/index.js). Це окремий PR із обґрунтуванням, чому не використати канонічний `logger`.

### Виняток: поля, яким потрібен хеш, а не `"[redacted]"`

Крок 2 вище — канон для полів з ОДНИМ фіксованим censor-ом (`"[redacted]"`), спільним для Pino й Sentry-скрабера. `userId`/`user_id` — навмисний виняток: `REDACT_KEY_NAMES` цього поля **не містить**. `mixin()` у [`apps/server/src/obs/logger.ts`](../../../apps/server/src/obs/logger.ts) вже хешує ALS-контекстний `userId` в `userIdHash` (16-hex sha256-префікс, `apps/server/src/lib/userIdHash.ts`, L10), і той самий хеш-censor тепер покриває явні `logger.x({ userId })` / `{ user_id })` виклики — окремим блоком `USER_ID_REDACT_KEYS` у `redactKeysRecursively`, локально в server-логері (не в shared `pii.ts`, бо `hashUserId` — server-only helper, і Sentry-шлях `event.user.id` через `Sentry.setUser()` свідомо лишається поза цим правилом — задокументований L10-компроміс, доступ до Sentry обмежений). Якщо колись знадобиться ще одне поле з хеш-, а не redact-censor-ом — дублюй цей патерн (окремий `Set` перед generic `REDACT_KEY_SET`-чеком), а не намагайся розширити `pii.ts` кастомним censor-параметром.

З 2026-12-14 хеш-censor ловить не лише точні `userId`/`user_id`, а будь-який ключ, що закінчується на `userid` / `user_id` (без урахування регістру), плюс `actorId`/`actor_id` (функція `isUserIdKey` у `logger.ts`). Числові значення (Telegram `ackByTgUserId`) хешуються як рядок, тож кореляція лишається. Наслідок для Loki: поля `founderUserId`, `founder_user_id`, `ledgerUserId`, `targetUserId`, `requestedUserId`, `ackByTgUserId`, `ack_by_tg_user_id` тепер містять 16-hex хеш. Запит за сирим ID треба переписати на `hashUserId(<id>)` (той самий префікс, що й `userIdHash`). `userIdHash` під правило не підпадає.

## Як перевірити локально

```bash
# L1 + L2 runtime contract
pnpm --filter @sergeant/server test -- logger.test.ts

# L3 ESLint guard (щоб локально побачити, що нове raw-req логування ламає)
pnpm --filter @sergeant/server lint

# Усе разом перед PR
pnpm check
```

CI ганяє `pnpm lint` + `pnpm typecheck` + `pnpm test` на кожен push, тож регресія блокується pre-merge.

## Що ця policy НЕ покриває

- **Зовнішні sub-processors поза Sentry/Loki/Coolify.** Якщо новий downstream (наприклад, Datadog, Honeycomb) додається — окрема ревізія цієї policy + DPA-апдейт.
- **Frontend / mobile log-buffers.** Окремий контракт у [`docs/operations/observability/frontend.md`](../../operations/observability/frontend.md). Цей файл — про Pino-stack у `apps/server/`.
- **`console.*` callsite-и** у server-коді. Заборонені окремим базовим конфігом (`no-console` у `apps/server/**`); PII-payload через `console.log(req)` блокується тим правилом, не цим. На фронтенді (`apps/web/**`), де `console.*` дозволений, PII / secret-shaped аргументи у `console.{log,error,warn,info}` ловить окреме ESLint-правило [`sergeant-design/no-console-pii`](../../../packages/eslint-plugin-sergeant-design/index.js) (severity `error`, S2) — Sentry `console`-breadcrumb-и, DevTools screen-share і browser-екстеншни тапляться у той самий канал.
- **Body-логування через middleware** (наприклад, `morgan`, `pino-http` request-serializer). `pino-http` стандартний request-serializer (`pinoHttp({ serializers: { req: …}})`) — окрема поверхня; зміни у ньому ревьюються через owner-у `apps/server/src/obs/`.

## Operational notes

- **Розширення redact-arrays вимагає тесту.** Pino redact мовчки ігнорує невалідний path; додавай тест-кейс щоразу, інакше regression поверне field у логи без warning-у.
- **Sentry beforeSend** ([`apps/server/src/sentry.ts`](../../../apps/server/src/sentry.ts)) — друга ланка захисту. Якщо щось проскочило L1 (Pino redact), L2 ловить рекурсивно. Не покладайся на L2 один — L1 дешевший, L2 дорогий per-event.
- **Round 17** (2026-04-XX) розширив purview redact-paths на email/phone у `req.body.*` / `res.body.*` для login/register/OTP flow-ів. Якщо додаєш новий auth-flow — перевір, що body-shape не вводить новий шлях, який не покритий `*.*.email` / explicit `req.body.<field>`.

## Зв'язок з іншими hard rules

- **#15** (governance + Ukrainian internal docs) — цей файл UA, як inv-policy.
- **#21** (this rule) — enforce contract.
- **PII / DSAR** — [`docs/governance/security/pii-handling.md`](./pii-handling.md), [`docs/governance/security/access-policy.md`](./access-policy.md).
- **Threat model** — [`docs/governance/security/threat-model.md`](./threat-model.md) § Logging exposure.

## Changelog

- **2026-05-06** — Створено разом із PR-16 (stack-pulse 2026-05): доданий ESLint rule `no-raw-req-in-pino-log` + Hard Rule #21.
- **2026-06-02** — S2: cross-link на нове frontend-правило `sergeant-design/no-console-pii` (блок PII / secret-shaped аргументів у `console.{log,error,warn,info}` в `apps/web/**`).
- **2026-09-16 (W4)** — явні `logger.x({ userId })` / `{ user_id })` (~11 файлів: push/send.ts, ai-memory/\*, mono/\*, syncV2Stream.ts, ftuxDrip.ts тощо) обходили `mixin()`-хешування і йшли сирими в container-логи Coolify / Loki. Додано хеш-censor `USER_ID_REDACT_KEYS` у `redactKeysRecursively` — окремий виняток від generic `"[redacted]"`, див. § «Виняток: поля, яким потрібен хеш».
- **2026-12-14**: хеш-censor розширено на ключі з суфіксом `userId`/`user_id` і `actorId`; числові ID хешуються, а не стають `"[redacted]"`. Loki-запити за сирим `founderUserId` / `ledgerUserId` переписати на хеш.
