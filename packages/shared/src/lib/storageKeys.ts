/**
 * Centralized localStorage key constants.
 * Prevents magic strings scattered across the codebase.
 *
 * When adding a new key:
 * 1. Prefer SQLite over a new LS/MMKV slot — додай колонку у відповідну
 *    Drizzle-схему `packages/db-schema/src/sqlite/<module>.ts`, додай op-log
 *    write helper (через `enqueueSyncOp` з
 *    `packages/db-schema/src/sqlite/syncOpOutboxEnqueue.ts`), і додай
 *    table whitelist у `OP_LOG_TABLE_REGISTRY` сервера
 *    (`apps/server/src/modules/sync/syncV2.ts`). Так ключ автоматично
 *    учасник cross-device sync v2 (`POST /api/v2/sync/push`).
 * 2. Якщо все-таки LS/MMKV (UI-only prefs, кеш Mono API, residual
 *    bootstrap-state) — додай ключ нижче. **Не додавай у `SYNC_MODULES`**:
 *    blob-sync engine (v1) знятий з production у PR #052b/c (див. ADR-0047
 *    і ADR-0011 amendment 2026-05-10). `SYNC_MODULES` registry тримає
 *    лише `profile` як test-fixture для ESLint parity-check; нові
 *    cross-device-keys ідуть через op-log v2, не через його реєстр.
 *
 * `@deprecated`-marker нижче на ключі = tombstone: писати у нього не
 * можна (residual-import drains у SQLite на boot), літерал залишений
 * лише для cross-module reads / fixtures.
 *
 * Терміни `@removeBy` перенесено 2026-11-21 з 2026-12-01 на 2027-03-01
 * (рішення власника): знімати після закриття бети (гейт до 2027-02-28),
 * коли тестери точно переїхали. Раніше, 2026-09-03, перенесено з
 * 2026-09-01 на 2026-12-01:
 * прибрати tombstone означає прибрати й residual-import drain, тобто
 * вирішити, що застарілі localStorage-дані вже нікому не треба
 * підбирати. Це рішення власника про долю legacy-даних бета-тестерів,
 * не рефакторинг — реєстр у `docs/work/specs/tech-debt/frontend.md`
 * § «Прострочені `@removeBy` 2026-09-01».
 */
export const STORAGE_KEYS = {
  // ─── Hub ──────────────────────────────────────────────────────────────
  DARK_MODE: "hub_dark_mode_v1",
  LAST_MODULE: "hub_last_module",
  /**
   * @deprecated Stage 8 PR #057r-tombstone — use SQLite `routine_*` tables via `loadRoutineState()`.
   * @removeBy 2027-03-01
   */
  ROUTINE: "hub_routine_v1",
  ROUTINE_MAIN_TAB: "hub_routine_main_tab_v1",
  NUTRITION_MAIN_TAB: "hub_nutrition_main_tab_v1",
  /** Остання одиниця запису для власного продукту: `{ [foodId]: "g" | portionId }`. */
  NUTRITION_LAST_PORTION_UNIT: "nutrition_last_portion_unit_v1",
  ONBOARDING_DONE: "hub_onboarding_done_v1",
  FTUX_MODULES_HINT_DISMISSED: "sergeant.hub.ftuxModulesHint.dismissed.v1",
  /**
   * Рядок про ручний Premium на хабі закрито (спека
   * `manual-premium-request.md`): `"<currentPeriodEnd>|granted"` або
   * `"<currentPeriodEnd>|warning"`. Ключ зі строком кінця, тож показ один на
   * видачу і окремо на попередження; без синку.
   */
  MANUAL_PREMIUM_NOTICE_DISMISSED: "hub_manual_premium_notice_dismissed_v1",
  DASHBOARD_ORDER: "hub_dashboard_order_v1",
  HUB_PREFS: "hub_prefs_v1",
  /**
   * Мітка «локальні `HUB_PREFS` мають зміну, якої сервер ще не підтвердив».
   *
   * Потрібна тому, що черга відправки (`hubPrefsSync.ts`) живе в памʼяті
   * модуля й не переживає перезавантаження. Без мітки сценарій такий:
   * людина перемикає тумблер → PATCH падає (метро, літак) → вкладку
   * закрито → на наступному буті гідратація бачить не-`null` СТАРИЙ
   * серверний мішок і перезаписує ним свіжіше локальне значення. Тобто
   * зміна не просто не доїхала — вона зникла (знахідка рев'ю на #1195).
   *
   * Окремий ключ, а не поле всередині мішка: мішок цілком їде на сервер,
   * і службова мітка синхронізації там була б і зайвою, і брехливою.
   */
  HUB_PREFS_UNSYNCED: "hub_prefs_unsynced_v1",
  USER_PROFILE: "hub_user_profile_v1",
  /**
   * Hub-level biometric parameters for nutrition / fitness calculations
   * (height, birth-date, sex, activity-level, current-weight). Lives in
   * Profile so a user without the Fizruk module still has the inputs
   * needed for BMR / TDEE — see PR plan in `biometrics-storage-plan.md`.
   * Synced via `SYNC_MODULES.profile` (LWW), same path as memory bank.
   */
  HUB_BIOMETRICS: "hub_biometrics_v1",
  DASHBOARD_DENSITY: "hub_dashboard_density_v1",

  // Hub quick-stats previews rendered on the dashboard
  FINYK_QUICK_STATS: "finyk_quick_stats",
  /**
   * Snooze/mute плашки «залий документи» (спека
   * `docs/work/specs/finyk-import-reminders.md`).
   *
   * Свідомо localStorage, а не `finyk_prefs.prefs_json`: це стан
   * відхилення підказки, а не дані користувача. Ціна помилки при втраті
   * (нове пристрій → плашка зʼявиться ще раз) на порядок менша за ціну
   * протягування ще однієї сутності крізь dual-write/LWW-шар синку.
   */
  FINYK_IMPORT_REMINDER: "finyk_import_reminder_v1",
  FIZRUK_QUICK_STATS: "fizruk_quick_stats",
  ROUTINE_QUICK_STATS: "routine_quick_stats",
  /**
   * Моменти петлі винагороди (ADR-0096), показані сьогодні:
   * `{ dayKey, byTarget }`. Живуть до кінця доби пристрою (ADR-0078) і
   * лише в цьому браузері: інший пристрій того ж дня покаже момент удруге,
   * і це прийнято свідомо (спека `reward-loop-and-reminders.md`, § Ризики).
   * Один ключ із днем усередині, а не ключ на кожен день: так учорашні
   * записи не накопичуються.
   */
  MOMENTS_TODAY: "hub_moments_today_v1",
  /**
   * Рутина, автовідмітка (Р-1 (в), рішення founder-а 2026-11-18): звички,
   * відмітку яких людина СЬОГОДНІ зняла, тож подія іншого модуля до кінця
   * доби пристрою її не повертає (П-13 (А)). `{ dayKey, habitIds }`; лише
   * на цьому пристрої, без синку (відповідь founder-а). Учорашній запис
   * читається як порожній.
   */
  ROUTINE_AUTO_MARK_SUPPRESSED: "routine_auto_mark_suppressed_v1",
  /**
   * Звʼязки між сферами, які вже бували помітними: `{ pairKey: { a, b,
   * phrase, seenOn } }`. Потрібні F-5 (спека `reward-loop-and-reminders.md`):
   * коли модуль замовк, звʼязок має сказати це прямо, а не тихо зникнути,
   * а без памʼяті про нього зниклий звʼязок не відрізнити від ніколи не
   * баченого. v2 (2027-01-02): пари v1 помітило старе правило, і «послабшав»
   * про них означало б зміну методики, а не записів.
   */
  LINKS_REMEMBERED: "insights_links_remembered_v2",
  /**
   * Двотижнева перевірка звички: `{ habitId, habitName, metric, startedOn }`.
   * Лише старт; підсумок щоразу рахується із записів. Без синку.
   */
  HABIT_TRIAL: "insights_habit_trial_v1",
  NUTRITION_QUICK_STATS: "nutrition_quick_stats",

  // PWA / install prompts
  PWA_SESSION_COUNT: "pwa_session_count",
  /**
   * @deprecated Founder-ux-review round 2 (O2) — the plain "×" close now
   * writes `PWA_INSTALL_SNOOZE` (30-day TTL, max 3 shows) instead of this
   * permanent flag. Kept as a **read-only** legacy check so users who
   * already dismissed forever under the old scheme stay dismissed — see
   * `usePwaInstall.ts`. Do not write to it from new code.
   */
  PWA_INSTALL_DISMISSED: "pwa_install_dismissed",
  /** Snooze record (`{ until, count }`) for the Chromium install banner's "×" close. */
  PWA_INSTALL_SNOOZE: "pwa_install_snooze_v1",
  PWA_PENDING_ACTION: "pwa_pending_action",
  /**
   * Permanent opt-out — the explicit "Уже встановлено або не нагадувати"
   * link in `IOSInstallBanner`. Stays a forever-flag by design (founder
   * decision, O2); the icon-only "×" close instead writes
   * `IOS_BANNER_SNOOZE`.
   */
  IOS_BANNER_DISMISSED: "ios_install_banner_dismissed",
  /** Snooze record (`{ until, count }`) for the iOS install banner's "×" close. */
  IOS_BANNER_SNOOZE: "ios_install_banner_snooze_v1",
  /**
   * sessionStorage-маркер «цю вкладку вже зараховано в `PWA_SESSION_COUNT`»
   * (`core/app/installSessions.ts`). Перезавантаження тієї самої вкладки
   * сесію не додає; нова вкладка чи новий запуск додає.
   */
  PWA_SESSION_COUNTED: "pwa_session_counted",
  /**
   * О-1 (а), спека `ios-install-hint-after-two-sessions.md`: рядок «Встанови
   * Sergeant на початковий екран» у дзвонику хаба закрито кнопкою «Зрозуміло».
   * Назавжди, як і явна відмова старого банера (`IOS_BANNER_DISMISSED`).
   */
  IOS_INSTALL_HINT_DISMISSED: "ios_install_hint_dismissed_v1",
  /**
   * sessionStorage: у цьому візиті підказку встановлення вже показано під
   * тумблером нагадувань (О-1 (б), `IosInstallPushHint`), тож дзвоник її
   * вдруге не показує.
   */
  IOS_INSTALL_HINT_INLINE_SHOWN: "ios_install_hint_inline_shown",
  /** sessionStorage: подію показу рядка в дзвонику вже надіслано в цьому візиті. */
  IOS_INSTALL_HINT_PROMPTED: "ios_install_hint_prompted",

  // Cloud sync metadata — 5 web keys dropped in Stage 13 PR #077.
  // Historically: SYNC_VERSIONS ("hub_sync_versions"),
  // SYNC_DIRTY_MODULES ("hub_sync_dirty_modules"),
  // SYNC_MODULE_MODIFIED ("hub_sync_module_modified"),
  // SYNC_OFFLINE_QUEUE ("hub_sync_offline_queue"),
  // SYNC_MIGRATION_DONE ("hub_sync_migrated_users").
  // All were dead since PR #052b (cloudSync v1 engine drop). See
  // https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md § Stage 13 PR #077.
  /**
   * Per-install stable device ID forwarded as `X-Origin-Device-Id` on
   * every sync v2 push / pull / stream request. Server uses it for
   * own-write echo suppression (`origin_device_id IS DISTINCT FROM`)
   * and for the future LWW tiebreaker. ULID-shape (≤64 chars).
   *
   * Versioned (`_v1`) so a future change in identity semantics (e.g.
   * "tie device-id to better-auth session") can ship a new slot
   * without colliding with the previous one. Reads/writes go through
   * the platform's `KVStore` adapter (`webKVStore` / `mobileKVStore`).
   */
  SYNC_ORIGIN_DEVICE_ID: "sync_origin_device_id_v1",

  // ─── Finyk ────────────────────────────────────────────────────────────
  // Mono API cache keys — NOT dual-write-covered, kept as-is.
  FINYK_TX_CACHE: "finyk_tx_cache",
  FINYK_TX_CACHE_LAST_GOOD: "finyk_tx_cache_last_good",
  FINYK_INFO_CACHE: "finyk_info_cache",
  FINYK_TOKEN: "finyk_token",
  /**
   * Мс першого підключення Monobank з ЦЬОГО пристрою (`bankHistory.ts`).
   * Сервер мітки підключення клієнту не віддає, тож пишемо на успішному
   * `connect`; для підключень, зроблених до цієї зміни, ключа немає.
   * Префікс `finyk_` — дренується `purgeLocalData` на виході.
   */
  FINYK_MONO_FIRST_CONNECTED_AT: "finyk_mono_first_connected_at_v1",
  // FINYK_STORAGE (`finyk_storage_v2`) entry was dropped in PR #072
  // (storage-roadmap Stage 13). The monolithic blob from the pre-Stage-4
  // era (PR #035–#039 split it into per-key slots + per-table SQLite
  // mirror) had no writers since 2026 and only a pair of lying
  // `monthlyBudget` readers in `useWeeklyDigest` / `weeklyDigestAggregates`.
  /**
   * @deprecated Stage 13 PR #074 — UI читає через `useFinykStorageSlots`
   * slot bundle (`storage.showBalance`), який overlay-ить
   * `finyk_prefs.show_balance` із SQLite кеша. LS лишається лише як
   * synchronous first-paint fallback (`useState` initializer у
   * `useFinykStorageSlots.ts`); dual-write pipeline writes до
   * `finyk_prefs.show_balance` — production callsite-ів `setItem` для
   * `finyk_show_balance_v1` більше нема.
   * @removeBy 2027-03-01
   */
  FINYK_SHOW_BALANCE: "finyk_show_balance_v1",
  /**
   * Дзеркало першого кадру для «Приховати суми» (web): пишеться ЛИШЕ одразу
   * після оновлення SQLite-кешу Фініка (`refreshFinykSqliteState`), читається
   * синхронно до прогріву кешу. `"0"` = суми приховано, `"1"` = показано.
   * Не джерело правди (SQLite перекриває). Префікс `finyk_` — чиститься на виході.
   */
  FINYK_SHOW_BALANCE_FIRST_PAINT: "finyk_show_balance_fp_v1",
  /**
   * «Приховати суми», змінене ДО першого pull (web): `{ userId, showBalance }`.
   * Діє одразу на всіх екранах і переживає перезавантаження, доки зміна не
   * ляже в `finyk_prefs`. Префікс `finyk_` — чиститься на виході.
   */
  FINYK_SHOW_BALANCE_PENDING: "finyk_show_balance_pending_v1",
  /**
   * @deprecated Stage 8 PR #057k-tombstone — use SQLite `finyk_hidden_accounts`.
   * @removeBy 2027-03-01
   */
  FINYK_HIDDEN: "finyk_hidden",
  /**
   * @deprecated Stage 8 PR #057k-tombstone — use SQLite `finyk_hidden_transactions`.
   * @removeBy 2027-03-01
   */
  FINYK_HIDDEN_TXS: "finyk_hidden_txs",
  /**
   * @deprecated Stage 13 PR #075 — use SQLite `finyk_prefs.excluded_stat_tx_ids_json`.
   * @removeBy 2027-03-01
   */
  FINYK_EXCLUDED_STAT_TXS: "finyk_excluded_stat_txs",
  /**
   * @deprecated Stage 8 PR #057k-tombstone — use SQLite `finyk_budgets`.
   * @removeBy 2027-03-01
   */
  FINYK_BUDGETS: "finyk_budgets",
  /**
   * @deprecated Stage 8 PR #057k-tombstone — use SQLite `finyk_subscriptions`.
   * @removeBy 2027-03-01
   */
  FINYK_SUBS: "finyk_subs",
  /**
   * @deprecated Stage 8 PR #057k-tombstone — use SQLite `finyk_assets`.
   * @removeBy 2027-03-01
   */
  FINYK_ASSETS: "finyk_assets",
  /**
   * @deprecated Stage 8 PR #057k-tombstone — use SQLite `finyk_debts`.
   * @removeBy 2027-03-01
   */
  FINYK_DEBTS: "finyk_debts",
  /**
   * @deprecated Stage 8 PR #057k-tombstone — use SQLite `finyk_receivables`.
   * @removeBy 2027-03-01
   */
  FINYK_RECV: "finyk_recv",
  /**
   * @deprecated Stage 8 PR #057k-tombstone — use SQLite `finyk_prefs.monthly_plan_json`.
   * @removeBy 2027-03-01
   */
  FINYK_MONTHLY_PLAN: "finyk_monthly_plan",
  /**
   * @deprecated Stage 8 PR #057k-tombstone — use SQLite `finyk_tx_categories`.
   * @removeBy 2027-03-01
   */
  FINYK_TX_CATS: "finyk_tx_cats",
  /**
   * @deprecated Stage 8 PR #057k-tombstone — use SQLite `finyk_tx_splits`.
   * @removeBy 2027-03-01
   */
  FINYK_TX_SPLITS: "finyk_tx_splits",
  /**
   * @deprecated Stage 8 PR #057k-tombstone — use SQLite `finyk_mono_debt_links`.
   * @removeBy 2027-03-01
   */
  FINYK_MONO_DEBT_LINKED: "finyk_mono_debt_linked",
  /**
   * @deprecated Stage 8 PR #057k-tombstone — use SQLite `finyk_networth_history`.
   * @removeBy 2027-03-01
   */
  FINYK_NETWORTH_HISTORY: "finyk_networth_history",
  /**
   * @deprecated Stage 8 PR #057k-tombstone — use SQLite `finyk_custom_categories`.
   * @removeBy 2027-03-01
   */
  FINYK_CUSTOM_CATS: "finyk_custom_cats_v1",
  /**
   * @deprecated Stage 8 PR #057k-tombstone — use SQLite `finyk_manual_expenses`.
   * @removeBy 2027-03-01
   */
  FINYK_MANUAL_EXPENSES: "finyk_manual_expenses_v1",
  FINYK_TX_FILTERS: "finyk_tx_filters_v1",
  // Per-day collapse state for the Transactions screen. Map of
  // `YYYY-MM-DD` day keys → boolean (true = expanded, false = collapsed).
  // Missing entries fall back to the default "only today is expanded"
  // rule; explicit entries always win so user toggles persist across
  // sessions. UI-only — intentionally excluded from cloud sync.
  FINYK_TX_DAY_COLLAPSE: "finyk_tx_day_collapse_v1",

  // ─── Fizruk ───────────────────────────────────────────────────────────
  /**
   * @deprecated Stage 8 PR #057f-tombstone — use SQLite `fizruk_workouts`.
   * @removeBy 2027-03-01
   */
  FIZRUK_WORKOUTS: "fizruk_workouts_v1",
  FIZRUK_EXERCISES: "fizruk_exercises_v1",
  /**
   * @deprecated Stage 8 PR #057f-tombstone — use SQLite `fizruk_custom_exercises`.
   * @removeBy 2027-03-01
   */
  FIZRUK_CUSTOM_EXERCISES: "fizruk_custom_exercises_v1",
  /**
   * @deprecated Stage 12 PR #057f-tombstone-mobile-stage12 — use SQLite `fizruk_workout_templates`.
   * @removeBy 2027-03-01
   */
  FIZRUK_TEMPLATES: "fizruk_workout_templates_v1",
  FIZRUK_PLAN: "fizruk-storage-monthly-plan",
  FIZRUK_MONTHLY_PLAN: "fizruk_monthly_plan_v1",
  /**
   * @deprecated Stage 12.5 PR #057f2-tombstone-mobile-stage12-5 — use SQLite `fizruk_plan_templates`.
   * @removeBy 2027-03-01
   */
  FIZRUK_PLAN_TEMPLATE: "fizruk_plan_template_v1",
  /**
   * @deprecated Stage 12.5 PR #057f2-tombstone-mobile-stage12-5 — use SQLite `fizruk_wellbeing`.
   * @removeBy 2027-03-01
   */
  FIZRUK_WELLBEING: "fizruk_wellbeing_v1",
  /**
   * @deprecated Stage 8 PR #057f-tombstone — use SQLite `fizruk_measurements`.
   * @removeBy 2027-03-01
   */
  FIZRUK_MEASUREMENTS: "fizruk_measurements_v1",
  FIZRUK_SELECTED_TEMPLATE: "fizruk_selected_template_id_v1",
  FIZRUK_ACTIVE_WORKOUT: "fizruk_active_workout_id_v1",
  /**
   * @deprecated Stage 12.5 PR #057f2-tombstone-mobile-stage12-5 — use SQLite `fizruk_programs`.
   * @removeBy 2027-03-01
   */
  FIZRUK_ACTIVE_PROGRAM: "fizruk_active_program_id_v1",
  /**
   * @deprecated Stage 12 PR #057f-tombstone-mobile-stage12 — use SQLite `fizruk_daily_log`.
   * @removeBy 2027-03-01
   */
  FIZRUK_DAILY_LOG: "fizruk_daily_log_v1",
  FIZRUK_REST_SETTINGS: "fizruk_rest_settings_v1",
  /** Гриф, диски в залі й памʼять розминкових підходів. Лише цей пристрій. */
  FIZRUK_BARBELL_SETTINGS: "fizruk_barbell_settings_v1",

  // ─── Nutrition ────────────────────────────────────────────────────────
  // Stage 8 PR #057n-tombstone: the keys below are tombstoned. The
  // SQLite-WASM (web) / expo-sqlite (mobile) `nutrition_*` tables are
  // the canonical source of truth. Mobile still runs a boot-time
  // residual-import helper (`apps/mobile/src/modules/nutrition/lib/
  // residualImport.ts`) that imports any leftover MMKV values into
  // SQLite and then deletes the entries. Web's counterpart
  // (`apps/web/src/modules/nutrition/lib/residualImport.ts`) was a
  // pre-beta, one-time LS→SQLite drain for existing testers — removed
  // 2026-08 once no such users existed to migrate (see git history for
  // the pre-removal implementation). Entries are kept here (not
  // deleted) so legacy cross-module reads / fixtures still resolve to
  // the same string literals. **Do NOT add new reads/writes against
  // these keys.**
  /**
   * @deprecated Stage 8 PR #057n-tombstone — use SQLite `nutrition_meals`.
   * @removeBy 2027-03-01
   */
  NUTRITION_LOG: "nutrition_log_v1",
  /**
   * @deprecated Stage 8 PR #057n-tombstone — use SQLite `nutrition_pantries` / `nutrition_pantry_items`.
   * @removeBy 2027-03-01
   */
  NUTRITION_PANTRIES: "nutrition_pantries_v1",
  /**
   * @deprecated Stage 8 PR #057n-tombstone — use SQLite `nutrition_prefs.active_pantry_id`.
   * @removeBy 2027-03-01
   */
  NUTRITION_ACTIVE_PANTRY: "nutrition_active_pantry_v1",
  /**
   * @deprecated Stage 8 PR #057n-tombstone — use SQLite `nutrition_prefs`.
   * @removeBy 2027-03-01
   */
  NUTRITION_PREFS: "nutrition_prefs_v1",
  /**
   * Локальна книга збережених рецептів (mobile MMKV; web — IndexedDB).
   * Mobile MMKV-write path tombstoned by Stage 13 PR #073; reads now
   * come from the SQLite warm cache. Web copy lives in the
   * `nutrition_recipes` IndexedDB store inside `sergeant-db` and uses
   * its own dual-write/residual-import path.
   * @deprecated Stage 13 PR #073 — use SQLite `nutrition_recipes`.
   * @removeBy 2027-03-01
   */
  NUTRITION_SAVED_RECIPES: "nutrition_recipe_book_v1",

  // ─── Weekly Digest ────────────────────────────────────────────────────
  WEEKLY_DIGEST_PREFIX: "hub_weekly_digest_",
  // Opt-in flag for the Monday auto-generate. Default is OFF so a fresh
  // Monday visit never triggers an unexpected AI call; the setting lives in
  // Hub → Settings → AI Звіт тижня.
  WEEKLY_DIGEST_MONDAY_AUTO: "hub_weekly_digest_monday_auto_v1",
  // weekKey останнього звіту, який користувач РОЗГОРНУВ. Автогенерація по
  // понеділках працює у фоні й донедавна не лишала жодного сліду в UI —
  // юзер дізнавався про новий звіт, тільки якщо сам відкривав блок. Тепер
  // картка носить бейдж, поки цей ключ не збігається з поточним тижнем.
  WEEKLY_DIGEST_LAST_SEEN: "hub_weekly_digest_last_seen_v1",
  // Маркер «автогенерація звіту за `weekKey` уже отримала INSUFFICIENT_DATA
  // сьогодні (`dayKey` пристрою)». Одне значення `{ weekKey, dayKey }`, що
  // перезаписується, тож не росте; чиститься разом з іншими `hub_`-ключами
  // при виході. Під регекс дати в історії дайджестів не підпадає.
  WEEKLY_DIGEST_AUTO_ATTEMPT: "hub_weekly_digest_auto_attempt_v1",

  // ─── Cross-module links ───────────────────────────────────────────────
  /**
   * Історія тижневих перевірок крос-модульних пар: `{ "a|b": [weekKey, …] }`,
   * найсвіжіші першими. Другий і третій ступені впевненості
   * (`crossModuleLinkTiers.ts`) вимагають дві перевірки поспіль, тож
   * потрібне саме сховище, а не похідна від поточного вікна.
   *
   * Локально й без синку навмисно (ADR-0097): на новому пристрої ступені
   * заробляють час заново, і це деградація ВНИЗ, до першого ступеня. Синк
   * підняв би довіру, якої на цьому пристрої ніхто не перевіряв.
   */
  // v2 (2026-12-26): перевірки v1 пройшли без трьох вибірок днів їжі, тож
  // ступінь, зароблений на них, не переноситься.
  CROSS_MODULE_LINK_HISTORY: "hub_cross_module_link_history_v3",
  /**
   * Картку «Що видно з історії банку» на хабі закрили (С-4 (б), спека
   * `hub-newcomer-card-and-insights.md`): `"1"`. Одноразова на профіль
   * браузера, за зразком `hub_cross_module_preview_seen_v1`; без синку.
   */
  HUB_BANK_FACTS_SEEN: "hub_bank_facts_seen_v1",

  // ─── Mobile: cloud sync metadata ──────────────────────────────────────
  // 6 mobile sync-metadata keys dropped in Stage 13 PR #077.
  // Historically: MOBILE_SYNC_VERSIONS ("mobile:sync_versions"),
  // MOBILE_SYNC_DIRTY_MODULES ("mobile:sync_dirty_modules"),
  // MOBILE_SYNC_MODULE_MODIFIED ("mobile:sync_module_modified"),
  // MOBILE_SYNC_OFFLINE_QUEUE ("mobile:sync_offline_queue"),
  // MOBILE_SYNC_DEAD_LETTER_QUEUE ("mobile:sync_dead_letter_queue"),
  // MOBILE_SYNC_MIGRATION_DONE ("mobile:sync_migrated_users").
  // All were dead since PR #052b (cloudSync v1 engine drop).
  // See https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md § Stage 13 PR #077.
  MOBILE_QUERY_CACHE: "mobile:query_cache_v1",

  // ─── Web: React Query persisted cache ────────────────────────────────
  // IndexedDB-backed persister key for `apps/web` (see
  // `apps/web/src/shared/lib/api/queryClientPersister.ts`). Mirrors mobile's
  // `MOBILE_QUERY_CACHE` so the warm-start contract is symmetrical
  // across platforms. The `web:` prefix guarantees we never collide with
  // any pre-existing `localStorage` keys — IDB has its own keyspace, but
  // having the prefix in source keeps grep / audits unambiguous.
  WEB_QUERY_CACHE: "web:query_cache_v1",
} as const;

export type StorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];
