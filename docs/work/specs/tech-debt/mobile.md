# Mobile Tech Debt — Sergeant Mobile (Expo + Capacitor)

> **Last touched:** 2026-10-26 by @claude (тріаж документації: Status → Frozen за ADR-0094, файл знято з freshness-гейту). **Next review:** 2026-12-16.
> **Status:** Frozen - мобільний контур на паузі з 2026-08-25 ([ADR-0094](../../../governance/adr/0094-mobile-web-first-freeze.md)); typecheck і Jest лишаються в `pnpm check`, реєстр знято з freshness-гейту `check-tech-debt-freshness.mjs`.

> **Оновлено 2026-09-17 (звірка реєстру з HEAD).** Переміряно кожне число цього файлу. Заморозка з 2026-08-25 нижче лишається чинним рішенням — звірка її не скасовує, а лише оновлює лічильники.
>
> | Твердження                                                                                                                  | Факт на HEAD (2026-09-17)                                                                                                                                                               |
> | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
> | Jest test-файлів **148**                                                                                                    | **193** (`find apps/mobile -name '*.test.ts*'` без `node_modules`) — +45 відносно 148 (2026-07-20) попри заморозку гейтів                                                               |
> | `apps/mobile-shell` — **11** test-файлів                                                                                    | **11** ✅                                                                                                                                                                               |
> | Raw >600 monitor: 3 файли (`routine/…/adapter.ts` 735, `nutrition/…/adapter.ts` 636, `core/dashboard/HubDashboard.tsx` 604) | **2 файли**: `routine/lib/sqliteWriter/adapter.ts` **711**, `nutrition/lib/sqliteWriter/adapter.ts` **649**. `HubDashboard.tsx` вийшов зі списку — **під 600 raw**, рядок прибрано      |
> | production `: any` / `as unknown as` / `@ts-ignore` = 0                                                                     | **0** ✅ — усі 13 grep-збігів у `apps/mobile/src` це JSDoc-згадки («any thrown error», «without unsafe `as unknown as` double-casts»), не код                                           |
> | 13 Detox-сьютів                                                                                                             | **13** ✅ (`apps/mobile/e2e/*.e2e.ts`)                                                                                                                                                  |
> | Expo **52** / RN **0.76.9** / TS `~6.0.3`                                                                                   | **✅ усі три** (`apps/mobile/package.json`) — M9 лишається `dep-blocked`                                                                                                                |
> | coverage floor `apps/mobile` = 30, поза CI-виміром                                                                          | **✅** — `coverage-thresholds.json` → `"apps/mobile": 30`, і сам файл коментарем фіксує «CI тимчасово пропускає apps/mobile (web-focus phase)»                                          |
> | три live TODO (hub Phase 8, HubReports billing/H4, expo-print)                                                              | **✅ усі три живі**, і всі вже несуть дату: `useChatSend.ts:13,180`, `HubReports.tsx:45,123,163`, `reports/exportReport.ts:10` — `TODO(mobile-*): 2027-03-31`. `FIXME`/`HACK`/`XXX` — 0 |
> | `eslint-disable react-hooks/exhaustive-deps`                                                                                | **10** production-сайтів (+1 у `Toast.test.tsx`) — число з `frontend.md` §5 підтверджено                                                                                                |
>
> **Не переміряно свідомо:** 12px-floor (17 `text-2xs` + 137 `text-[<12px]`, `.text-style-*` = 0) трекається в [`frontend.md` п.8](./frontend.md) — дублювати лічильник у двох реєстрах означає гарантувати розбіжність.

> **Оновлено 2026-08-25 (mobile quality gates — ЗАМОРОЖЕНО, web-first).** Продуктове рішення власника: мобільні застосунки запускаємо **лише** якщо web доведе, що продукт потрібен. До цього моменту весь mobile-контур свідомо тримається на паузі — і це стосується тестових гейтів теж. **Що саме заморожено:** (1) Detox E2E — 13 сьютів у `apps/mobile/e2e/*.e2e.ts` лишаються в репо, але гейтом не є взагалі: **з 2026-09-14 обидва лейни знято з `pull_request:` і лишено тільки `workflow_dispatch`** (рішення founder-а, знахідка PR-M1 продуктового огляду), а разом із тригером прибрано `continue-on-error`/`exit 0` — прогін руками тепер каже правду. Доти було гірше за відсутність гейта: лейн ганявся на кожен mobile-PR і ЗАВЖДИ був зелений (Android ковтав фейл через `|| { warning }` + `exit 0` під `continue-on-error`, а iOS-крок «Run Detox iOS suite» сьюту не запускав узагалі — друкував warning і робив `exit 0`), тобто зелена галочка в списку перевірок не мовчала, а стверджувала неправду. Nightly `schedule:` прибрано ще на web-focus фазі; (2) coverage floor `apps/mobile` = **30** без CI-виміру — `test:coverage:ci` виключає `@sergeant/mobile` (`--filter=!@sergeant/mobile`), а `scripts/ci/coverage-ratchet.mjs` тримає його в `FLOOR_SKIPPED_WORKSPACES`; (3) parity-тести LS↔SQLite для mobile sqliteWriter (web має по 4–5 файлів на модуль, mobile — лише SQL-снапшот). **Це НЕ забутий борг, а рішення.** Аудит покриття 2026-08-04 ранжував «декоративний Detox» як діру №1 — під web-first фокусом ця рекомендація свідомо **не виконується**, щоб кожен наступний аудит і кожен агент не витрачали увагу на повторне «відкриття» тієї самої знахідки. **Чому не видаляємо сьюти:** 13 Detox-сьютів (`routine-full.e2e.ts` — зразковий) — актив на момент розморозки; переписувати їх з нуля дорожче, ніж тримати. **Maestro** як альтернативний E2E-фреймворк розглянутий і відхилений: його єдина перевага була саме в mobile-ніші (обхід instrumentation через black-box YAML-flow), під заморозкою питання знімається; чинним лишається рішення Q8 у [`react-native-migration.md`](../../../engineering/mobile/react-native-migration.md). **Умова розморозки** (виконувати В ЦЬОМУ порядку, коли web підтвердить продукт): прогнати обидва лейни руками (`workflow_dispatch`) і полагодити те, що впаде — instrumentation readiness на Android і busy-loop на iOS досі не розібрані, їх просто більше ніхто не ховає → повернути `pull_request:`-блок в обидва Detox-workflow (`continue-on-error`/`exit 0` уже прибрано 2026-09-14, цей крок виконаний) → повернути nightly `schedule:` → під'єднати `@sergeant/mobile` до coverage-лейна → ратчетити floor 30 вгору до факту → додати parity-тести sqliteWriter.
>
> **Оновлено 2026-08-07 (tech-debt reconcile).** **Головна знахідка: `pnpm check` на `main` був червоний, і жоден реєстр цього не фіксував.** `@sergeant/mobile#test` давав 3 fail з 1201 — обидва не регресії коду, а тести, що кодували вже виправлені баги: (1) `adapter.snapshot.test.ts` очікував event id з таймстемпом, хоча `occurredAt` прибрано з ключа навмисно (`buildCompletionEventId`, аудит W1-ROUTINE-APPEND — інакше кожен холодний старт плодив дублі, яких `INSERT OR IGNORE` не ловить); web-двійник снапшоту оновили тоді ж, mobile пропустили. (2) `Calendar.test.tsx` шукав `«💧 Випити воду»`, хоча з 2026-08-03 у полі `emoji` лежить icon-slug, і склейку з назвою прибрали (аудит 2026-08-04, знахідка 12). Виправлено; сюїт зелений — 182 suites / 1201 tests / 6 snapshots. **Урок для процесу:** mobile-jest не входить у CI-lane покриття (`--filter=!@sergeant/mobile`), а `pnpm check` локально ганяють рідко — тому mobile-регресії живуть довше за web-івські. Це той самий корінь, що й TC-03 нижче.
>
> Новий запис: **типографіка mobile не має семантичної шкали, і це блокує механічний гейт.** Замір на HEAD — `apps/mobile/src` містить **156** порушень 12px-floor (17 `text-2xs` + 139 `text-[NNpx]` з NN < 12) при **нулі** вживань `.text-style-*`. Web-гейт [`scripts/check-design-conventions.mjs`](../../../../scripts/check-design-conventions.mjs) цим проходом розширено на `apps/web/src` + `apps/landing/src` + `apps/mobile-shell/src`; `apps/mobile/src` свідомо лишився поза скоупом — не тому, що порушень багато, а тому, що **мігрувати немає куди**: у NativeWind-пресеті немає ролей, еквівалентних `.text-style-{display,headline,title,body,label,caption,overline,code}`. Порядок робіт: (1) шкала для mobile — owner-decision щодо ролей і розмірів, (2) burndown 156 сайтів, (3) `apps/mobile/src` у `SCAN_DIRS`. Пов'язаний пункт — `frontend.md` п.8 «Mobile теми». Правило `focusVariant` для mobile не застосовне (немає клавіатурного фокуса). **Окремо:** `test:coverage:ci` виключає `@sergeant/mobile` (`--filter=!@sergeant/mobile`), тож coverage floor **30** нижче не має жодного CI-виміру — ратчет TC-03 упирається спершу в під'єднання mobile до coverage-лейна, а не в headroom.
>
> **Оновлено 2026-07-20.** Wave 2 triage (Tasks 7–8): `NotificationsSection` wired to `useMonthlyPlan` (Phase 6 closed); `RoutineSection` already on `useRoutinePrefs` (closed — stale TODO removed earlier). Still blocked: `useChatSend` Phase 8 hub-context, HubReports billing/paywall, `exportReport` expo-print. Re-audit: **0** production files над 600 **effective** LOC. Raw >600 monitor: `routine/lib/sqliteWriter/adapter.ts` 735/~597, `nutrition/lib/sqliteWriter/adapter.ts` 636/~533, `core/dashboard/HubDashboard.tsx` 604/~481. Type-bypass allowlist **порожній**. Test-файлів: **148** (mobile) + **11** (mobile-shell). Coverage floor lines = **30**. Expo **52** / RN **0.76.9**; M9 SDK 53 — dep-blocked.
>
> **Оновлено 2026-06-04.** PR [#3363](https://github.com/Skords-01/Sergeant/pull/3363) закрив adapter/PlanCalendar; **2026-06-15:** `diff.ts` декомпозовано → лічильник >600 eff **0**.

> **Оновлено 2026-05-15 (code-debt audit annex).** Monorepo-wide code-debt scan (Claude Opus 4.7 external session). `useChatSend.ts` Phase 8 hub-context TODO was newly tracked here; still open — see §6 TODO table (`🚫 Blocked-reason: owner-decision`). `NotificationsSection` Phase 6 and `RoutineSection` canonical-storage rows closed 2026-07-20 (Wave 2 triage).

> **Оновлено 2026-05-13 (roast #10).** Registry revalidated alongside `docs/work/specs/audits/2026-05-13-mobile-reliability-ux-roast.md`:
> ModuleErrorBoundary TODO(phase-10) closed — `componentDidCatch` now forwards via `captureError` (no DSN required for the call itself; gating remains inside `lib/observability.ts`). `useRoutineReminders.ts` no longer holds a stale entry in the mobile `no-strict-bypass` allowlist. Large-file inventory drifted: `fizruk/lib/dualWrite/adapter.ts` 737 → 804 (+67), `PlanCalendar.tsx` 616 → 661 (+45), plus two newly-over-600 files — `fizruk/lib/dualWrite/diff.ts` 633 and `routine/pages/Calendar.tsx` 628.
>
> **Оновлено 2026-05-13 (roast #10 follow-up).** Видалено dead-code файл `apps/mobile/src/modules/shared/ModuleErrorBoundary.tsx` (206 LOC) — audit roast P2.1 ✅ closed. Pre-flight `grep -rn "modules/shared/ModuleErrorBoundary\|shared/ModuleErrorBoundary" apps/mobile` → 0; `grep -rn 'require\.context\|import(".*ModuleErrorBoundary' apps/mobile` → 0. Єдиним живим пер-модульним боундарі залишається `apps/mobile/src/core/ModuleErrorBoundary.tsx`.
>
> **Оновлено 2026-05-13 (T7 verification job).** Додано T7 verification job: `.github/workflows/mobile-flaky-verify.yml`
> гонить mobile jest-suite 20 разів поспіль (workflow_dispatch + weekly Monday 05:00 UTC cron) і
> фейлить на першому fail-і — baseline для зняття «⏳ flaky» tag-у з roadmap T7.
>
> **Оновлено 2026-05-12.** Registry revalidated after mobile onboarding decomposition:
> `OnboardingWizard.tsx` is now a thin 390-LOC shell, with `wizardState`, `useReduceMotion`,
> `StepIndicator`, `WelcomeStep`, `ModulesStep`, `GoalsStep`, and shared onboarding style helpers
> living under `apps/mobile/src/core/onboarding/`. Current large-file carry-over is 2 files:
> `fizruk/lib/dualWrite/adapter.ts` and `PlanCalendar.tsx`.
>
> **Оновлено 2026-05-03.** Перша версія registry: інвентаризація mobile-частини
> монорепо, що раніше трекалась лише фрагментарно у `frontend.md` та audit-у
> `docs/work/specs/audits/archive/2026-04-28-sergeant-comprehensive-audit.md`. Цей файл — living
> burndown для `apps/mobile/**` (Expo 52 + RN 0.76) та `apps/mobile-shell/**`
> (Capacitor wrapper навколо `apps/web`).

> Scope: **`apps/mobile/`** (Expo 52, React Native 0.76, NativeWind, MMKV, Jest 29)
> та **`apps/mobile-shell/`** (Capacitor 7 wrapper + Vitest unit tests).
>
> Методологія: пофайловий аудит код-маркерів (`as unknown as`, `: any`,
> `@ts-ignore`, `localStorage.*`), great-LOC big-files cutoff (>600 LOC),
> TODO/FIXME, скіпнуті тести, observability gating. Перший PR — лише цей
> документ + ESLint guardrail-extension у [PR #1277](https://github.com/Skords-01/Sergeant/pull/1277).
> Виправлення йдуть окремими тематичними PR (див. [Roadmap](#roadmap--pr-breakdown)).

> **Як читати:** позначки в стовпчику «Статус» оновлюються в момент злиття PR.
> Це жива сторінка — не «звіт», а контроль міграцій.

> **CI freshness gate.** Маркер `**Оновлено YYYY-MM-DD.**` у заголовку
> перевіряє [`scripts/check-tech-debt-freshness.mjs`](../../../../scripts/check-tech-debt-freshness.mjs)
> у складі `pnpm lint`. PR падає, якщо маркер старший за 60 днів
> (поріг — `FRESHNESS_THRESHOLD_DAYS`). Re-validate сторінку (статуси,
> цифри, нові пункти) і онови дату — будь-який інший edit без бампу
> маркера лічильник не скидає.

## Фізрук: видалення підходів і вправ не синхронізується (2026-11-26)

Мобільний `fizruk/lib/dualWrite/adapter.ts` має ту саму ваду, яку у вебі закрито в `adapter.reconcile.ts` і `adapter.unchanged.ts` (знахідки `FULL-20261126-FIZRUK-1`, `-FIZRUK-2`): видалений підхід чи вправа не дістає tombstone і воскресає на іншому пристрої, а збереження тренування переписує всі рядки з новим `updated_at` і за LWW затирає зміну другого пристрою. Рішення власника 2026-11-26: відкласти до зняття паузи ADR-0094. При розморожуванні перенести обидва фікси з веба.

## Знахідки аудитів, відкладені до розморожування (2026-12-08)

Рішення власника 2026-12-08: знахідки реєстру [`findings.json`](../audits/verification/findings.json), що лишились тільки в `apps/mobile`, мають статус `accepted` до зняття паузи ADR-0094. Веб-частину кожної вже закрито. При розморожуванні пройти цей список першим.

- `UNIFY-1-4`: обʼєм тренування без фільтра типу (coachSnapshot.ts, weeklyDigestAggregates.ts).
- `UNIFY-1-11`: алерти лімітів буквальним calcCategorySpent (finyk Overview.tsx:176).
- `UNIFY-1-19`: прогрес дня прибитий до сьогодні (routine useCalendarAggregates.ts:138).
- `UNIFY-2-13`: копія clamp0 (nutrition recipeBookStore.ts:42).
- `ORPHAN-20260805-5u430`: сирітські TxListItem.tsx, ui/Banner.tsx, ui/PageSkeleton.tsx.
- `ORPHAN-20260805-5u433`: локальний пошук замість @sergeant/insights.
- `EXT-20260805-3-1`: оплата повз IAP.
- `EXT-20260805-3-2`: Privacy Nutrition Labels і Data Safety.
- `EXT-20260805-3-3`: видалення акаунта в застосунку (вимога Apple).
- `ICONS-20260821-5-1`: емодзі-пікери Фініка.
- `ICONS-20260821-5-2`: декоративні емодзі поза Фініком.
- `ICONS-20260821-5-4`: мертві поля emoji (тримаються даними мобайла).
- `SLOP-20260901-F7`: емодзі-як-дані, сирий hex, lucide-react-native.
- `SECURITY-20260804-EXPO`: застарілий Expo SDK 52.
- `SECURITY-20260804-SQLITE`: мобільна SQLite без шифрування.
- `AIP-20260805-B5`: чат показує ✅ для дій, яких не сталося.
- `AIP-20260805-B6`: чат шле порожній context.

## Зміст

1. [Summary — per-category](#summary--per-category)
2. [Type-safety bypasses (`as unknown as`, `as any`, `@ts-ignore`)](#type-safety-bypasses)
3. [`: any` types у production-коді](#-any-types)
4. [Storage / cloud-sync інваріанти](#storage--cloud-sync)
5. [Великі файли (>600 LOC)](#великі-файли-600-loc)
6. [TODO/FIXME маркери](#todofixme-маркери)
7. [Observability — Sentry RN](#observability--sentry-rn)
8. [Tests — coverage & flakiness](#tests--coverage--flakiness)
9. [Capacitor (`apps/mobile-shell`) — coverage](#capacitor-appsmobile-shell--coverage)
10. [TypeScript-version drift](#typescript-version-drift)
11. [Roadmap — PR breakdown](#roadmap--pr-breakdown)

---

## Summary — per-category

| Категорія                                | Статус                  | Короткий висновок                                                                                                                                                   |
| ---------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ESLint guardrails                        | ~~Блокер~~ → **OK**     | ✅ [PR #1277](https://github.com/Skords-01/Sergeant/pull/1277). `no-raw-local-storage` + `no-strict-bypass` тепер активні на `apps/mobile/src` + `apps/mobile/app`. |
| Type-safety bypasses (`as unknown as X`) | ~~Високий~~ → **OK**    | ✅ Allowlist порожній (M3–M5 done). Production `as unknown as` = 0 (лише JSDoc згадки).                                                                             |
| `: any` types у production               | ~~Високий~~ → **OK**    | ✅ [PR #1461](https://github.com/Skords-01/Sergeant/pull/1461). 0 production-файлів з `: any`.                                                                      |
| Storage migration                        | **OK** (guardrail-only) | RN не має `localStorage`; усі persist через MMKV adapter.                                                                                                           |
| Cloud-sync invariants                    | **OK**                  | `no-raw-tracked-storage` OK.                                                                                                                                        |
| Великі файли (>600 LOC)                  | **Низький / monitor**   | **0** files >600 **effective** LOC. Raw>600 monitor: два sqliteWriter-адаптери (`HubDashboard` вийшов зі списку 2026-09-17 — див. §5).                              |
| TODO/FIXME маркери                       | **Низький**             | Settings Phase 6 + RoutineSection **closed**; ~4 live blocked (hub Phase 8, HubReports billing/H4, expo-print).                                                     |
| Observability (Sentry RN)                | **Середній**            | Code ready; DSN provisioning — M7 `external-infra`.                                                                                                                 |
| Tests — Jest                             | **OK**                  | **193** test-файли (переміряно 2026-10-08; було 148/187). Skipped/`xit` — 0. Coverage floor lines **30**.                                                           |
| Capacitor coverage                       | **OK**                  | **11** test-файлів у `apps/mobile-shell` (boundary + native bridge supplements).                                                                                    |
| TypeScript-version drift                 | **OK**                  | `~6.0.3` aligned. Expo SDK 52→53 — M9 `dep-blocked`.                                                                                                                |

---

## Type-safety bypasses

ESLint правило [`sergeant-design/no-strict-bypass`](../../../../packages/eslint-plugin-sergeant-design/index.js)
блокує нові `@ts-expect-error`, `@ts-ignore`, `as any`, та `as unknown as X`
у production-коді на `apps/mobile/src/**` + `apps/mobile/app/**`
([PR #1277](https://github.com/Skords-01/Sergeant/pull/1277)).

**Стан 2026-07-20:** allowlist у `eslint.mobile.js` **порожній**; production
`as unknown as` = **0** (M3/M4/M5 closed). Нові bypasses падають на lint.

---

## `: any` types

**Стан:** 0 production-файлів. ✅ [PR #1461](https://github.com/Skords-01/Sergeant/pull/1461)
закрив M2 — `TxRow.tsx` + `TxListItem.tsx` дзеркалять `TxRowTx` interface
з веб-twin-а byte-for-byte; `accounts: readonly MonoAccount[]`,
`txSplits: TxSplitsMap`, `customCategories: readonly CustomCategoryInput[]`,
`onPressManual` / `onSwipeDeleteManual` тепер `(tx: TxRowTx) => void`.
Директиви `eslint-disable @typescript-eslint/no-explicit-any` прибрано.

**Next:** додати `apps/mobile/src/**` до scope правила
`@typescript-eslint/no-explicit-any` у `eslint.config.js` як guardrail
(наразі активне лише для web/server) — окремий ~10-рядковий PR, не блокує.

---

## Storage / cloud-sync

### Прямі `localStorage.*` виклики

**Стан:** 0 production call-сайтів. У RN глобал `localStorage` відсутній взагалі —
будь-який прямий виклик призведе до runtime-крешу. ESLint правило
[`sergeant-design/no-raw-local-storage`](../../../../packages/eslint-plugin-sergeant-design/index.js)
розширене на `apps/mobile/src/**` + `apps/mobile/app/**` у [PR #1277](https://github.com/Skords-01/Sergeant/pull/1277)
без allowlist (всі `localStorage` згадки на mobile — у JSDoc-коментарях, що
документують web→mobile порт; AST-traversal коментарі не торкається).

### MMKV adapter

`apps/mobile/src/lib/storage.ts` — primitive: `safeReadLS` / `safeReadStringLS` /
`safeWriteLS` / `safeRemoveLS`, що дзеркалить веб-API над `react-native-mmkv`
instance `id: "sergeant.mobile.v1"`.

### Cloud-sync дисципліна

`useLocalStorage` (RN-варіант) зобов'язаний викликати `enqueueChange(key)`
після кожного запису для tracked-keys із shared registry
[`packages/shared/src/sync/modules.ts`](../../../../packages/shared/src/sync/modules.ts)
(після PR #052c mobile-side `sync/config.ts` видалений
разом з рештою v1 engine tree — `SYNC_MODULES` тепер тільки в shared).
Альтернатива — `useSyncedStorage` обгортка, яка робить це автоматично.
ESLint правило [`sergeant-design/no-raw-tracked-storage`](../../../../packages/eslint-plugin-sergeant-design/index.js)
блокує `useLocalStorage` з tracked-keys поза `useSyncedStorage`. **Стан: OK** —
allowlist на 1 файл (`useSyncedStorage.ts` сам), 0 інших порушень.

---

## Великі файли (>600 LOC)

**0** production-файлів >600 **effective** LOC у `apps/mobile/` (re-audit 2026-07-20;
звірено 2026-09-17 — raw >600 лишилось **два** файли, обидва нижче).
`max-lines` Hard Rule #18 на mobile **не** enforced (web/server only); inventory —
для visibility. Raw >600 monitor:

| Файл                                            | raw (2026-09-17)   | Нотатка                                   |
| ----------------------------------------------- | ------------------ | ----------------------------------------- |
| `modules/routine/lib/sqliteWriter/adapter.ts`   | **711** (було 735) | Monitor                                   |
| `modules/nutrition/lib/sqliteWriter/adapter.ts` | **649** (було 636) | Monitor                                   |
| ~~`core/dashboard/HubDashboard.tsx`~~           | **< 600**          | Вийшов зі списку — зі спостереження знято |

Історично закриті: `adapter.ts` / `PlanCalendar` (#3363), `diff.ts` → `diff/`,
`Calendar.tsx` → `pages/Calendar/` (#2780), `TransactionsPage` (#1453),
`CelebrationModal` (#1465), `OnboardingWizard` → 390 LOC.

---

## TODO/FIXME маркери

Live / closed markers у `apps/mobile/src` (не-test), triage 2026-07-20 (Wave 2 / Tasks 7–8):

| Файл                                     | Маркер                                                              | Статус                                                                                                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core/settings/NotificationsSection.tsx` | `TODO(mobile-migration, Phase 6): wire to useMonthlyPlan`           | ✅ Closed 2026-07-20 — wired to `useMonthlyPlan` (toggle + hour/minute; permission gate mirrors nutrition).                                                             |
| `core/settings/RoutineSection.tsx`       | `TODO(mobile-migration): swap for canonical routine-module storage` | ✅ Closed (pre-existing) — already on `useRoutinePrefs` / SQLite `routine_prefs`; orphan `@routine_prefs_v1` retired. Stale registry row removed.                       |
| `core/hub/useChatSend.ts`                | `TODO Phase 8` — mobile hub-context                                 | 🚫 Blocked-reason: owner-decision — `context = ""` until Phase 8 hub-context builder (web `buildContextMeasured` / shared lift); empty string is server-safe «no data». |
| `core/hub/HubReports.tsx`                | `TODO(billing)` paywall + `TODO(H4)` WeeklyDigestCard               | 🚫 Blocked-reason: owner-decision — no mobile entitlement/`PaywallModal` surface yet (`useFlag` gate stays); H4 digest card lands separately.                           |
| `core/hub/reports/exportReport.ts`       | `TODO(export): expo-print`                                          | 🚫 Blocked-reason: dep-blocked — HTML share via `expo-sharing` is the interim path; real PDF needs `expo-print` (do not bump Expo SDK here).                            |

## `AI-LEGACY:` / `FIXME` / `HACK` / `XXX` — 0. ModuleErrorBoundary TODO(phase-10) — closed.

## Observability — Sentry RN

`apps/mobile/src/lib/observability.ts` (Phase 12 scaffold):

- `initObservability()` — гейтується `EXPO_PUBLIC_SENTRY_DSN` через
  `apps/mobile/src/lib/observability/env.ts:getSentryDsn()`. Без DSN —
  лог `"[observability] sentry disabled (no DSN)"` і ранній return.
- `captureError(error, context?)` — wrap навколо `Sentry.captureException`,
  не дає Sentry зламати host-app (try/catch + console.error fallback).
- Ідемпотентний (`Sentry.init` не викликається повторно).
- Покрито Jest-тестом `apps/mobile/src/lib/observability.test.ts`
  (mock `@sentry/react-native` та `getSentryDsn`, перевірка обох гілок).

**Стан P1 (operational):** на staging/prod DSN ще **не** виставлено →
помилки не агрегуються в Sentry. Розблокування: створити DSN-проект у
Sentry для mobile та виставити `EXPO_PUBLIC_SENTRY_DSN` у Expo build secrets
(Expo EAS Secrets або CI env). Жодного коду більше дописувати не треба —
Phase 12 scaffold уже готовий.

`apps/mobile/src/core/ModuleErrorBoundary.tsx` TODO(phase-10) — **closed**
2026-05-13. `componentDidCatch` тепер викликає `captureError(error, { moduleName, source: "mobile.ModuleErrorBoundary" })` через `@/lib/observability`. До провіжнінгу DSN це лишається лог-у-консоль (як і раніше), але код-сайт уже готовий — DSN-PR більше не вимагає правок цього файла.

---

## Observability — PostHog Mobile

`apps/mobile/src/lib/observability/posthog.ts` (PR-15 parity):

- `initPostHog()` — гейтується `EXPO_PUBLIC_POSTHOG_KEY` через
  `apps/mobile/src/lib/observability/posthogEnv.ts:getPostHogKey()`. Без key —
  повний no-op (жодного fetch, жодного MMKV write).
- `capturePostHogEvent(name, payload)` — fire-and-forget. Події до завершення
  init буферизуються (до `MAX_QUEUE = 100`), після — летять напряму у HTTP
  `/capture/` endpoint.
- `identifyPostHogUser(userId, traits)` / `resetPostHog()` — wired через
  `AnalyticsIdentityBridge` + `IdentityBridge` при login/logout.
- Super-properties: `platform` (iOS/Android), `is_capacitor: false`, `is_expo: true`.
- Покрито Jest-тестом `apps/mobile/src/lib/__tests__/posthog.test.ts`
  (10 тестів: no-op гейт, buffering, identify stitch, reset).

**Стан (2026-05-07):** код готовий. Для активації потрібно лише виставити
`EXPO_PUBLIC_POSTHOG_KEY` у Expo EAS Secrets (той самий project key, що й
`VITE_POSTHOG_KEY` для web). Опційно `EXPO_PUBLIC_POSTHOG_HOST` (default:
`https://eu.i.posthog.com`).

---

## Tests — coverage & flakiness

> **⛔ ЗАМОРОЖЕНО (web-first, 2026-08-25).** Усе нижче в цій секції лишається
> описом фактичного стану, але **не є активним боргом**: mobile quality gates
> свідомо на паузі до продуктового рішення запускати мобільні застосунки.
> Повний обсяг заморозки, причини і порядок розморозки — у шапці цього файлу
> (блок «Оновлено 2026-08-25»). Не заводь PR на «полагодити Detox» чи
> «підняти mobile coverage», доки заморозку не знято.

- **193 test-файли** у `apps/mobile` (Jest 29 + `jest-expo` preset; переміряно 2026-10-08, було 148/187).
- **Coverage floor:** lines **30** (`coverage-thresholds.json`) — **без CI-виміру**: `test:coverage:ci` виключає `@sergeant/mobile`, тому floor не гейтить нічого (заморожено, див. шапку).
- **Detox E2E:** 13 сьютів, лейни лише за `workflow_dispatch` (заморожено, див. шапку).
- **Skipped tests:** 0.
- **`AI-LEGACY:` у тестах:** 0.

Detailed test-stability audit (timing-sensitive, snapshot-drift) — окремий PR.
Quick-grep flaky-індикаторів (`flaky`, `unstable`, `retries`, `setTimeout` всередині
`it`) виявив 2 файли, що використовують `jest.useFakeTimers()` — це норма для
hook-тестів з `useEffect` cleanup, не сигнал flaky.

**T7 verification gate ([sprint-roadmap §1.1](https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/sprint-roadmap-q2q3-2026.md#11-tech-борг)).**
Гіпотеза «mobile suite є flaky через `isReduceMotionEnabled` mock» закрита у
PR [#2453](https://github.com/Skords-01/Sergeant/pull/2453) (commit
[`53853e00`](https://github.com/Skords-01/Sergeant/commit/53853e00) для
OnboardingWizard + [`f11c1f49`](https://github.com/Skords-01/Sergeant/commit/f11c1f49)
для WeeklyDigestFooter / HubSettingsPage). Verification:
[`.github/workflows/mobile-flaky-verify.yml`](../../../../.github/workflows/mobile-flaky-verify.yml)
— manual `workflow_dispatch` (+weekly cron) job, який гонить `pnpm --filter
@sergeant/mobile test` 20 разів поспіль і фейлить на першій помилці. Baseline-rule:
20/20 green поспіль за останній місяць → знімаємо flag «⏳ Очікує 20-run CI verification»
з roadmap-у. Якщо < 20/20 — fail-rate (X/20) логується у цьому файлі як baseline
і застосовуємо OnboardingWizard fix-pattern (`mockResolvedValue(false)` замість
never-resolving Promise).

| Дата      | Run number | Result | Notes                                                                                                                               |
| --------- | ---------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| _pending_ | —          | —      | Initial 20-run baseline ще не запускалось. Після merge T7 PR — actions → «Mobile flaky-tests verification (20-run)» → Run workflow. |

---

## Capacitor (`apps/mobile-shell`) — coverage

`apps/mobile-shell/` — Capacitor 7 wrapper навколо `apps/web` (build glue,
не app-код). Тести (Vitest), re-audit 2026-07-20 — **11** файлів:

- `src/__tests__/boundary.test.ts`, `deepLinkBridge.test.ts`, `parseDeepLink.test.ts`
- `src/platform.test.ts`, `src/index.test.ts`, `src/auth-storage.test.ts` (+ supplement)
- `src/barcodeNative.test.ts` (+ supplement), `src/pushNative.test.ts` (+ supplement)

✅ [PR #1415](https://github.com/Skords-01/Sergeant/pull/1415) + [PR #2538](https://github.com/Skords-01/Sergeant/pull/2538)
(boundary / native-bridge coverage). M8 — done.

---

## TypeScript-version drift

| App / Package       | TypeScript version |
| ------------------- | ------------------ |
| `apps/web`          | `^6.0.3`           |
| `apps/server`       | `^6.0.3`           |
| `apps/mobile`       | `~6.0.3`           |
| `apps/mobile-shell` | (наслідує root)    |

Monorepo на TS 6.x (Hard Rule #19). Historical `tools/openclaw` workspace і `packages/openclaw-plugin` видалено — OpenClaw повністю декомісовано ([ADR-0075](../../../governance/adr/0075-openclaw-gateway-decommissioned.md); ADR-0055 — історія). Рядок `packages/openclaw-plugin` з таблиці знято 2026-09-17: пакета в `packages/` немає.

Залишковий platform drift — **Expo SDK 52 → 53** (не TypeScript): див. ADR-0063 і roadmap M9 нижче.

---

## Roadmap — PR breakdown

| #   | PR                                          | Скоуп                                                                                                  | Estimate  | Status                                                                                                                                                                          |
| --- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------ | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1  | Mobile ESLint guardrail-extension           | `eslint.config.js`: scope `no-raw-local-storage` + `no-strict-bypass` на mobile, 7 файлів в allowlist. | done      | ✅ [#1277](https://github.com/Skords-01/Sergeant/pull/1277)                                                                                                                     |
| M2  | Mobile `: any` cleanup                      | `TxRow.tsx` + `TxListItem.tsx`: `any` → `TxRowTx` (mirror веб-twin shape-а).                           | XS (0.5h) | done — ✅ [#1461](https://github.com/Skords-01/Sergeant/pull/1461)                                                                                                              |
| M3  | Domain-shape alignment fizruk × 4           | `WorkoutJournalSection`, `useCustomExercises`, `useRecovery`, `Exercise` — drop `as unknown as`.       | M (3-4h)  | done 2026-05-15 (PR-03: journal selectors widened, 3-file adapter `lib/toDomain.ts`, explicit literal у `useCustomExercises.add`, 4 allowlist rows dropped)                     |
| M4  | Domain-shape alignment finyk × 2            | `CategoryChartSection`, `TransactionsPage` (snapshot adapter).                                         | S (1-2h)  | done 2026-05-15 (PR-02: `readonly string[]` palette, `upgradeCategory()` reuse, 2 allowlist rows dropped)                                                                       |
| M5  | `expo-notifications` SDK 52 type alignment  | `useRoutineReminders.ts` — drop `as unknown as Notifications.NotificationTriggerInput`.                | S (1h)    | done — drop cast, build typed `WeeklyTriggerInput` inline (PR pending)                                                                                                          |
| M6  | Decompose `TransactionsPage.tsx` (1215 LOC) | Mirror web's `pages/transactions/**` split.                                                            | L (1d)    | done — ✅ [#1453](https://github.com/Skords-01/Sergeant/pull/1453)                                                                                                              |
| M6b | Decompose `CelebrationModal.tsx` (671 LOC)  | Розбити на orchestrator + `confetti/` + `haptics.ts` + `hooks/` + `constants.ts` + `types.ts`.         | M (3-4h)  | done — ✅ [#1465](https://github.com/Skords-01/Sergeant/pull/1465)                                                                                                              |
| M7  | Sentry RN DSN provisioning                  | Створити Sentry project, виставити `EXPO_PUBLIC_SENTRY_DSN` в Expo EAS Secrets.                        | XS (0.5h) | 🚫 Blocked-reason: external-infra — TODO (code-sites ready — `ModuleErrorBoundary` forwarding closed 2026-05-13; чекає Sentry project + `EXPO_PUBLIC_SENTRY_DSN` в EAS Secrets) |
| M8  | Capacitor native-bridge integration tests   | Mock Capacitor plugins + JS-API контракт-тести для `pushNative`, `barcodeNative`.                      | M (3-4h)  | ✅ done — [PR #2538](https://github.com/Skords-01/Sergeant/pull/2538) (23 boundary tests)                                                                                       |
| M9  | Expo SDK 53 upgrade (mobile platform)       | `apps/mobile` Expo 52 → 53 per ADR-0063. TS 6.x already aligned.                                       | M-L       | 🚫 Blocked-reason: dep-blocked — SDK 53 bump tracked separately (not TS drift)                                                                                                  |

Кожен PR — ізольований, тестується окремо `pnpm lint` + (де доречно)
`pnpm --filter @sergeant/mobile test`.

---

## Status log

- **2026-05-01:** Перша версія registry. ESLint guardrail-extension на mobile
  ([#1277](https://github.com/Skords-01/Sergeant/pull/1277)). Inventory
  верифіковано grep-ом + ESLint dry-run на свіжому `main`.
- **2026-05-03:** [#1453](https://github.com/Skords-01/Sergeant/pull/1453)
  декомпозував `TransactionsPage.tsx` (1215 LOC, найбільший файл у репо) на 14
  модулів у `pages/Transactions/` (оркестратор 523 LOC + types/utils + 3 хуки +
  9 компонентів). M6 → done. Великі файли (>600 LOC) на mobile: 5 → 4.
- **2026-05-03:** [#1461](https://github.com/Skords-01/Sergeant/pull/1461)
  закрив M2 — `TxRow.tsx` + `TxListItem.tsx` `any` → `TxRowTx` (mirror
  веб-twin shape-а), `eslint-disable @typescript-eslint/no-explicit-any`
  директиви прибрано. `: any` у production — 0.
- **2026-05-03:** [#1465](https://github.com/Skords-01/Sergeant/pull/1465)
  декомпозував `CelebrationModal.tsx` (671 LOC) на 6 модулів у
  `components/ui/CelebrationModal/` (оркестратор 297 LOC + `confetti/` + `haptics.ts` +
  `hooks/` + `constants.ts` + `types.ts` + `index.ts`). Великі файли (>600 LOC) на mobile: 4 → 3.
- **2026-05-03:** [#1467](https://github.com/Skords-01/Sergeant/pull/1467)
  (unified KVStore) побічно стоншив `OnboardingWizard.tsx` 623 → 593 LOC
  (12 insertions / 42 deletions), що відсунуло файл під поріг 600.
  Великі файли (>600 LOC) на mobile: 3 → 2.
- **2026-05-12:** mobile onboarding burn-down — `OnboardingWizard.tsx` 805 → 390 LOC,
  extracted `wizardState`, `useReduceMotion`, `StepIndicator`, `WelcomeStep`,
  `ModulesStep`, `GoalsStep`, and shared style helpers under `core/onboarding`.
  Re-count shows 2 current >600 files: `fizruk/lib/dualWrite/adapter.ts` 737 and
  `fizruk/pages/PlanCalendar.tsx` 616.
- **2026-05-06:** M5 closeout — `apps/mobile/src/modules/routine/hooks/useRoutineReminders.ts`
  більше не кастить трігер через `as unknown as Notifications.NotificationTriggerInput`.
  Hook будує типізований `WeeklyTriggerInput` inline з
  `Notifications.SchedulableTriggerInputTypes.WEEKLY` поверх Expo-agnostic
  `{weekday, hour, minute}` shape, який тепер повертає
  `computeTriggerForHabitWeekday` (раніше включав некоректний
  `repeats: true` — це поле є тільки у `TimeIntervalTriggerInput`, не у
  `WeeklyTriggerInput`). Mobile hook + routine-domain тести оновлено.
- **2026-06-04:** PR [#3363](https://github.com/Skords-01/Sergeant/pull/3363)
  (wave-1 delegation fan-out) закрив §5 «Великі файли» × 2: ✅
  `fizruk/lib/dualWrite/adapter.ts` (804 LOC) декомпозовано на orchestrator
  (188 LOC) + 9 per-operation-family файлів; ✅
  `fizruk/pages/PlanCalendar.tsx` (661 LOC) стоншено до 406 LOC.
  Великі файли (>600 LOC) на mobile: 3 → 1
  (лишався `fizruk/lib/dualWrite/diff.ts` 633).
- **2026-06-15:** `diff.ts` декомпозовано у `lib/dualWrite/diff/` → лічильник **0**.
- **2026-07-20:** Full reconcile — summary/type-bypass/TODO/tests/Capacitor
  цифри синхронізовано з HEAD; raw>600 monitor-лист оновлено (sqliteWriter + HubDashboard).

## Стан виконання

> Тріаж 2026-10-26: реєстр Frozen за ADR-0094.

- Відкриті M7/M9/Phase 8/HubReports/expo-print - 🚫 blocked (external/dep/owner), чекають розморозки.
- Mobile coverage floor і 12px-floor з [`tech-debt-assessment-2026-07-01.md`](./tech-debt-assessment-2026-07-01.md) живуть тут і заморожені разом із реєстром.
- Файл прибрано з `DEFAULT_FILES` у `scripts/check-tech-debt-freshness.mjs`; при розморозці повернути.
