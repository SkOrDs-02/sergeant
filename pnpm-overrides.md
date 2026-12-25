# pnpm Overrides Rationale

> **Last touched:** 2026-12-25 by @claude (аудит-свіп: `parse5`, `domutils`, `es-toolkit`, межа `axios`). Раніше 2026-12-08 (аудит-свіп: нові override-и `cross-spawn` (6.x і 7.x), межі `tar` і `dompurify` підняті над новими advisory; таблицю реєстру звірено з `package.json`). Раніше 2026-11-18: межі `react-server-dom-webpack`, `shell-quote`, `undici`, `sharp`, `dompurify`. **Next review:** 2027-01-23.
> **Status:** Active

Документація кожного запису в `pnpm.overrides` кореневого `package.json`.
Правила: [`docs/governance/governance/pnpm-overrides-policy.md`](docs/governance/governance/pnpm-overrides-policy.md).

---

## `react-server-dom-webpack@^19.0.2`

**Why:** Кілька пакетів тягнули `react-server-dom-webpack@18.x` як transitive peer, що
конфліктувало з React 19 у `apps/web` і `apps/mobile`. Примусове вирівнювання на `^19.0.2`
виключає колізію при SSR-bootstrap і bundler-плагіні Vite.

**Drop when:** Всі workspaces явно оголошують `react-server-dom-webpack` у власних
`dependencies/peerDependencies`, або пакет припиняє існувати як окрема точка входу в React.

**Last reviewed:** 2026-05-11

---

## `tar@>=7.5.11`

**Why:** CVE-2024-29415 (path traversal) у `tar <7.5.11`. Ряд інструментарних залежностей
(native-build tools, Detox, Expo CLI) тягнуть старі мінори. Override гарантує, що security-fix
присутній незалежно від того, яку версію оголошує транситивний залежник.

**Drop when:** Всі залежники, що тягнуть `tar`, самостійно перейдуть на `>=7.5.11` у власних
`package.json`, або advisory буде відкликано.

**Last reviewed:** 2026-05-11

---

## `@xmldom/xmldom@>=0.8.13`

**Why:** `@xmldom/xmldom <0.8.13` містить CVE-2022-37616 і CVE-2022-39353 (ReDoS / prototype
pollution). Кілька React Native / Expo-пакетів тягнули застарілий мінор. Override забезпечує
patched версію у всьому дереві.

**Drop when:** Всі прямі залежники перейдуть на `>=0.8.13` або відмовляться від
`@xmldom/xmldom` на користь вбудованих парсерів.

**Last reviewed:** 2026-05-11

---

## `serialize-javascript@>=7.0.5`

**Why:** `serialize-javascript <7.0.5` містить XSS-вразливість через неескейповані `</script>`
у JSON-виводі. Webpack / copy-webpack-plugin-залежності тягнули старі версії.

**Drop when:** Прямі залежники (webpack-chain, html-webpack-plugin та ін.) оновляться до
`>=7.0.5` у власних деп-деревах.

**Last reviewed:** 2026-05-11

---

## `postcss@>=8.5.10`

**Why:** `postcss <8.5.10` містить CVE-2023-44270 (path traversal при парсингу CSS). Tailwind /
Vite / postcss-loader тягнуть різні patch-рівні; override гарантує виправлений варіант у
всьому workspace.

**Drop when:** Tailwind CSS і Vite перейдуть на `>=8.5.10` як власний нижній bound.

**Last reviewed:** 2026-05-11

---

## `uuid@^14.0.0`

**Why:** Деякі transitive залежники підтягували `uuid@v1`–`v8` (CJS-only, без `crypto`
failsafe). UUID v14 — мажор з ESM-first, покращеним RNG та видаленням deprecated v1/v6 API.
Пов'язано з hardening card L1 (`docs/work/specs/security-hardening/L1-uuid-override.md`).

**Drop when:** Всі workspaces явно залежать від `uuid@^14` або мігрують на `crypto.randomUUID()`
(native, без пакету).

**Last reviewed:** 2026-05-11

---

## `@tootallnate/once@>=3.0.1`

**Why:** `@tootallnate/once <3.0.1` не підтримує Node.js 20 EventEmitter `once()` з AbortSignal
і має deprecation-warnings у сучасному Node. Expo/RN toolchain тягнув старий мінор.

**Drop when:** Expo CLI і залежні пакети оновлять власну прив'язку до `>=3.0.1`.

**Last reviewed:** 2026-05-11

---

## `@types/node@^20`

**Why:** Node 20 LTS; `@types/node` v22/v24/v25 випадково підтягувались transitive deps,
що спричиняло TS-помилки на Node 20 API (наприклад, `fs.glob` є тільки в v22+). Enforced
by ADR-0050.

**Drop when:** Всі workspaces явно пінять власну версію `@types/node` або TS-конфіг переходить
на Node 22 LTS.

**Last reviewed:** 2026-05-11

---

## `esbuild@<0.25.0` → `>=0.25.0`

**Why:** GHSA-67mh-4wv8-2f99 — `esbuild <=0.24.2` dev-server CSRF: будь-який сайт міг
надсилати запити до локального esbuild dev-server і читати відповідь. У нашому tree
вразливий `esbuild@0.18.20` потрапляв транзитивно через `@esbuild-kit/core-utils@3.3.2`
(deprecated package, тягнеться через `tsx`/`@esbuild-kit/esm-loader`). Selector form
бампає лише вразливу sub-range (`<0.25.0`), не чіпаючи direct dev dep на
`esbuild@^0.28.0` в `apps/server` та інші модерні версії в tree.

**Drop when:** `@esbuild-kit/core-utils` або відповідні залежники оновлять transitive pin
на `esbuild >=0.25.0`, або `tsx` мігрує з deprecated `@esbuild-kit/*` на власний loader.

**Last reviewed:** 2026-05-13

---

## `ajv@>=7.0.0-alpha.0 <8.18.0` → `>=8.18.0`

**Why:** GHSA-9wv6-86v2-598j — `ajv` `>=7.0.0-alpha.0, <8.18.0` має ReDoS у обробці
`$data` references. У нашому tree вразливий `ajv@8.11.0` потрапляв через
`expo-dev-launcher@5.0.35` (apps/mobile). Selector form бампає лише sub-range з v7/v8
до 8.18+, не торкаючись `ajv@6.15.0` (необхідний для ESLint 9 / `@eslint/eslintrc`),
оскільки ajv 6 і 8 — несумісні API (constructor signature, schema validation).

**Drop when:** `expo-dev-launcher` або відповідні залежники оновлять transitive pin на
`ajv >=8.18.0`, або ajv 6.x вийде з tree (потребує заміни ESLint).

**Last reviewed:** 2026-05-13

---

## `protobufjs@>=8.0.0 <8.0.2` → `>=8.0.2`

**Why:** `protobufjs@8.0.0` and `8.0.1` contain GHSA-h755-8qp9-cq85 — prototype pollution via
crafted `.proto` payload. Several transitive deps in the tree (gRPC tooling, mobile E2E scaffold)
pull `protobufjs@8.0.0`. The selector-form override bumps only the vulnerable 8.x sub-range to
`>=8.0.2` without touching any `<8.0.0` copies that have a distinct API.

**Drop when:** All transitive consumers declare `protobufjs >=8.0.2` in their own `package.json`,
or the advisory is retracted.

**Owner:** @klas149

**Last reviewed:** 2026-06-05

---

## `tmp@<0.2.6` → `>=0.2.6`

**Why:** GHSA-ph9p-34f9-6g65 — `tmp <0.2.6` має path traversal через несанітизований
`prefix`/`postfix`, що дозволяє directory escape за межі тимчасового каталогу. У нашому
tree вразливий `tmp@0.2.5` потрапляв транзитивно через кілька dev-залежників: `detox`
(apps/mobile E2E), `testcontainers` (apps/server integration tests) та `@argos-ci/core`
(apps/web visual regression). Selector form бампає лише вразливу sub-range (`<0.2.6`),
не чіпаючи модерні версії в tree. Патч `tmp@0.2.7` — drop-in, без breaking changes.

**Drop when:** `detox`, `testcontainers` і `@argos-ci/core` оновлять власний transitive
pin на `tmp >=0.2.6`, або advisory буде відкликано.

**Last reviewed:** 2026-06-02

---

## Повний реєстр `pnpm.overrides` (звірено з `package.json` 2026-12-08)

Прозові секції вище описують частину записів і подекуди цитують застарілі діапазони —
канонічні значення завжди в `package.json → pnpm.overrides`. Таблиця нижче — повний
перелік чинних override-ів; колонка «Прозове обґрунтування» показує, де воно вже є, а де
лишається борг (переважно CVE-пінами, доданими audit-свіпами: селектор сам називає
вразливий діапазон, а значення — пропатчену лінію).

| Override (селектор)               | Форсована версія  | Прозове обґрунтування |
| --------------------------------- | ----------------- | --------------------- |
| `ioredis`                         | `^5.11.1`         | — (борг)              |
| `react-server-dom-webpack`        | `^19.2.9`         | ✅ так                |
| `tar`                             | `^7.5.24`         | ✅ так                |
| `node-forge`                      | `^1.4.3`          | ✅ так                |
| `@xmldom/xmldom`                  | `>=0.8.15 <0.9.0` | ✅ так                |
| `serialize-javascript`            | `>=7.0.5`         | ✅ так                |
| `postcss`                         | `>=8.5.18`        | ✅ так                |
| `uuid`                            | `^14.0.0`         | ✅ так                |
| `@tootallnate/once`               | `>=3.0.1`         | ✅ так                |
| `@types/node`                     | `^20.19.41`       | ✅ так                |
| `protobufjs@>=7.0.0 <=7.6.4`      | `^7.6.5`          | ✅ так                |
| `protobufjs@>=8.0.0 <8.4.1`       | `>=8.4.1`         | ✅ так                |
| `esbuild@<0.28.1`                 | `>=0.28.1`        | ✅ так                |
| `ajv@>=7.0.0-alpha.0 <8.18.0`     | `>=8.18.0`        | ✅ так                |
| `tmp@<0.2.6`                      | `>=0.2.6`         | ✅ так                |
| `shell-quote@<1.11.0`             | `^1.11.0`         | ✅ так                |
| `ws@<=8.20.1`                     | `>=8.21.0`        | — (борг)              |
| `undici@>=6.0.0 <6.29.1`          | `^6.29.1`         | ✅ так                |
| `undici@>=7.0.0 <7.30.1`          | `^7.30.1`         | ✅ так                |
| `undici@>=8.0.0 <8.12.2`          | `^8.12.2`         | ✅ так                |
| `form-data@<=4.0.5`               | `>=4.0.6`         | — (борг)              |
| `immutable@<4.3.9`                | `>=4.3.9`         | — (борг)              |
| `sharp@<0.35.5`                   | `^0.35.5`         | ✅ так                |
| `smol-toml@<=1.7.0`               | `>=1.7.1`         | — (борг)              |
| `@argos-ci/core@<=6.2.0`          | `>=6.2.1`         | — (борг)              |
| `brace-expansion@<1.1.21`         | `1.1.21`          | — (борг)              |
| `brace-expansion@>=2.0.0 <2.1.7`  | `2.1.7`           | — (борг)              |
| `brace-expansion@>=3.0.0 <5.0.12` | `5.0.12`          | — (борг)              |
| `dompurify`                       | `^3.5.1`          | ✅ так                |
| `js-yaml@>=3.0.0 <3.15.2`         | `3.15.2`          | — (борг)              |
| `js-yaml@>=4.0.0 <4.3.2`          | `4.3.2`           | — (борг)              |
| `qs@>=6.11.1 <6.16.0`             | `6.16.0`          | — (борг)              |
| `axios@>=1.7.6 <1.21.0`           | `^1.21.0`         | ✅ так                |
| `@grpc/grpc-js@>=1.14.0 <1.14.5`  | `>=1.14.5`        | — (борг)              |
| `fast-uri`                        | `^3.1.8`          | ✅ так                |
| `ip-address@<10.7.1`              | `^10.7.1`         | — (борг)              |
| `nanoid@<3.3.17`                  | `^3.3.17`         | — (борг)              |
| `browserslist@<4.28.7`            | `>=4.28.7`        | ✅ так                |
| `basic-ftp@<6.2.1`                | `6.2.1`           | ✅ так                |
| `fflate@<0.4.9`                   | `0.4.9`           | ✅ так                |
| `moment@>=2.29.2 <2.31.0`         | `2.31.0`          | ✅ так                |
| `cross-spawn@<6.0.8`              | `^6.0.8`          | ✅ так                |
| `cross-spawn@>=7.0.0 <7.1.1`      | `^7.1.2`          | ✅ так                |
| `parse5@>=7.0.0 <8.1.1`           | `^8.1.1`          | ✅ так                |
| `es-toolkit@>=1.26.0 <1.53.1`     | `^1.53.1`         | ✅ так                |
| `domutils@>=1.3.0 <4.1.0`         | `^4.1.0`          | ✅ так                |

Всього: **46** override-ів. Борг на дописування обґрунтувань трекається політикою
[`pnpm-overrides-policy.md`](docs/governance/governance/pnpm-overrides-policy.md) § Правила п.1.

---

## `fflate@<0.4.9` → `0.4.9` і `moment@>=2.29.2 <2.31.0` → `2.31.0`

**Why:** два moderate-адвайзорі з повного `pnpm audit` (2026-10-03), обидва патчаться в
межах тієї самої мінорної лінії. `fflate` — [GHSA-px8p-9vwx-vf98](https://github.com/advisories/GHSA-px8p-9vwx-vf98)
(нескінченний цикл в `unzipSync` на зіпсованому ZIP64), транзитив `posthog-js` у лендингу й
вебі; `moment` — [GHSA-4p3w-j4w9-5jqw](https://github.com/advisories/GHSA-4p3w-j4w9-5jqw)
(path traversal через нерядкове імʼя локалі), транзитив `detox > bunyan` (dev, мобільний).
Точні піни, бо гейт `lint:pnpm-overrides` вимагає, щоб діапазон тримав один мажор.

**Drop when:** `posthog-js` оголосить `fflate@>=0.4.9`, а `bunyan` — `moment@>=2.31.0`, і
`pnpm why -r` не покаже старіших копій.

**Last reviewed:** 2026-10-03

## `basic-ftp@<6.2.1` → `6.2.1`

**Why:** [GHSA-c475-qrg2-pj4r](https://github.com/advisories/GHSA-c475-qrg2-pj4r) (high) —
квадратичний за часом розбір лістингу каталогу в `Client.list()` дає CPU DoS; вразливі
`<=6.2.0`, фікс у `6.2.1`. Пакет — dev-транзитив Lighthouse CI у `apps/web` і `apps/landing`:
`@lhci/cli > lighthouse > puppeteer-core > @puppeteer/browsers > proxy-agent >
pac-proxy-agent > get-uri@6.0.5 > basic-ftp@5.3.1`. Навіть найсвіжіший `get-uri` (8.0.1)
досі оголошує `basic-ftp@^5.3.1`, тож без override фікс до дерева не доходить, а тижневий
`Dependency audit (ledger-gated)` червоніє. Override перетинає мажор (5 → 6), тому звірено
API: `get-uri` викликає лише `access`, `lastMod`, `list`, `downloadTo` і `close`, і їхні
сигнатури в `dist/Client.d.ts` 5.3.1 і 6.2.1 збігаються; `engines` у 6.2.1 — `node >=10`.
Точний пін, а не `>=`: гейт `lint:pnpm-overrides` вимагає, щоб діапазон тримав один мажор.

**Drop when:** `get-uri` (через `pac-proxy-agent`) оголосить `basic-ftp@>=6.2.1` сам, і
`pnpm why basic-ftp -r` не покаже жодної копії `<6.2.1`.

**Last reviewed:** 2026-10-03

## `browserslist@<4.28.7` → `>=4.28.7`

**Why:** CVE-2026-73088 (prototype pollution → DoS) і CVE-2026-73089 (необмежений ріст
пам'яті) у `browserslist <4.28.7`. Пакет — dev-транзитив через `@babel/core →
@babel/helper-compilation-targets` у кожному воркспейсі, але потрапляє в образ `Dockerfile.api`,
тож Trivy image scan гейтить його як HIGH. Override піднімає всі копії до 4.28.8 і змінює в
лок-файлі лише сам пакет та його дані про браузери (`caniuse-lite`, `electron-to-chromium`,
`node-releases`, `update-browserslist-db`).

**Drop when:** `@babel/helper-compilation-targets` (через `@babel/core`) оголосить
`browserslist@^4.28.7` або новіше і `pnpm why browserslist -r` не покаже жодної копії `<4.28.7`.

**Last reviewed:** 2026-09-01

---

## `node-forge` → `^1.4.3`

**Why:** `node-forge@1.4.0` тягнув 24 advisory з `pnpm audit` (9 high), зокрема
[GHSA-86w9-cpqp-85rv](https://github.com/advisories/GHSA-86w9-cpqp-85rv) (high, підробка
підпису RSA PKCS#1 v1.5), що до 2026-11-18 стояв винятком у
[`audit-exceptions.md`](docs/governance/security/audit-exceptions.md) як «патчу не існує».
2026-10-27..11-04 вийшли `1.4.1`-`1.4.3`; частину advisory (`<=1.4.2`) закриває лише
`1.4.3`. Шляхи: рантайм сервера `apps/server > @parse/node-apn@8.1.0 > node-forge` і тулінг
Expo/React Native (`@expo/cli`, `@expo/code-signing-certificates`,
`@react-native/dev-middleware > selfsigned`), які оголошують `node-forge@^1.x` і самі на
`1.4.3` не переходили, бо lockfile тримав `1.4.0`. Мажор той самий, тож API не зачеплено.
Після override `pnpm audit` не повертає жодного advisory `node-forge`.

**Drop when:** `pnpm why node-forge -r` не покаже жодної копії `<1.4.3` без override
(тобто всі споживачі самі розвʼязуються в `>=1.4.3`).

**Last reviewed:** 2026-11-18

---

## `fast-uri` → `^3.1.8`

**Why:** чотири high-адвайзорі проти `fast-uri <3.1.6`, усі патчаться в `3.1.6`:

| Advisory                                                                                                                                                    | Вразливий діапазон |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| [GHSA-5jgf-p345-68v8](https://github.com/advisories/GHSA-5jgf-p345-68v8) — host confusion через пропущену IDN-канонікалізацію на scheme-relative посиланнях | `>=3.1.3 <3.1.6`   |
| [GHSA-f65p-4m7j-42xc](https://github.com/advisories/GHSA-f65p-4m7j-42xc) — SSRF через нормалізацію некоректного IPv6                                        | `>=3.0.0 <3.1.6`   |
| [GHSA-fph4-wmhf-6fwf](https://github.com/advisories/GHSA-fph4-wmhf-6fwf) — SSRF через повторне percent-декодування хоста                                    | `>=3.1.2 <3.1.6`   |
| [GHSA-jqff-g426-hqxp](https://github.com/advisories/GHSA-jqff-g426-hqxp) — host confusion через percent-encoded нормалізацію схеми                          | `>=3.0.0 <3.1.6`   |

Історія цього запису варта окремої згадки, бо вона зворотна до звичайної. Тут override
не **лікував** вразливість, а **тримав** її: він стояв точним піном `3.1.5` без
обґрунтування (у таблиці — «— (борг)»), тож коли 2026-09-02 вийшли ці чотири адвайзорі,
опубліковані вже `3.1.6` і `3.1.7` до дерева не діставалися, і `Dependency audit` став
червоним на `main` та на кожному PR.

**Висновок ширший за цей пакет:** точний пін без записаного «чому» — це не фіксація, а
міна сповільненої дії. Селектор із діапазоном (`^3.1.6`) лагодить те, заради чого пін
ставили, і не блокує патчі. Політика вже цього вимагає — див.
[`pnpm-overrides-policy.md`](docs/governance/governance/pnpm-overrides-policy.md)
§ Правила п.1; цей випадок показує, у що обходиться борг на обґрунтуваннях.

**Оновлення 2026-10-03:** селектор піднято до `^3.1.8` через
[GHSA-hrr3-gc8f-f4qj](https://github.com/advisories/GHSA-hrr3-gc8f-f4qj) (moderate,
неузгоджена нормалізація регістру хоста через percent-encoding, вразливі `>=3.0.0 <3.1.8`).

**Drop when:** усі споживачі (`ajv`, `fast-json-stringify` і решта fastify-стека)
оголосять `fast-uri@>=3.1.6` самі, і `pnpm why fast-uri -r` не покаже жодної копії
`<3.1.6`.

**Last reviewed:** 2026-09-02

---

## Аудит-свіп 2026-11-18: `react-server-dom-webpack`, `shell-quote`, `undici`, `sharp`, `dompurify`

Тижневий `Dependency audit (ledger-gated)` був червоним: 37 непокритих advisory у
повному дереві, з них 10 critical. Пʼять override-ів нижче вже існували, але їхня
нижня межа стояла під вразливою версією, тож lockfile законно тримав стару копію.
Урок той самий, що з `fast-uri`: override із `^X.Y.Z` не підтягує патч сам, якщо
lockfile уже задовольняє діапазон, тож при новому advisory піднімай саме межу.

| Override                                          | Advisory (severity)                                                                                                                                                                                                                                                                                               | Було → стало у lockfile                             |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `react-server-dom-webpack` → `^19.2.9`            | [GHSA-xqc2-xf4c-x3h3](https://github.com/advisories/GHSA-xqc2-xf4c-x3h3) (critical, RCE у React Server Components), вразливі `>=19.2.0 <19.2.9`                                                                                                                                                                   | 19.2.8 → 19.2.9                                     |
| `shell-quote@<1.11.0` → `^1.11.0`                 | [GHSA-pqg4-j6r4-53mv](https://github.com/advisories/GHSA-pqg4-j6r4-53mv) (critical, ін'єкція команди в `quote()`), вразливі `>=1.8.4 <1.11.0`                                                                                                                                                                     | 1.10.0 → 1.12.0                                     |
| `undici@>=6.0.0 <6.29.1` → `^6.29.1` (і 7.x, 8.x) | [GHSA-qrxm-fqhp-jwvm](https://github.com/advisories/GHSA-qrxm-fqhp-jwvm), [GHSA-2m5v-pch6-74hx](https://github.com/advisories/GHSA-2m5v-pch6-74hx), [GHSA-xjj6-f33q-929c](https://github.com/advisories/GHSA-xjj6-f33q-929c), [GHSA-4w7w-5xrc-9h26](https://github.com/advisories/GHSA-4w7w-5xrc-9h26) (усі high) | 6.29.0 / 7.30.0 / 8.11.2 → 6.29.1 / 7.30.2 / 8.12.4 |
| `sharp@<0.35.5` → `^0.35.5`                       | [GHSA-wq5f-xc86-pv6w](https://github.com/advisories/GHSA-wq5f-xc86-pv6w) (high, librsvg у вбудованому libvips)                                                                                                                                                                                                    | 0.35.4 → 0.35.5                                     |
| `dompurify` → `^3.4.17`                           | [GHSA-cg2g-xh64-v4q7](https://github.com/advisories/GHSA-cg2g-xh64-v4q7) (critical), [GHSA-mrv2-3pqr-j5jr](https://github.com/advisories/GHSA-mrv2-3pqr-j5jr) (high)                                                                                                                                              | 3.4.16 → 3.4.18                                     |

**Сумісність API.** Усі пʼять у межах того самого мажору (для `0.x` — тієї самої
мінорної лінії `0.35`), тож контракт споживачів не змінюється:
`react-server-dom-webpack` тягне лише `jest-expo` (dev, мобільний);
`shell-quote` — `detox` (dev, мобільний, оголошує `^1.7.2`); `undici` —
`@expo/cli` (6.x), `jsdom` (7.x, тести web і mobile-shell), `testcontainers`
(8.x, інтеграційні тести сервера), першопартійного імпорту `undici` у коді немає;
`sharp` — `@argos-ci/core` (dev, візуальні тести web); `dompurify` — `posthog-js`
(лендинг і web). `react-server-dom-webpack@19.2.9` оголошує peer `react@^19.2.9`,
а `jest-expo` живе з `react@18.3.1`: ця розбіжність peer-ів була і на 19.2.8,
нова вона не додає.

Селектори `shell-quote`, `undici`, `sharp` переведено з `>=` на `^`, щоб
override тримав один мажор (`pnpm-overrides-policy.md` § Правила п.2).

**Drop when:** для кожного рядка — коли `pnpm why <pkg> -r` без override не
покаже жодної копії нижче пропатченої версії (споживачі самі оголосять
пропатчену межу або lockfile її утримає).

**Last reviewed:** 2026-11-18

---

## Аудит-свіп 2026-12-08: `cross-spawn`, `tar`, `dompurify`

Тижневий `Dependency audit (ledger-gated)` на `main` (5970f0e0, прогін 2026-12-07)
був червоним: 26 непокритих advisory у prod-дереві, з них 2 critical (`cross-spawn`).
Минулого тижня джоба була зелена, тобто всі advisory опубліковані за тиждень.

| Override                                | Advisory (severity)                                                                                                                                                                                                                            | Було → стало у lockfile |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `cross-spawn@>=7.0.0 <7.1.1` → `^7.1.2` | [GHSA-GHV9-86VM-4V8M](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) (critical), [GHSA-M6QR-M48X-3XHH](https://github.com/advisories/GHSA-m6qr-m48x-3xhh), [GHSA-W3GC-668G-RF8F](https://github.com/advisories/GHSA-w3gc-668g-rf8f) (high) | 7.0.6 → 7.1.2           |
| `cross-spawn@<6.0.8` → `^6.0.8`         | ті самі три advisory для лінії 6.x                                                                                                                                                                                                             | 6.0.6 → 6.0.10          |
| `tar` → `^7.5.24` (було `^7.5.21`)      | [GHSA-PH3C-P786-J4RP](https://github.com/advisories/GHSA-ph3c-p786-j4rp) (high). Решта 21 high виправлені лише в `tar@8`: виняток у [`audit-exceptions.md`](docs/governance/security/audit-exceptions.md)                                      | 7.5.21 → 7.5.24         |
| `dompurify` → `^3.5.1` (було `^3.4.17`) | [GHSA-HRXW-JJJ6-2G2J](https://github.com/advisories/GHSA-hrxw-jjj6-2g2j) (high)                                                                                                                                                                | 3.4.18 → 3.5.1          |

Окремо, без override: `react-router-dom` у `apps/web` піднято `^7.18.2` → `^7.18.7`
(тягне `react-router@7.18.7`), що закриває [GHSA-2RQ8-3RM6-2W8F](https://github.com/advisories/GHSA-2rq8-3rm6-2w8f),
[GHSA-QHGM-JJ2J-75WJ](https://github.com/advisories/GHSA-qhgm-jj2j-75wj) і
[GHSA-X8J4-G9RR-8J87](https://github.com/advisories/GHSA-x8j4-g9rr-8j87) (усі high).

**Чому `tar` не на `^8`.** `tar@8` прибрав потоковий API: `tar.extract({ cwd })` без
`file` більше не повертає Node-стрім, а `@expo/cli` саме так розпаковує npm-шаблони
(`pipeline(stream, tar.extract(...))`). Перевірено локально на `tar@8.1.5`: `create`
і `extract({ file })` працюють, потоковий варіант падає.

**Сумісність API.** `cross-spawn` і `dompurify` у межах свого мажору. `cross-spawn` 7.x
тягнуть `eslint` і `cross-env` (dev), 6.x — `execa@1` під `@expo/cli` (мобільний CLI);
`dompurify` — `posthog-js` (лендинг і web).

**Drop when:** для кожного рядка — коли `pnpm why <pkg> -r` без override не покаже
жодної копії нижче пропатченої версії.

**Last reviewed:** 2026-12-08

---

## Аудит-свіп 2026-12-25: `parse5`, `domutils`, `es-toolkit`, `axios`

Пʼять нових high у повному дереві, для всіх є пропатчена версія, тож винятків не додано.

| Override                                  | Advisory (high)                                                                                                                                    | Було → стало у lockfile |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `parse5@>=7.0.0 <8.1.1` → `^8.1.1`        | [GHSA-WP8C-JM64-5G84](https://github.com/advisories/GHSA-wp8c-jm64-5g84)                                                                           | 7.3.0, 8.0.1 → 8.1.1    |
| `domutils@>=1.3.0 <4.1.0` → `^4.1.0`      | [GHSA-42H4-GPJH-8XHF](https://github.com/advisories/GHSA-42h4-gpjh-8xhf), [GHSA-67QX-9G9R-35QR](https://github.com/advisories/GHSA-67qx-9g9r-35qr) | 3.2.2 → 4.1.2           |
| `es-toolkit@>=1.26.0 <1.53.1` → `^1.53.1` | [GHSA-MC5P-3GJ7-H877](https://github.com/advisories/GHSA-mc5p-3gj7-h877)                                                                           | 1.46.1 → 1.54.0         |
| `axios@>=1.7.6 <1.21.0` → `^1.21.0`       | [GHSA-6746-99MH-37FC](https://github.com/advisories/GHSA-6746-99mh-37fc)                                                                           | 1.20.0 → 1.23.0         |

**Хто тягне.** `parse5`: `scripts/lint-html-sri.mjs` і `jsdom` (тести). `es-toolkit`: `commitlint`.
`axios`: `@pact-foundation/pact` (контрактні тести). Усе це інструменти, не рантайм.

**`domutils` стрибає через мажор.** Його тягне `react-native-svg > css-select@5`, а 4.x лише ESM.
`css-select` вантажить тільки вхід `react-native-svg/css` (`SvgCss`, `SvgCssUri`), якого `apps/mobile`
не використовує. Якщо цей вхід знадобиться, спершу перевір збірку Metro.

**Drop when:** для кожного рядка, коли `pnpm why <pkg> -r` без override не покаже
жодної копії нижче пропатченої версії.

**Last reviewed:** 2026-12-25
