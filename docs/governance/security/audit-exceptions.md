# Audit-винятки

> **Last touched:** 2026-12-08 by @claude (аудит-свіп: новий виняток `tar` — 21 high, фікс лише в tar 8, який ламає потокове розпакування в `@expo/cli`; `cross-spawn`, `react-router`, `dompurify` закрито bump-ами й override-ами, див. `pnpm-overrides.md`). Раніше 2026-11-18: виняток `extract-zip` закрито, `image-size` продовжено до 2027-02-28 рішенням власника. **Next review:** 2026-12-16.
> **Status:** Active

> Відстежені вразливості, які тимчасово допускаються через машинно-читаний
> запис у цьому файлі, а також bypass-и GitHub secret-scanning push-protection-у.

## Як цей файл працює

CI-гейт [`scripts/ci/audit-exceptions.mjs`](../../../scripts/ci/audit-exceptions.mjs)
парсить секцію [«Поточні винятки»](#поточні-винятки) і звіряє кожен запис із
`pnpm audit --json` (prod + full tree) **по GHSA/CVE-id**:

- **`high`/`moderate`** advisory проходить гейт лише якщо тут є запис із його
  GHSA/CVE-id **і** `Due date` ще не минув. Прострочений виняток знову блокує.
- **`critical`** блокує **завжди** — ledger-escape-у для critical нема навмисно
  (waiver критичної вразливості — це security-рішення, яке не має ховатися за
  правкою доку; якщо патчу справді нема, ескалюй до owner-а, не сюди).
- Advisory без запису (або з простроченим) — блокує.

Раніше escape робився тупим PR-лейблом `audit-exception`, який глушив **усі**
high-и одразу; тепер кожен виняток таргетований і має дедлайн. Якщо патч
доступний — **не** додавай виняток, а підніми версію (override у
`package.json -> pnpm.overrides` або bump consumer-а).

Кожен запис має містити:

| Поле           | Опис                                                                     |
| -------------- | ------------------------------------------------------------------------ |
| **Advisory**   | Посилання на npm/GitHub-advisory                                         |
| **Package**    | Назва враженого пакета й встановлена версія                              |
| **Severity**   | `high` або `critical`                                                    |
| **Reason**     | Чому зараз не можна виправити                                            |
| **Mitigation** | Що знижує ризик (наприклад, не використовується в prod, input-валідація) |
| **Due date**   | Коли виняток має бути переоцінений або закритий                          |
| **Owner**      | Хто відповідальний за трек фіксу                                         |

## Поточні винятки

> `pnpm audit --audit-level=high` (prod + full tree) має проходити чисто або
> тільки з dated exception нижче. `moderate` записи зі щоночного full-репорту
> (`pnpm audit` без `--audit-level=high` + OSV-Scanner SARIF) трекаються тут
> окремо, не як blocker для CI.

### ajv ReDoS via expo-dev-launcher (CVE-2025-69873)

| Field      | Value                                                                                                                                                                                                                                                                                                      |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Advisory   | https://github.com/advisories/GHSA-2g4f-4pwh-qvx6 (CVE-2025-69873)                                                                                                                                                                                                                                         |
| Package    | `ajv@8.11.0` (vulnerable range `>=7.0.0-alpha.0 <8.18.0`; patched in `8.18.0`)                                                                                                                                                                                                                             |
| Severity   | moderate (CVSS 5.3) — ReDoS лише через опцію `$data`                                                                                                                                                                                                                                                       |
| Path       | `apps/mobile > expo-dev-client@5.0.20 > expo-dev-launcher@5.0.35 > ajv@8.11.0`                                                                                                                                                                                                                             |
| Reason     | Transitive dev-only dependency of `expo-dev-client`. Upstream `expo-dev-launcher` ще не bump-нув `ajv` (трекаємо expo SDK release cadence — fix очікується разом із наступним SDK 53/54 minor).                                                                                                            |
| Mitigation | `expo-dev-client` входить лише в `apps/mobile` dev-build (debug-launcher), не входить у production-bundle (`expo prebuild --release` його викидає). У production app-і ajv `8.11.0` фізично відсутній. Production-tree audit чистий.                                                                       |
| Due date   | 2026-09-30 (Q3 2026 — типове expo-bump вікно). Якщо не закрито — підняти у `security:medium` issue.                                                                                                                                                                                                        |
| Owner      | @Skords-01                                                                                                                                                                                                                                                                                                 |
| Статус     | **Закрито 2026-08-05** — override `"ajv@>=7.0.0-alpha.0 <8.18.0": ">=8.18.0"` у `package.json` підіймає вразливий діапазон; у lockfile лишились лише `ajv@6.15.0` / `8.18.0` / `8.20.0`. Присутній `@redocly/ajv@8.11.2` — окремий форк-пакет, не `ajv`. Запис лишено як історія до наступного прибирання. |

Доказ, що production-tree чистий:

```bash
$ pnpm audit --audit-level=high --prod
1 vulnerabilities found
Severity: 1 moderate
$ # production --audit-level=high → exit 0 (нема high+ у prod tree)
```

OSV-Scanner SARIF з найсвіжішого nightly run відображає цю саму
вразливість як `warning` у Code Scanning:
https://github.com/Skords-01/Sergeant/security/code-scanning/1

### image-size DoS через нескінченні цикли в ICNS / JXL / HEIF парсерах (GHSA-W3RX-R6R6-PGPR, GHSA-5P2G-FCMC-QVQQ)

| Field      | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Advisory   | https://github.com/advisories/GHSA-w3rx-r6r6-pgpr (ICNS), https://github.com/advisories/GHSA-5p2g-fcmc-qvqq (JXL/HEIF)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Package    | `image-size@1.2.1`; вразливі `<=2.0.2` — тобто **всі опубліковані версії, включно з останньою**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Severity   | high (обидві) — DoS через нескінченний цикл у парсерах ICNS / JXL / HEIF                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Path       | Лише транзитивно, жодного first-party залежника (`grep image-size` по всіх `package.json` — порожньо). Найкоротший шлях: `apps/mobile > … > expo@52.0.49 > react-native@0.76.9 > @react-native/community-cli-plugin@0.76.9 > metro@0.81.5 > image-size@1.2.1`. Другий шлях, у prod-дерево `apps/server`: `@better-auth/expo > better-auth > drizzle-orm > expo-sqlite > expo > react-native > metro > image-size` (auto-install peers).                                                                                                                                                                                                                                                                                                               |
| Reason     | **Фікс є лише в несумісному мажорі.** Вразливі `<=2.0.2`, виправлено в `image-size@2.0.3` (2.x), але `metro@0.81.5` (через `expo@52` / `react-native@0.76`) викликає пакет як функцію (`require("image-size")(content)`, `metro/src/Assets.js:6,31,140`), а 2.x експортує обʼєкт (`{ imageSize, default, … }`), тож override на 2.x зламав би збірку React Native. Переоцінено 2026-11-18, рішення власника: продовжити, не патчити `metro`, бо мобайл на паузі (ADR-0094).                                                                                                                                                                                                                                                                           |
| Mitigation | Це білд-тулінг, а не рантайм. `metro` — бандлер React Native; у prod-дерево він потрапляє тільки тому, що `react-native` декларує CLI-плагін як runtime-залежність, а `image-size` там читає розміри **наших власних** ассетів під час збірки. У зібраному застосунку (`apps/mobile` release-bundle) пакета фізично немає; в `apps/web` його немає взагалі. В `node_modules` образу `apps/server` він був (через peers `@better-auth/expo`), і Trivy валив скан образу; з 2026-09-30 `Dockerfile.api` вирізає `image-size@*` разом з іншими CVE-шумними пакетами, які рантайм не виконує. Шляху, яким користувацьке зображення дійшло б до цього парсера, у продукті не існує — тобто вразлива поверхня (парсинг недовіреного зображення) не досяжна. |
| Due date   | 2027-02-28 (продовжено 2026-11-18 рішенням власника; було 2026-10-31). Закрити, коли `apps/mobile` підніме Expo SDK / react-native з `metro`, сумісним з `image-size@>=2.0.3`, або власник вирішить патчити `metro` (`pnpm patch`, два виклики в `Assets.js`). Якщо до дати ні того, ні того — підняти окремим `security:medium` issue.                                                                                                                                                                                                                                                                                                                                                                                                               |
| Owner      | @SkOrDs-02                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

### tar: обхід symlink-меж, PAX-ін'єкції і DoS при розпакуванні (21 advisory, фікс лише в tar 8)

| Field      | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Advisory   | [GHSA-25MM-R35J-6HGM](https://github.com/advisories/GHSA-25mm-r35j-6hgm), [GHSA-343G-5V7X-X325](https://github.com/advisories/GHSA-343g-5v7x-x325), [GHSA-3WWJ-8J6R-Q339](https://github.com/advisories/GHSA-3wwj-8j6r-q339), [GHSA-4PF9-5FPX-XMR6](https://github.com/advisories/GHSA-4pf9-5fpx-xmr6), [GHSA-5QXQ-CGM8-6J7R](https://github.com/advisories/GHSA-5qxq-cgm8-6j7r), [GHSA-6WWR-G865-F46R](https://github.com/advisories/GHSA-6wwr-g865-f46r), [GHSA-72FP-85CC-G945](https://github.com/advisories/GHSA-72fp-85cc-g945), [GHSA-7C32-79XJ-J3JP](https://github.com/advisories/GHSA-7c32-79xj-j3jp), [GHSA-9239-V992-P74F](https://github.com/advisories/GHSA-9239-v992-p74f), [GHSA-98V3-7XJR-FG83](https://github.com/advisories/GHSA-98v3-7xjr-fg83), [GHSA-9HMX-4F52-V64X](https://github.com/advisories/GHSA-9hmx-4f52-v64x), [GHSA-FFHW-4R4Q-5CWV](https://github.com/advisories/GHSA-ffhw-4r4q-5cwv), [GHSA-GVRF-JX37-RJV5](https://github.com/advisories/GHSA-gvrf-jx37-rjv5), [GHSA-HQGX-P3R3-2CFG](https://github.com/advisories/GHSA-hqgx-p3r3-2cfg), [GHSA-JMJ2-9C5Q-VW73](https://github.com/advisories/GHSA-jmj2-9c5q-vw73), [GHSA-MHQM-9WJ8-W7R4](https://github.com/advisories/GHSA-mhqm-9wj8-w7r4), [GHSA-MPG7-VG3P-WC3M](https://github.com/advisories/GHSA-mpg7-vg3p-wc3m), [GHSA-QV2W-FC3H-PM27](https://github.com/advisories/GHSA-qv2w-fc3h-pm27), [GHSA-RGJP-P5J7-W36X](https://github.com/advisories/GHSA-rgjp-p5j7-w36x), [GHSA-WPWG-R92P-FJJH](https://github.com/advisories/GHSA-wpwg-r92p-fjjh), [GHSA-XM6H-2993-3CH9](https://github.com/advisories/GHSA-xm6h-2993-3ch9) |
| Package    | `tar@7.5.24` (override `^7.5.24` у `package.json`); вразливі `<8.0.0`, тобто вся лінія 7.x                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Severity   | high (усі 21) — вихід symlink-а за межі каталогу розпакування, підробка атрибутів через PAX-заголовки, DoS (памʼять, CPU, дедлок) на зловмисному архіві                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Path       | Лише інструментарій, жодного першопартійного імпорту `tar` у `apps/**` і `packages/**`. Споживачі: `@capacitor/cli@7.6.10` (dev, `apps/mobile-shell`), `@expo/cli@0.22.28` і `cacache@18` під ним (`apps/mobile`; у prod-дерево `apps/server` потрапляє через auto-install peers `@better-auth/expo > better-auth > drizzle-orm > expo-sqlite > expo > @expo/cli`, як і `image-size` вище).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Reason     | **Фікс є лише в несумісному мажорі.** `tar@8` прибрав потоковий API: `tar.extract({ cwd })` без `file` більше не повертає Node-стрім, тож `pipeline(stream, tar.extract(...))` падає з `The "streams" argument must be specified` (перевірено локально 2026-12-08 на `tar@8.1.5`). Саме так `@expo/cli` розпаковує npm-шаблони (`build/src/utils/npm.js`, `extractNpmTarballAsync`). Override на `^8` зламав би `expo` CLI, а мобайл на паузі (ADR-0094). `@capacitor/cli` кличе лише `tar.extract({ file, cwd })`, з tar 8 це працює. Остання 7.x (`7.5.24`) уже стоїть і закриває GHSA-PH3C-P786-J4RP.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Mitigation | Вразлива поверхня — розпакування **недовіреного** архіву. У продукті такого шляху немає: сервер `tar` не імпортує і не виконує `expo`/`capacitor` CLI, `apps/web` пакета не має взагалі. CLI розпаковують лише шаблони з npm-реєстру і власні шаблони `@capacitor/cli` на машині розробника.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Due date   | 2027-02-28 (той самий горизонт, що в `image-size`). Закрити, коли `apps/mobile` підніме Expo SDK з `@expo/cli`, сумісним з `tar@>=8`, або власник вирішить пропатчити `@expo/cli` (`patches/@expo__cli@0.22.28.patch` уже існує) і підняти override до `^8`. Інакше — окремий `security:medium` issue.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Owner      | @SkOrDs-02                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

<!-- Template for adding a new exception:

### <Advisory title>

| Field       | Value                                       |
| ----------- | ------------------------------------------- |
| Advisory    | https://github.com/advisories/GHSA-xxxx     |
| Package     | `some-package@1.2.3`                        |
| Severity    | high                                        |
| Reason      | No patch available; upstream PR pending      |
| Mitigation  | Dev-only dependency, not in production build |
| Due date    | YYYY-MM-DD                                  |
| Owner       | @username                                   |

-->

## Secret-scanning false positives

Якщо GitHub secret-scanning push-protection заблокував `git push` через
**false positive** (наприклад, рядок виглядає як AWS-key, але це фейкова
fixture у тесті), задокументуй тут перед використанням GitHub UI bypass.
Принцип роботи див. у [`README.md` → Secret scanning policy](./README.md#secret-scanning-policy).

Поля для запису:

| Поле            | Опис                                                           |
| --------------- | -------------------------------------------------------------- |
| **Date**        | Коли стався bypass (ISO 8601)                                  |
| **Pattern**     | Який провайдер-патерн зреагував (AWS, Stripe, Anthropic, etc.) |
| **File:line**   | Де у файлі лежить «секрет»                                     |
| **Reason**      | Чому це false positive (наприклад, "fixture для smoke-тесту")  |
| **PR**          | Посилання на PR, де bypass використано                         |
| **Bypassed by** | Хто натиснув "Bypass" у GitHub UI                              |

> Поки що список порожній. Якщо у вас перший такий запис — копіюйте з
> template-у нижче.

<!-- Template for a new push-protection bypass:

### <YYYY-MM-DD> — <Pattern>

| Field        | Value                                          |
| ------------ | ---------------------------------------------- |
| Date         | 2026-05-04                                     |
| Pattern      | AWS Access Key                                 |
| File:line    | apps/server/src/__fixtures__/aws-creds.json:3  |
| Reason       | Test fixture, не валідний AWS-account ID       |
| PR           | https://github.com/Skords-01/Sergeant/pull/NNNN |
| Bypassed by  | @Skords-01                                     |

-->

## CodeQL alert exceptions (I1)

> See [`./codeql.md`](./codeql.md) and
> [`./hardening/I1-codeql-workflow.md`](https://github.com/Skords-01/Sergeant/blob/d1a37e0bed4e403477376eae9ee9a078e4179da8/docs/04-governance/security/hardening/archive/I1-codeql-workflow.md).
> CodeQL запускається на every PR, every push до `main`, і щотижня
> по понеділках о 06:00 UTC через
> [`.github/workflows/codeql.yml`](../../../.github/workflows/codeql.yml).
> Перший scheduled-run буде у понеділок після merge — baseline
> інвентаризується тут одразу після його завершення згідно з
> verification-критерієм аудиту I1 ("≤ 5 alerts; кожен триажований").
>
> Принцип триажу див. у [`./codeql.md`](./codeql.md) → "Триаж знахідок".
> Кожен запис нижче має бути **також** dismiss-нутий у GitHub UI
> (Security → Code scanning) з reason `Won't fix`, як вимагає протокол —
> цей git-tracked запис дублює UI-рішення, не замінює його.

### 2026-07-09 — `js/missing-rate-limiting` (~40 alerts) — internal M2M + signature-verified webhooks

| Field      | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date       | 2026-07-09                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Query      | `js/missing-rate-limiting` — "This route handler performs authorization, but is not rate-limited" (`security-extended`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Path       | ~40 route handlers, three classes: (1) **`apps/server/src/routes/internal/**`** — усі за спільним bearer-guard; (2) **public webhooks** — `routes/billing.ts` (`/api/billing/stripe-webhook`), `routes/mono-webhook.ts` (`/api/mono/webhook[/:secret]`); (3) кілька session-auth user-роутів, що вже несуть `rateLimitExpress` на sensitive-шляхах.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Severity   | High (CodeQL default) → **accepted-by-design**, не реальна вразливість                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Reason     | False-positive-клас. **(1) Internal**: увесь `/api/internal/*` subtree за спільним `Authorization: Bearer <INTERNAL_API_KEY>` guard-ом (constant-time `safeStringEqual`, fail-closed 503 без ключа — див. `routes/internal/index.ts`). Це machine-to-machine (n8n → server), ніколи не публічне; rate-limit дає нуль безпеки (без токена туди не дійти) і зламав би легітимні n8n batch-виклики. _(Примітка 2026-09-16: n8n retired — [ADR-0090](../adr/0090-n8n-decommissioned.md); залишкові internal-caller-и — CI/admin-тулінг, клас винятку від цього не змінюється.)_ **(2) Webhooks**: межа безпеки — HMAC/signature-verification (`verifyStripeSignature` / mono path-secret), не лімітер; per-IP DiD-лімітер свідомо відкладено (ризик дропнути легітимний Stripe/Mono burst на payment-шляху). **(3) User-роути**: session-auth + `rateLimitExpress` уже стоять де треба. Знахідки «спливли» як 40 нових на PR [#134](https://github.com/SkOrDs-02/sergeant/pull/134) через reflow рядків (asyncHandler-cleanup + prettier), не через новий код — умови pre-existing. |
| Mitigation | Bearer-guard (internal, constant-time + fail-closed); signature-verification (webhooks); session-auth + наявні `rateLimitExpress` (user-роути). Опційний follow-up: щедрий per-IP DiD-лімітер на публічні webhooks — окремий PR за sign-off власника (payment-path).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Alert      | https://github.com/SkOrDs-02/sergeant/security/code-scanning?query=pr%3A134+tool%3ACodeQL+is%3Aopen                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Owner      | @SkOrDs-02                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

### 2026-09-13 — `js/missing-rate-limiting` (5 alerts) — push-роути після реордингу сесії й лімітера

| Field      | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date       | 2026-09-13                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Query      | `js/missing-rate-limiting` — "This route handler performs a database access, but is not rate-limited" (`security-extended`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Path       | `apps/server/src/routes/push.ts` — 4 роути: `POST /api/push/subscribe`, `DELETE /api/push/subscribe`, `POST /api/push/register`, `POST /api/push/unregister`. Пʼятий алерт (452) — той самий `POST /api/push/register` після повторного зсуву рядків у PR [#1126](https://github.com/SkOrDs-02/sergeant/pull/1126)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Severity   | High (CodeQL default) → **accepted-by-design**, не реальна вразливість                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Reason     | Той самий механізм re-attribution, що й у записі 2026-07-09 (клас 3): знахідки «спливли» від переміщення рядків, не від нового коду. PR [#1123](https://github.com/SkOrDs-02/sergeant/pull/1123) (знахідка PR-A3 аудиту 2026-09-13) переніс лімітер зі спільного `r.use("/api/push", …)` у per-route позицію **після** сесійного guard-а — саме щоб бакет ключився по користувачу, а не по IP (`rateLimitSubject` читає `req.user.id`). Покриття звірене рядок у рядок: усі пʼять write-роутів (`subscribe` ×2, `register`, `unregister`, `send`) як мали лімітер, так і мають; `send` додатково тримає власний `api:push:test`-лімітер і два internal-guard-и; `vapid-public` не був лімітований і на `main` — він зареєстрований ПЕРЕД старим `r.use`. Тобто експозиція не змінилась, змінився лише її запис у коді. |
| Mitigation | Кожен зі згаданих роутів несе `requireSession()` або `requireSessionSoft()` **плюс** `broadRateLimit` (`key: "api:push"`, 30/хв), який після реордингу дає per-user бакет замість спільного per-IP. Після #1126 їх стало **два**: pre-auth IP-лімітер (`api:push:ip`, 150/хв) перед сесією і per-user після неї. Тобто алерт 452 стверджує «не лімітовано» про рядок, над яким у тому ж виклику стоять два лімітери — `push.ts:98` і `:100` проти `pushRegister` на `:101`. Обидва інваріанти порядку закріплені парсерним тестом `apps/server/src/routes/rateLimitSessionOrder.test.ts` (27 кейсів), тож регресія тепер механічно ловиться.                                                                                                                                                                           |
| Alert      | https://github.com/SkOrDs-02/sergeant/security/code-scanning/446, /447, /448, /449, /452                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Owner      | @SkOrDs-02                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

> **Ще не dismiss-нуто в UI.** Протокол вимагає, щоб кожен запис був також
> закритий у Security → Code scanning з reason `Won't fix`. Цей крок за
> власником: агент не закриває security-алерти самостійно.
>
> **Урок про сам механізм.** Три PR поспіль (#1123, #1126 і, найімовірніше,
> наступний, що торкнеться цього файлу) породжують «нові» high-алерти на
> ОДНИХ і тих самих роутах просто тому, що рядки зсуваються. Запит
> `js/missing-rate-limiting` не розпізнає власну обгортку репо
> `rateLimitExpress()` як лімітер — він шукає `express-rate-limit`, — тож
> будь-який handler із доступом до БД у цьому файлі лишатиметься
> кандидатом на алерт назавжди. Це не привід міняти код: додавання
> лімітерів у #1126 кількість алертів не зменшило, а їхня хибність лише
> зросла. Системна відповідь — або per-file dismissal, або власний
> CodeQL-фільтр, що вчить запит про `rateLimitExpress`; поки що діє
> ручний dismissal за цим записом.

<!-- Template для CodeQL alert exception:

### <YYYY-MM-DD> — <Query name> at <path>:<line>

| Field        | Value                                                       |
| ------------ | ----------------------------------------------------------- |
| Date         | 2026-05-12                                                  |
| Query        | js/sql-injection (security-extended)                        |
| Path         | apps/server/src/modules/<module>/<file>.ts:42               |
| Severity     | High / Medium / Low / Note                                  |
| Reason       | False positive — input validated by Zod schema upstream     |
| Mitigation   | Coverage by integration test apps/server/src/.../store.test.ts |
| Alert        | https://github.com/Skords-01/Sergeant/security/code-scanning/<id> |
| Owner        | @Skords-01                                                  |

-->

## SAST baseline warnings (M11 — `eslint-plugin-security`)

> See [`./hardening/M11-eslint-plugin-security.md`](https://github.com/Skords-01/Sergeant/blob/d1a37e0bed4e403477376eae9ee9a078e4179da8/docs/04-governance/security/hardening/archive/M11-eslint-plugin-security.md).
> The plugin is wired in `eslint.cross-surface.js` for `apps/server/src/**`
> (історичний `tools/openclaw/src/**` блок прибрано разом з OpenClaw, ADR-0075). `security/detect-eval-with-expression`
> ships at **error** (zero call-sites). The other two rules and the
> custom `no-restricted-syntax` selector for templated `pool.query`
> ship at **warn** for the existing baseline so CI is not blocked on
> intentional dynamic-by-design call-sites listed below. New
> regressions surface as warnings in PR lint output (review-time
> signal). The `eslint-security-rules.test.mjs` plugin test asserts
> all four rules fire programmatically — they cannot silently be
> unwired.

### Baseline inventory (2026-05-04 — 26 warnings, all reviewed)

| Rule                                            | Path                                                                 | Reason                                                                                                                                                           |
| ----------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `security/detect-non-literal-fs-filename`       | `apps/server/src/db.ts:257`                                          | `readFile(<envSslPath>)` — TLS CA bundle path comes from validated env (`PG_SSL_CA_PATH`).                                                                       |
| `security/detect-non-literal-fs-filename`       | `apps/server/src/routes/frontend.ts:27`                              | `existsSync(distPath)` — function parameter, never user-controlled (passed by server bootstrap).                                                                 |
| `security/detect-non-literal-fs-filename`       | `apps/server/src/routes/internal/prompts.ts:41`                      | `readFile(<promptDir>/<safeId>.md)` — id is allowlisted via Zod enum before path construction.                                                                   |
| `security/detect-non-literal-fs-filename`       | `apps/server/src/modules/nutrition/backup-{up,down}load.ts` (3 hits) | User-id-keyed backup blobs — id pre-validated as integer; path joins via `path.join` against a constant root.                                                    |
| `security/detect-non-literal-fs-filename`       | ~~openclaw/tools.ts~~ (removed)                                      | **Historical** — OpenClaw doc-search helpers (decommissioned [ADR-0075](../adr/0075-openclaw-gateway-decommissioned.md)); baseline row retained for audit trail. |
| `security/detect-non-literal-regexp`            | `apps/server/src/http/cors.ts:62`                                    | `new RegExp(<envOrigin>)` — origin pattern from validated env, normalised at boot (see `betterAuthEnv.ts`).                                                      |
| `security/detect-non-literal-regexp`            | ~~tools/openclaw router.ts~~ (removed)                               | **Historical** — OpenClaw persona slug regex (external gateway removed per ADR-0075).                                                                            |
| `no-restricted-syntax` (templated `pool.query`) | `apps/server/src/modules/ai-memory/vectorStore.ts:173`               | `SET LOCAL hnsw.ef_search = ${Math.floor(...)}` — Postgres `SET` does not accept `$1` placeholders; value is `Math.floor`-clamped to integer.                    |
| `no-restricted-syntax` (templated `pool.query`) | `apps/server/src/modules/alerts/store.ts:250`                        | `WHERE ${conditions.join(" AND ")}` — `conditions` built only from a closed enum of column predicates with `$N` placeholders for values.                         |
| `no-restricted-syntax` (templated `pool.query`) | ~~openclaw/store.ts~~ (removed)                                      | **Historical** — OpenClaw dynamic WHERE (decommissioned ADR-0075); write-audit persistence moved to `ai-memory/invocation-audit`.                                |
| `no-restricted-syntax` (templated `pool.query`) | `apps/server/src/modules/sync/audit.ts:176`                          | Dynamic `ORDER BY` over an allowlisted enum; values via `$N`.                                                                                                    |
| `no-restricted-syntax` (templated `pool.query`) | `apps/server/src/modules/sync/syncV2.ts` (12 hits)                   | Sync engine builds dynamic upsert/select statements with column allowlists per resource; values flow through `$N`.                                               |
| `no-restricted-syntax` (templated `pool.query`) | `apps/server/src/routes/internal/seo.ts` <!-- removed --> (7 hits)   | Internal SEO ingest with allowlisted column-set; values via `$N`.                                                                                                |
| `no-restricted-syntax` (templated `pool.query`) | `apps/server/src/routes/internal/users.ts:41`                        | Dynamic UPDATE-SET over an allowlisted column-set; values via `$N`.                                                                                              |

These are **intentional dynamic-by-design** patterns. Each one
constructs SQL fragments from a closed enum (column allowlist, fixed
literal, env-validated value) and routes user-controlled data through
`$N` placeholders. Promotion plan: tackle the longest tail
(`syncV2.ts` — 12 hits) in a focused refactor PR that introduces a
typed `buildDynamicSelect(columns, predicates)` helper, then promote
all three rules to `error` as a follow-up under M11.

## Permissions-Policy carve-outs (L2)

> See [`./hardening/L2-permissions-policy-broader.md`](https://github.com/Skords-01/Sergeant/blob/d1a37e0bed4e403477376eae9ee9a078e4179da8/docs/04-governance/security/hardening/archive/L2-permissions-policy-broader.md)
> and the regression test `apps/web/src/test/permissionsPolicyHeader.test.ts`
> (`ENABLED_SELF_DIRECTIVES`). The `Permissions-Policy` header in
> `apps/web/vercel.json` disables every powerful API with `name=()` except the
> carve-outs below, scoped to the app's own origin (`name=(self)`), never `*`.

| Directive         | Allowlist | Consumer (shipped feature)                                                                               | Reason / mitigation                                                                                                                         |
| ----------------- | --------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `camera`          | `(self)`  | Barcode scanner — `useBarcodeScanner.ts` `getUserMedia({video})` + `BarcodeScanner.tsx`                  | Self-origin only; no cross-origin iframe can borrow the grant. Stream used transiently for on-device barcode decode, not recorded/uploaded. |
| `microphone`      | `(self)`  | Voice input — `useGroqVoiceInput.ts` `getUserMedia({audio})` + `useSpeech.ts` SpeechRecognition          | Self-origin only. Audio captured on explicit user tap (mic button), streamed to STT, not persisted.                                         |
| `clipboard-read`  | `(self)`  | Вставка токена Monobank — `FinykLoginScreen.tsx` `navigator.clipboard.readText()`                        | Self-origin only; читання лише за тапом на кнопку (потрібен user gesture), без фонового доступу.                                            |
| `clipboard-write` | `(self)`  | Копіювання відгуку, діагностики SW і request id — `FeedbackDialog.tsx`, `PWASection.tsx`, `requestId.ts` | Self-origin only; запис лише за тапом на кнопку.                                                                                            |

`camera` and `microphone` were previously `()`, which broke the scanner and
voice features on the web build (`getUserMedia` → `NotAllowedError` regardless
of the user's browser permission). The Capacitor shell is unaffected (native
permissions, not this header). Owner-approved 2026-06-17.

`clipboard-read` / `clipboard-write`: carve-out з аудиту 1111 (A36), чекає
схвалення власника. З `()` Clipboard API у Chromium відхиляв
`readText`/`writeText` на власному origin.

## `pnpm.overrides` rationale (L1)

> See [`./hardening/L1-uuid-override.md`](https://github.com/Skords-01/Sergeant/blob/d1a37e0bed4e403477376eae9ee9a078e4179da8/docs/04-governance/security/hardening/archive/L1-uuid-override.md).
> Кожен ключ у `package.json -> pnpm.overrides` форсує конкретний major
> транзитивної залежності. Override має бути **вузьким** (`^X` або
> `~X.Y`), не `>=X` — інакше lockfile може вмістити дві мажорні
> версії одного пакета (audit-blind-spot, bundle-size drift). Активний
> guard у CI: `pnpm lint:pnpm-overrides`
> ([`scripts/check-pnpm-overrides.mjs`](../../../scripts/check-pnpm-overrides.mjs)).

**Канонічний реєстр override-ів — [`pnpm-overrides.md`](../../../pnpm-overrides.md)
у корені репо** (обґрунтування, `Last reviewed:`, `Drop when:` на кожен запис;
політика — [`pnpm-overrides-policy.md`](../governance/pnpm-overrides-policy.md)).
До 2026-09-17 тут стояла паралельна таблиця на 8 override-ів, яка відстала від
`package.json` (там їх у кілька разів більше, і навіть спільні рядки мали інші
діапазони) — дубль прибрано, щоб не було двох реєстрів із різними числами.
Security-мотивовані override-и (CVE-піни audit-свіпів) документуються в тому
самому `pnpm-overrides.md`, а не тут; сюди йде лише запис у «Поточні винятки»,
якщо override не закриває advisory і потрібен тимчасовий waive.

Якщо bump новій версії пакета вирішує security-issue без overrides
(тобто consumer-package сам перевів на patched-major), drop override
у `package.json -> pnpm.overrides` і відповідний запис у `pnpm-overrides.md`.

## Secret-leak incidents

Якщо секрет реально потрапив у git history (push-protection не зловив,
наприклад через obscure-формат або до того, як push-protection був
увімкнений), фіксуй incident тут із severity=high. Кожен запис має містити
timeline ротації.

> Поки що список порожній. Принцип реакції див. у
> [`README.md` → Secret scanning policy](./README.md#secret-scanning-policy)
> у секції "Що робити, якщо секрет уже у remote".

<!-- Template for a leak incident:

### <YYYY-MM-DD> — <Secret type>

| Field           | Value                                              |
| --------------- | -------------------------------------------------- |
| Detected        | 2026-05-04 12:34 UTC (via gitleaks CI / manual / GH) |
| Secret type     | BETTER_AUTH_SECRET / Anthropic API key / etc.      |
| Commit          | https://github.com/Skords-01/Sergeant/commit/<sha> |
| Rotation done   | 2026-05-04 12:50 UTC (Railway env-var rotated)     |
| History scrubbed | 2026-05-04 13:10 UTC (git filter-repo, force-push) |
| Owner           | @Skords-01                                         |
| Postmortem      | docs/incidents/<YYYY-MM-DD>-<slug>.md              |

-->
