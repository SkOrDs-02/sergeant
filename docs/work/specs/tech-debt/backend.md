# Backend Tech Debt Inventory

> **Last touched:** 2026-11-22 by @claude (рішення власника по решті питань беклогу); 2026-11-21 by @claude (закрито одноразовий повний re-pull за версією `sync_repull`, § Курсор pull); 2026-11-21 by @claude (рішення власника: одноразовий повний re-pull для втрачених оп-ів, § Курсор pull); 2026-11-21 by @claude (прибрано хибно «відкриті» пункти, вже закриті в коді: хвіст § F, «Дублювання логіки» в Summary → OK, § Per-file — coach-тести, `getReader` 500, `parse-pantry`, extra `SELECT` у видаленому `sync.ts`, `DB_SLOW_MS`, Sentry 0.1, SSE heartbeat; § Tests coverage map — auth `trustedOrigins`, bankProxy cache/breaker; коди PR B; 0024 PR-3 у Status log); 2026-11-20 by @claude (чек без видимого підсумку: ризик закрито, попередження, блок і правило промпту); 2026-11-19 by @claude (наступник flash-lite: чеки й виписки закрито переходом на `openai/gpt-6-luna`, фото їжі лишається до стенда на справжніх фото); 2026-11-19 by @claude (стенд зору, чеків і виписок на прод-транспорті; замір чекає балансу); 2026-11-19 by @claude (закрито заглушку «Готово.» у JSON-синтезі: перезапит і 502 з поверненою квотою); 2026-11-19 by @claude (закрито порожні відповіді синтезу `deepseek-v4-flash` у стрімі страховкою-перезапитом; новий пункт про заглушку «Готово.» у JSON-синтезі); 2026-11-19 by @claude (стенд `eval:tools`: суперечливі кейси узгоджено з ДАНИМИ, касета одним записом); 2026-11-19 by @claude (закрито глибину синтезу й наступника flash-lite для текстових шляхів; лишились зір, чеки, виписки); 2026-11-19 by @claude (закрито ціни `aiPricing.ts` за правилом оцінки зверху і сигнал «модель без постачальника»: метрика `openrouter_no_endpoints_total`, алерт `OpenRouterNoEndpoints`); 2026-11-19 by @claude (Relace fp4 закрито рішенням власника: квантизація від 8 біт для всіх запитів); 2026-11-19 by @claude (знахідки дослідження моделей OpenRouter: ціни `aiPricing.ts`, Relace fp4, глибина синтезу, наступник `gemini-2.5-flash-lite`); 2026-11-17 by @claude (звірка реєстру з HEAD: міграції 154 → 169, server raw >600 18 → 25, `@critical` 26 → 31; закрито «шардинг per-route error-rate»; виправлено хибний доказ про `anthropicUsageStore.ts`); 2026-10-21 (nutrition AI HTTP-контракти доповнено happy/invalid-body для решти пʼяти маршрутів; chat SSE перевірено повним двокроковим HTTP-циклом). **Next review:** 2026-12-16.
> **Status:** Active

> **Рішення власника 2026-11-22** (решта питань беклогу, сторінка рішень; кожне чекає виконання, пункти не закрито):
>
> - `ai/vision-model-gemini-2.5-flash-lite` — Фото їжі (OPENROUTER_VISION_MODEL, env/aiRoutingEnv.ts:305) досі працює на google/gemini-2.5-flash-lite: постачальник у неї один (Google AI Studio), і з ZDR вона несумісна. **Рішення:** Збираємо стенд зараз на твоїх фото і по замірах обираємо наступника.
> - `ai/eval-tools-set_daily_plan-vs-set_goal` — На «денну норму калорій як ціль» модель кличе set_daily_plan(kcal), хоча є set_goal, який робить те саме. **Рішення:** Уточнити описи обох інструментів, щоб розвести випадки.
> - `routine/routine_streaks-rename` — Фізичне перейменування routine_streaks → routine_completion_counter заблоковане потребою узгодити web і mobile, а mobile на паузі (ADR-0094). **Рішення:** Закриваємо як won't-do: лишається документація (міграція 084 + JSDoc).
> - `routine/routine_habits.paused-drop` — Колонку routine_habits.paused досі читає lib/reminders/sweep.ts (рядки 118, 148, 216), а також reducers і клієнтський SQLite. **Рішення:** Ні: колонка ще потрібна (пауза звички — жива фіча), закрити пункт як won't-do.
> - `db/idx_module_data_server_updated_at` — Індекс idx_module_data_server_updated_at не створено, бо немає фічі «нещодавні зміни по всіх модулях». **Рішення:** Закрити як won't-do, повернутись, якщо з'явиться фіча.
> - `security/webhook-did-rate-limit` — Публічні вебхуки (Mono, billing) захищені лише підписом, без rateLimitExpress. **Рішення:** Так, з щедрим лімітом на IP.
> - `ops/coolify-env-audit-trail` — Змін env-змінних у Coolify немає в жодному журналі аудиту. **Рішення:** Лише після першого інциденту з env або перед SOC2.

> **Оновлено 2026-11-21 (звірка хибно «відкритих» пунктів із HEAD `87d592ad`).** **Закрито:** пункти, які реєстр показував відкритими, хоч у коді вони вже закриті: хвіст § F, рядок Summary «Дублювання логіки» (→ OK, § G), сім пунктів § Per-file (coach-тести, `getReader` 500, `parse-pantry`, extra `SELECT` у видаленому `sync.ts`, `DB_SLOW_MS`, Sentry 0.1, SSE heartbeat), § Tests coverage map (auth `trustedOrigins`, bankProxy cache/breaker), коди PR B (`*_CIRCUIT_OPEN` / `*_FETCH_FAILED`) і 0024 PR-3 у Status log. Доказ (файл і рядок) стоїть біля кожного пункту.

> **Оновлено 2026-11-19 (дослідження моделей OpenRouter 2026-11-19 і живі проби).** Під час введення заборони збереження даних у шлюзі (`provider.data_collection=deny`, `apps/server/src/lib/llm/openrouterDataPolicy.ts`, рішення власника 2026-11-19) знайдено чотири речі, які ця зміна НЕ закриває, і пʼяту (сигнал) під час розбору. Записано, щоб не загубились; кожна потребує окремого рішення або заміру. **Стан на кінець 2026-11-19:** закрито ціни, Relace fp4, сигнал, глибина синтезу і наступник `gemini-2.5-flash-lite` для текстових шляхів; відкриті зір, чеки й виписки на `gemini-2.5-flash-lite`; порожні відповіді синтезу `deepseek-v4-flash` у стрімі закрито того ж дня страховкою-перезапитом (пункт про глибину синтезу нижче).
>
> - **Ціни в `apps/server/src/lib/aiPricing.ts` розійшлись із каталогом OpenRouter** (каталог `GET /api/v1/models` на 2026-11-19, $ за 1M токенів вхід/вихід): `google/gemini-3.7-flash` у коді 0.38/1.88 проти 0.75/3.75 у каталозі; `deepseek/deepseek-v4-flash` 0.04/0.08 проти 0.09/0.18; `z-ai/glm-5.2` 1.40/4.40 проти 0.62/2.42. Таблиця — запасний шлях: коли шлюз присилає `usage.cost`, `estimateAnthropicCostUsd` бере його. Там, де `usage.cost` не приходить, денна стеля `anthropicBudgetGuard` і леджер `ai_usage_daily` рахують за таблицею, і `gemini-3.7-flash` (перший хід чату) виходить удвічі дешевшим за факт. Перед правкою звірити кешові ціни і те, на яких шляхах `usage.cost` справді приходить. **Закрито 2026-11-19:** таблицю звірено з ендпойнтами шлюзу (`GET /api/v1/models/<id>/endpoints`) для всіх моделей шлюзу в ній і з каталогом для прямого Anthropic. Правило ціни моделі шлюзу (записане й у коментарі `aiPricing.ts`): **максимум кожного поля окремо** серед ендпойнтів, які може обрати наш запит, тобто з квантизацією зі списку `OPENROUTER_MIN_8BIT_QUANTIZATIONS`, без `flex`-тиру (ми не шлемо `service_tier`), а `priority`-тир лише для відкритих моделей (за документацією service tiers він бере участь у дефолтній маршрутизації лише в них). Фільтр `data_collection=deny` з публічного API не видно, тож пул ширший за справжній і максимум по ньому — оцінка зверху; ціни запису кешу ендпойнти відкритих моделей не дають, тоді `cacheWrite` = `input`. Стало ($ за 1M, вхід/вихід/запис кешу/читання кешу): `gemini-3.7-flash` 0.75/3.75/0.0417/0.075 (було 0.38/1.88 — ціна flex); `deepseek-v4-flash` 0.21/0.56/0.21/0.075 (максимум: Azure, Mancer; каталог 0.09/0.18); `glm-5.2` 2.31/8.0/2.31/0.462 (максимум: `alibaba/fast`, Cloudflare; каталог 0.62/2.42); `gemini-2.5-flash-lite` запис кешу 0.125 → 0.0833; `openai/gpt-5.1` (не в маршрутизації) запис кешу 1.5625 → 1.25, читання 0.125 → 0.13; `gemini-3.5-flash-lite`, `anthropic/claude-sonnet-4` і прямі Sonnet 4 / Haiku 4 / Opus 4 без змін. Тести `aiPricing.test.ts`: ціни шлюзу не нижчі за каталог того дня і кожен `*MODEL*`-слот зібраного `env` має ціну. Лишилось: ціни ендпойнтів змінюються протягом доби (Baidu для `deepseek-v4-flash` за кілька годин 0.14 → 0.027), тож звірку треба повторювати з кожною зміною моделі; на яких шляхах `usage.cost` не приходить, не мірялось.
> - **`z-ai/glm-5.2` і `deepseek/deepseek-v4-flash` потрапляють на Relace (`relace/fp4`, 4-бітна квантизація).** Дрібні проби і з `allow`, і з `deny` шлюз розкладав на цей ендпойнт; для `glm-5.2` його ціна 0.007 вхід / 7.98 вихід за 1M. Якість і ціна синтезу залежать від того, куди OpenRouter розкладе трафік, і заміри `eval:*` цього не фіксують. Обмеження через `provider.quantizations` або `provider.ignore` — рішення власника з повторним заміром. **Закрито 2026-11-19 рішенням власника:** кожен запит до OpenRouter несе `provider.quantizations` від 8 біт плюс `unknown` (`openrouterDataPolicy.ts`, відкат `OPENROUTER_QUANTIZATION_FLOOR=off`); замір і живі проби в [`2026-11-19-openrouter-new-models.md`](../../research/2026-11-19-openrouter-new-models.md) § 6.2 (синтез на Cloudflare і Baidu, російської 0). Лишилось: вхід 9–10k токенів, як у прод-синтезі, не мірявся.
> - **Синтез і standard-тир міркують на дефолті шлюзу.** Глибину задано лише першому ходу (`CHAT_FIRST_TURN_REASONING_EFFORT`); для моделей синтезу каталог дає `default_effort: high`, тобто синтез платить за глибокі міркування без заміру, чи вони потрібні. **Закрито 2026-11-19 замірами:** для Free/standard (`deepseek-v4-flash`) глибина лишається дефолтом шлюзу, бо `none` гірша (33/42 проти 39/42); для Premium (`glm-5.2`) рішення власника «вимкнути після доперевірки» доперевірку не пройшло: на вході близько 10k токенів (новий пайплайн `eval:models --pipeline=synthesis-prod`) `none` давала хибні числа розриву в 3 з 10 відповідей проти 0 з 10, тож лишився дефолт шлюзу з перемикачем `CHAT_SYNTHESIS_PREMIUM_REASONING_EFFORT` (дефолт `default`, `none` вмикається без релізу). Цифри: [`2026-11-19-openrouter-new-models.md`](../../research/2026-11-19-openrouter-new-models.md) § 6.4, «Реалізовано». Того ж дня `deepseek-v4-flash` прибрано з Baidu (`OPENROUTER_IGNORE_PROVIDERS`, дефолт `baidu`), але порожні відповіді синтезу на прод-формі стріму лишились (Fireworks 6 з 12: відповідь у блоці міркувань). **Закрито 2026-11-19 рішенням власника «страховка-перезапит»:** міркування лишаються першою спробою, а порожній стрім синтезу через шлюз сервер раз перепитує без міркувань у ту саму SSE-відповідь (`apps/server/src/modules/chat/chatStreamEmptyRetry.ts`, вимикач `CHAT_SYNTHESIS_EMPTY_RETRY=off`, лічильник `chat_synthesis_empty_retry_total{outcome}`, runbook [§ ChatSynthesisEmptyRetry](../../../operations/observability/runbook.md#chatsynthesisemptyretry)). Жива перевірка справжньої функції: 14 порожніх перших спроб з 30, відновлено 14, лишилось 0; на вході прод-розміру порожніх 0 з 40 (дослідження § 6.4, «Порожні відповіді синтезу в стрімі»). Поріг алерту ратифікувати після заміру частки в проді.
> - **JSON-синтез (`chat.ts`, без стріму) на порожній текст віддає заглушку «Готово.».** `res.json({ text: text || "Готово." })` після `callAnthropicWithContinuation`: квота не повертається, людина бачить «Готово.» замість відповіді. Порожніх без стріму не спостерігалось (0 з 40, 2026-11-19), а перезапит там на спільну функцію не лягає (окремий непотоковий шлях із власними ретраями), тож страховку стріму сюди не перенесено. Шлях живий для клієнтів, що не просять стрім синтезу. Якщо лічильник стріму покаже помітну частку, той самий перезапит без міркувань варто додати і сюди. **Закрито 2026-11-19 (доручення власника «дороблюй все»):** заглушку прибрано, JSON-синтез через шлюз робить ту саму страховку-перезапит без міркувань спільною функцією й лічильником (`apps/server/src/modules/chat/chatSynthesisJson.ts`), а фінальна порожнеча дає 502 `ANTHROPIC_ERROR` з поверненою квотою. Припущення «порожніх без стріму немає» не підтвердилось: на короткому вході 8 з 20 (дослідження § 6.4).
> - **Не було сигналу, що модель лишилась без постачальника.** Відмову шлюзу «No endpoints found…» під `data_collection=deny` чи межею квантизації бачив лише лог `openrouter_data_policy_no_endpoints`. **Закрито 2026-11-19:** лічильник `openrouter_no_endpoints_total{reason, transport}` (`apps/server/src/obs/metrics/domain.ts`, інкремент у `noteOpenRouterDataPolicyRejection`; серії заведено нулем, модель лише в лозі) і алерт `OpenRouterNoEndpoints` (`increase(...[10m]) > 0`, `for: 5m`, `severity: ticket`, як у сусіднього `AiQuotaStoreDown`) у [`alert_rules.yml`](../../../operations/observability/prometheus/alert_rules.yml), runbook [§ OpenRouterNoEndpoints](../../../operations/observability/runbook.md#openrouternoendpoints). Правило ще треба залити в Mimir вручну (`mimirtool rules sync`).
> - **Рішення власника 2026-11-19 по цьому блоку:** ціна в таблиці береться за найдорожчим дозволеним ендпойнтом (оцінка зверху); алерт `OpenRouterNoEndpoints` лишається `ticket`; `int8` у дозволені рівні квантизації не додаємо.
> - **`google/gemini-2.5-flash-lite` доживає.** На OpenRouter у неї лишились тільки ендпойнти Google AI Studio, а на ній шість пайплайнів (зір нутриції, чеки, імпорт виписок, нутриція, дайджест, Mono, категоризація; дефолти в `apps/server/src/env/aiRoutingEnv.ts`). Потрібен наступник із замірами; `zdr: true` із цією моделлю несумісний (404 «No endpoints found matching your data policy (Zero data retention)»), тож перехід на ZDR чекає заміни моделі. **Закрито для текстових шляхів 2026-11-19 рішенням власника:** дайджест, категоризація, Mono і текстова нутриція перейшли на `google/gemini-3.5-flash-lite` (живий прогін без жодної 429; `mono` і `digest` у малій вибірці трохи нижче за § 6.4 дослідження). **Лишилось:** зір нутриції (`OPENROUTER_VISION_MODEL`), чеки й імпорт виписок (`OPENROUTER_RECEIPT_MODEL`) на `gemini-2.5-flash-lite` з єдиним постачальником; на фото 3.5 гірша (12/18). **Оновлено 2026-11-19:** стенд для чеків і виписок є і ходить прод-транспортом `/messages` (`pnpm --filter @sergeant/server eval:vision`, пайплайни `receipt-scan` і `statement-import`, опис у § 6.5 дослідження `docs/work/research/2026-11-19-openrouter-new-models.md`). **Закрито для чеків і виписок 2026-11-19 рішенням власника** за заміром ×3 (§ 6.5): `OPENROUTER_RECEIPT_MODEL` за замовчуванням `openai/gpt-6-luna`, міркування вимкнено (`RECEIPT_VISION_REASONING_EFFORT=none`). Результат: виписки 24/24, чеки 21/24, вигадок 0; на 11–14 % дешевша за 2.5. **Відомий ризик:** на нахиленому розмитому фото чека Luna плутає назви позицій (підсумок і дата вірні, 0 з 3); хвіст латентності чека — p95 10,6 с при таймауті 20 с; на живій перевірці ×1 прод-функціями Luna раз дала підсумок обрізаного чека як суму видимих позицій (у замірі 3 з 3 чесно), а правку промпту про «підсумку не видно» власник відклав. **Уточнено 2026-11-19:** правку промпту не зроблено, бо в потоці чека немає чесного стану «підсумку не видно». Нормалізатор ставить 0 (`apps/server/src/modules/finyk/receipts/analyze.ts:212`), схема не має `null` (`packages/shared/src/schemas/receipts.ts:155`), екран перевірки не попереджає про нуль і не блокує збереження (`apps/web/src/modules/finyk/components/receiptScan/ReceiptScanSheet.tsx:307`), а сервер без пари з Monobank створює ручну витрату на 0 ₴ (`apps/server/src/modules/finyk/receipts/save.ts:453–457`). Варіанти передано власнику: попередження й блок збереження на нулі плюс правило промпту, або окреме поле «підсумку не видно» в схемі. **Закрито 2026-11-20 рішенням власника (попередження і блок):** екран перевірки підсвічує «Сума» з текстом «Підсумку на фото не видно, введи суму.» і не дає зберегти чек із фото з сумою 0, пачка такий рядок не зберігає, сервер відповідає 400 `RECEIPT_TOTAL_REQUIRED`, у промпті правило «не рахуй суму видимих позицій»; перезамір Luna ×3 — 20/24, вигадок 0 з 6 (спека `docs/work/specs/finyk-receipt-total-not-visible.md`, § 6.5 дослідження). **Лишилось:** фото їжі (`OPENROUTER_VISION_MODEL`) на `gemini-2.5-flash-lite`, доки немає стенда на справжніх фото (рішення власника того ж дня).

> - **Стенд `eval:tools`: кейси, що суперечили власним ДАНИМ, і склеєна касета.** **Закрито 2026-11-19:** девʼять кейсів (`toolSelectionCases/finyk.ts`, `routine.ts`, `crossModule.ts`) просили неіснуючу категорію, звичку, борг, місяць, що ще не настав, чи неповну суму, тож модель чесно перепитувала і отримувала промах; запит або хвіст ДАНИХ кейса (`dataExtra`) узгоджено, спільний `DATA_BLOCK` не змінювався. Касету `gemini-3.7-flash` записано одним прогоном без склейки: 83/87 (було 75/87), вигаданих id 0, багатоходові 6/6. **Лишилось (свідомо не чіпали):** «денна норма калорій як ціль» (модель кличе `set_daily_plan(kcal)`, що робить те саме, що `set_goal`: це перекриття двох інструментів, а не вада ДАНИХ, рішення за описами інструментів), «день програми тренувань», «видалення факту без уточнення» і «неоднозначний період» (промахи моделі).

> **Оновлено 2026-11-17 (звірка реєстру з HEAD `b0e61055c`).** Вибірковий прохід: переміряно числа й «підтверджено відкритими» з маркера 2026-09-17 нижче, а також § Gaps → PR E. Повного аудиту не було.
>
> | Твердження в реєстрі                                                             | Факт 2026-11-17                                                                                                                                                                                                                                                                                                                | Дія                                                                                                                               |
> | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
> | міграцій **154** up, найновіша `153_ai_photo_refine_grants.sql` (§ Міграції)     | **169** up-файлів, найбільший номер **167** (`167_orphan_tables_drop_phase2.sql`): номери `091` і `160` мають по два файли, обидві пари в `APPLIED_DUPLICATE_FILENAMES` (`scripts/lint-migrations.mjs`), лінт зелений                                                                                                          | § Міграції оновлено                                                                                                               |
> | Server raw >600 LOC — **18** файлів, найбільші `env.ts` 1026, `aiQuota.ts` 946   | **25** не-тестових файлів raw >600 (`wc -l`); найбільші `env/env.ts` **1096**, `modules/chat/chat.ts` **991**, `modules/chat/aiQuota.ts` **973**, `lib/llm/provider.ts` **953**. Ріст на 7 файлів за два місяці                                                                                                                | висновок «не борг» **стоїть**: `npx eslint "apps/server/src/**/*.ts"` (990 файлів) → **0 errors, 1 warning, жодного `max-lines`** |
> | Playwright happy-path — **26** `@critical`-специ                                 | **31** (`grep -rl "@critical" apps/web/tests`, без `auth.setup.ts`)                                                                                                                                                                                                                                                            | число оновлено                                                                                                                    |
> | § Pre-beta: «файла `apps/server/src/obs/anthropicUsageStore.ts` більше не існує» | **Доказ хибний, висновок правильний.** Файл живий, лише в іншому каталозі: `apps/server/src/lib/anthropicUsageStore.ts` (сім імпортерів). Розбіжності `'unknown'` проти `'legacy'` у ньому вже немає: рядок 170 пише `'legacy'` з коментарем «узгоджено з backfill-ом». Заразом докстрінг файлу (рядок 10) досі згадує Railway | доказ у § Pre-beta виправлено; Railway-хвіст — дрібниця, не чіпано                                                                |
> | § Gaps → PR E: «per-route error-rate не має шардингу на `route_pattern`»         | **Закрито по суті.** `http_errors_total` має мітку `path`, і це саме route pattern (`req.baseUrl + req.route.path`, фолбек `unknown`, `http/requestLog.ts:86-90`); дашборд `http-red.json` агрегує `sum by (path, status_class)`. Окремої мітки з назвою `route_pattern` немає і не треба                                      | пункт закрито в § Gaps і в заголовку § F                                                                                          |
>
> **Підтверджено відкритими:** `idx_module_data_server_updated_at` і далі не створений (`grep` по `migrations/` → 0). `routine_habits.paused` і далі читає `lib/reminders/sweep.ts` (тепер рядки 122, 151, 214), тож Phase 1 DROP не відбувся. `routine_streaks` rename — без руху (`routine_completion_counter` у міграціях → 0), `Blocked-reason: owner-decision` чинний. Legacy `/api/push/subscribe` у сервері → 0, закриття тримається. CSP `report-uri` шлють обидва `vercel.json`. Railway у `http/security.ts` → 0. `eslint.server-maxlines-allowlist.json` і далі немає. Широких `res.json({ error: e.message })` у `apps/server/src` поза тестами → 0 (P0 №3 тримається).
>
> **Не перевірено цим проходом:** § Tests coverage map (живий `test:coverage` не запускався, відсотки там від 2026-08-01), § Per-file findings, § Bank integrations і § AI quota deep-dive, § Push credentials, § `.env.example`-аудит, курсор pull (§ Database, закрито 2026-10-19 — довіряю запису), решта пунктів § Pre-beta, крім `anthropicUsageStore`.

> **Оновлено 2026-09-17 (звірка реєстру з HEAD).** Прохід по всіх відкритих пунктах цього файлу; нижче — лише те, що розійшлося з кодом.
>
> | Твердження в реєстрі                                                                                                                                   | Факт на HEAD (2026-09-17)                                                                                                                     | Дія                                                                     |
> | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
> | «міграцій **117** up, найновіша `117_fizruk_workout_sets_user_idx.sql`» (маркер 2026-08-07) і «**82**, `082_plata_card_token.sql`» (§ Міграції)        | **154** up-файли, найновіша `153_ai_photo_refine_grants.sql`                                                                                  | § Міграції переписано; обидва старі числа названо застарілими           |
> | «`eslint.server-maxlines-allowlist.json` = `[]`»                                                                                                       | **Файла немає взагалі** — allowlist прибрано, а `eslint.server.js:140` це фіксує: «reached zero and was removed»                              | формулювання оновлено нижче                                             |
> | «Server raw >600 LOC — 12 файлів, найбільші `aiQuota.ts` 921, `env/env.ts` 852»                                                                        | **18** файлів raw >600; найбільші `env/env.ts` **1026**, `modules/chat/aiQuota.ts` **946**, `modules/silpo/receipts.ts` **898**               | число оновлено; висновок «не борг» **стоїть** — див. рядок нижче        |
> | Hard Rule #18 на сервері                                                                                                                               | `npx eslint "apps/server/src/**/*.ts" "apps/web/src/**/*.{ts,tsx}"` → **0 errors, 8 warnings, жодного `max-lines`**                           | підтверджено лінтом, не `wc -l`                                         |
> | «Хвіст: докстрінг `security.ts` … + згадки Railway»                                                                                                    | докстрінг уже розрізняв API-CSP і фронтенд-політику, але **чотири згадки Railway** (рядки 14, 21, 49, 68) пережили переїзд на Hetzner+Coolify | **виправлено в коді цим проходом** → `apps/server/src/http/security.ts` |
> | «Playwright happy-path — **23** `@critical`-специ»                                                                                                     | **26** спек із тегом `@critical` (`grep -rl "@critical" apps/web/tests`, без `auth.setup.ts`)                                                 | число оновлено                                                          |
> | § Pre-beta: `107` DROP «НЕ виконано», `dataRights.analytics=true`, `nutrition_backups` «перенос коду — Stage 2», sentinel `anthropicUsageStore.ts:169` | усі чотири **закриті**; `anthropicUsageStore.ts` взагалі видалено                                                                             | позначено закритими з доказом у § Pre-beta                              |
> | `routine_streaks` rename                                                                                                                               | блок реальний, але **без токена** `🚫 Blocked-reason:` — `grep -rn "Blocked-reason" docs/work/specs/tech-debt/` не бачив пункт                | токен `owner-decision` додано                                           |
>
> **Підтверджено відкритими** (перевірено, не закривати «для чистоти»): `idx_module_data_server_updated_at` досі не створений (`grep` по `migrations/` → 0); legacy `/api/push/subscribe` видалено 2026-09-23 (див. § Legacy web-push HTTP); `routine_habits.paused` має живого читача `lib/reminders/sweep.ts:106,135,161`, тож two-phase Phase 1 не відбувся; CSP `report-uri` шле і `apps/web/vercel.json:41,45`, і `apps/landing/vercel.json:48` — цей рядок і далі чинний.

> **Оновлено 2026-08-07 (tech-debt reconcile).** Переміряно на HEAD: міграцій **117** up (`117_fizruk_workout_sets_user_idx.sql`), а не 82 — маркер від 2026-07-20 нижче застарів на 35 міграцій. `eslint.server-maxlines-allowlist.json` = `[]` (підтверджено; **звірка 2026-09-17: файла більше немає** — allowlist прибрано, `eslint.server.js:140` це фіксує). **Увесь блок § «P1 (наступний спринт)» виявився закритим і не переміряним:** `vitest --coverage` у CI живе job-ом `Test coverage (vitest)` (`ci.yml`, `test:coverage:ci` + `coverage-ratchet.mjs --floors`); Playwright happy-path — **23** `@critical`-специ (пункт просив «3–4»; переміряно 2026-09-17: **26**); CSP `report-uri` шле і `apps/web/vercel.json`, і `apps/landing/vercel.json` у сінк `/api/csp-report` (`routes/csp-report.ts`); explicit `Permissions-Policy` — там само, 19 директив, під pin-тестом `apps/web/src/test/permissionsPolicyHeader.test.ts`. **Хвіст:** докстрінг `apps/server/src/http/security.ts` досі стверджує, що `report-uri`/`report-to` endpoint не налаштований — це вже неправда для фронтенд-політики (для API-only CSP сервера — усе ще так). _Хвіст закрито (звірка 2026-09-17): докстрінг `security.ts` уже розрізняє API-CSP без `report-uri` (навмисно) і фронтенд-політику з `report-uri`/`report-to` на `/api/csp-report`._ Server raw >600 LOC (12 файлів, найбільші `modules/chat/aiQuota.ts` 921, `env/env.ts` 852) лишаються під **effective** порогом — не борг. **Переміряно 2026-09-17: 18 файлів**, найбільші `env/env.ts` 1026, `aiQuota.ts` 946, `modules/silpo/receipts.ts` 898 — висновок не змінився, `max-lines` рахує з `skipBlankLines`+`skipComments` і ESLint на `apps/server/src/**/*.ts` дає нуль порушень.
>
> **Оновлено 2026-08-01.** § «Tests coverage map» нижче звірено з живим прогоном — застарілі цифри з 2026-05-05 (60.51% lines, три «0-15%» surface-и) замінені актуальними (93.02% lines; nutrition tool handlers / `syncV2.ts` / `weekly-digest.ts` тепер 95-100%). Заразом знайдено й полагоджено міграцією `096_finyk_fizruk_pk_text.sql`: **8 finyk + 7 fizruk таблиць** мали PK `uuid`, а клієнт шле доменно-префіксовані id (`b_…`, `w_…`, `dl_…`, тощо) — той самий клас бага, що й `094`/`095` того ж дня для routine/nutrition. Живий доказ — `invalid input syntax for type uuid` у CI на `finyk_manual_expenses` і `fizruk_daily_log`; повний розбір, включно з тим, чому «а де ще» знайшло ще 13 таблиць, — у коментарі міграції `097`. **Побічний хвіст того самого класу бага:** `apps/server/src/migrations/__tests__/{035-nutrition-tables,039-finyk-tables,050-routine-full-state,052-fizruk-full-state}.test.ts` (Testcontainers, `information_schema.columns` snapshot) досі очікували буквальний `uuid`-тип для тих самих колонок — `094`/`095` зламали два з них ще 2026-08-01 і ніхто не помітив (Docker-залежні, soft-skip локально), `097` зламала решту два. Виправлено: очікування → `text`, а «down → re-up restores the same schema fingerprint» тести обгорнуто down/up відповідної PK-міграції (`094`/`095`/`097`) навколо власного down/up тестованого файлу — інакше re-up без PK-міграції повертав колонку назад до `uuid`.
>
> **Оновлено 2026-07-20.** Re-audit: міграції **82** (latest `082_plata_card_token.sql`); `eslint.server-maxlines-allowlist.json` = `[]`; `asyncHandler` **видалено** ([PR #134](https://github.com/SkOrDs-02/sergeant/pull/134)) — Express 5 native async rejection; `chat.ts` ~547 / `metrics.ts` ~557 / `syncV2.ts` ~520 LOC. Hosting ops-секції переведені з Railway на **Coolify/Hetzner** (ADR-0074). **Post-waves:** Privat/Mono upstream body scrub — **Closed** [#347](https://github.com/SkOrDs-02/sergeant/pull/347). Server files з raw >600 (env/aiQuota/rateLimit/…) лишаються під порогом **effective** LOC — не allowlist.
> **Оновлено 2026-06-01.** PR E/F закрито (див. Status log).

> **Оновлено 2026-07-09 (CodeQL rate-limit finding).** [PR #134](https://github.com/SkOrDs-02/sergeant/pull/134) (asyncHandler cleanup) отримав 40 CodeQL high-severity `missing rate limiting` алертів — CodeQL позначає їх «new in this PR», бо prettier переформатував (де-індентував) майже кожен route-registration блок після зняття `asyncHandler`-обгортки. Перевірено 2 конкретні приклади (`routes/billing.ts` § `/api/billing/stripe-webhook`, `routes/mono-webhook.ts`) — в обох умова (authorized/webhook-роут без `rateLimitExpress()` у middleware-ланцюжку) існувала **до** PR #134; сам PR не додав і не прибрав жодного rate-limiter-виклику. Це diff-атрибуційний false-positive CodeQL, не регрес.
>
> **Резолюція 2026-07-09 (rate-limit audit).** Аудит проведено — знахідка accepted-by-design. Увесь `/api/internal/*` за спільним bearer-guard-ом (`INTERNAL_API_KEY`, constant-time, fail-closed — `routes/internal/index.ts`): M2M, ніколи не публічне, лімітер дав би нуль безпеки й зламав n8n-батчі. Публічні webhooks — signature-verified (межа безпеки = підпис). User-роути — session-auth + `rateLimitExpress` де треба. Рішення git-tracked у [`audit-exceptions.md` § CodeQL alert exceptions](../../../governance/security/audit-exceptions.md#codeql-alert-exceptions-i1) за протоколом `codeql.md`. Опційний DiD-лімітер на публічні webhooks — окремий PR за sign-off власника (payment-path). Backlog-пункт закрито.
>
> **Оновлено 2026-07-09 (CodeRabbit pre-existing findings).** [PR #134](https://github.com/SkOrDs-02/sergeant/pull/134) отримав 9 actionable CodeRabbit-зауважень у `routes/internal/*` — та сама причина, що й CodeQL-алерти вище: prettier переформатував майже кожен route-block, diff-based тули заново «побачили» старий код. Кожне з 9 перевірено прямим порівнянням з `origin/main` — усі pre-existing, PR #134 нічого з них не вносив (окрім одного власного `eslint-disable`-рядка в `prompts.ts`, що відповідає наявній конвенції репо — англійською, як у `db.ts`/`n8n.ts`/`tools-strategy-docs.ts`). Реальні знахідки, варті окремого аудиту:
>
> - ✅ **`routes/internal/ai-memory-dlq.ts`** (Major) — виправлено: DLQ replay-цикл тепер використовує `enqueueMemoryIngestStrict` / `markDlqRowReplayedStrict` (Strict-варіанти rethrow-ять реальні failure-и), рядки 35, 38, 157, 166.
> - ✅ **`routes/internal/alerts.ts`** (Major) — виправлено: `notYetRepeated`, `notYetSentryWarned`, `notSnoozed` прокидуються у `listPendingAlerts()` (рядки 274–276); фільтри більше не ігноруються.
> - ✅ **`routes/internal/openclaw/routes-write.ts`** (Major) — виправлено: якщо `recordTopicMessage` кине після успішного `postToTopic`, архів-збій логується й ковтається — роут повертає успішний результат посту без 500 і без ретрай-дубля (рядки 175–204; коментар пояснює рішення in-place).
> - ✅ **`routes/internal/seo.ts`** (Major) — виправлено: `rank-snapshot` перевіряє `Number.isInteger(row.keywordId)` (рядки 137–139); цілочисельна валідація блокує дробовий `keywordId`.
> - ✅ **`routes/internal/users.ts`** (Major — domain invariant) — виправлено: cohort-запит використовує `'Europe/Kyiv'` в SQL (рядок 39 — `AT TIME ZONE 'Europe/Kyiv'`).
> - ✅ **`routes/internal/growth.ts`** / **`routes/internal/marketing.ts`** (Minor) — виправлено: `nonNegBigIntStr` (growth.ts рядок 62, marketing.ts рядок 24) clamp-ає до 0 від'ємні значення; `spendCents`/`cacCents` (growth.ts рядки 250–251) і `impressions`/`engagements` (marketing.ts рядки 269–270) передаються через неї.
>
> Усі 6 знахідок закриті. Жодних відкритих backlog-пунктів з CodeRabbit PR #134 не залишилось.
>
> **Оновлено 2026-07-09.** `express-5-migration-plan.md` виконано ([PR #131](https://github.com/SkOrDs-02/sergeant/pull/131)): `express` 4.22 → 5.2, `@types/express` 4 → 5. Реальний breaking-change surface — 4 wildcard-роути (path-to-regexp v8), портовані на root-inclusive `RegExp`/named-wildcard форми; `@types/express@5` дав нуль type-drift. Повний server unit-suite (3308 тестів) зелений. **Follow-up:** `asyncHandler` cleanup виконано в [PR #134](https://github.com/SkOrDs-02/sergeant/pull/134) — `apps/server/src/http/asyncHandler.ts` видалено; production call-sites = 0. Scope-рядок нижче (§ Scope) — Express 5.
>
> **Оновлено 2026-07-01 (tech-debt reconcile).** Metrics-label split + OFF/USDA normalizers shipped. **2026-07-10 / 2026-07-20:** server `max-lines` allowlist повністю очищено (`[]`); колишні 6 залишків (`openclaw` routes/tools, `stripe`, `metrics`, `applySync`, `chat`) декомпозовані / під 600 effective. План — [tech-debt-assessment-2026-07-01.md](./tech-debt-assessment-2026-07-01.md).

> **Оновлено 2026-06-01.** Не-actionable секції тепер несуть токен `🚫 Blocked-reason: <category>`: «Operational visibility — Coolify env-var changes» (`owner-decision`) та «Push credentials» (`external-infra`). Легенда + grep-підказка — у [`README.md § Статус-маркери`](./README.md#статус-маркери--що-можна-брати-зараз-а-що-ні).
>
> **Оновлено 2026-06-01 (annex reconcile).** Із 2026-05-15 code-debt annex закрито два пункти: **(a)** `TODO(token-reencrypt)` — є proactive sweep CLI `apps/server/scripts/token-reencrypt-rollover.ts` (`pnpm --filter @sergeant/server reencrypt:tokens`), key-rotation playbook більше не заблокований (H4 Closed); **(c)** `sessionProtection.ts` із 2 `as unknown as X` кастами **видалено** — session-логіка переїхала в `auth/sessionFingerprint.ts` + `http/requireSession.ts`, bypass-патернів у non-test server-src — 0. Пункт **(b)** (`sync_op_log` партиціювання, roadmap PR-050) лишається відкритим — **план зафіксовано в [ADR-0065](../../../governance/adr/0065-sync-op-log-retention-and-multi-instance-fanout.md)** (PG `LISTEN/NOTIFY` fan-out + retention-за-курсором; реалізація gated на multi-instance тригер). Суміжний client-side DLQ TTL вже закрито окремо (`purgeStaleTerminalOutbox` у `packages/db-schema/src/sqlite/syncOpOutboxPurgeStale.ts`).
>
> **Оновлено 2026-08-04 (pre-beta schema-debt audit).** Пункт **(b)** досліджено ще раз під тиском «а що як реалізувати зараз, поки `sync_op_log` порожня перед wipe-ом» — і **свідомо НЕ реалізовано**. Знахідка: партиціювання по будь-якій time-колонці (напр. `server_ts`) вимагає розширити `UNIQUE (user_id, idempotency_key)` до `UNIQUE (user_id, idempotency_key, server_ts)` (Postgres-вимога — partition key мусить входити в кожен unique/PK), а це назавжди вимикає backstop проти конкурентного дубль-інсерту одного ідемпотентного ключа. **Виправлення (CodeRabbit PR #627 review):** попереднє формулювання тут стверджувало, що "обидва конкурентні INSERT-и мають різний `server_ts`" — це невірно: `NOW()` повертає час старту транзакції, тож конкурентні INSERT-и можуть отримати як однаковий, так і різний `server_ts`, жодної гарантії унікальності немає. Реальна причина відмови backstop-у глибша й не залежить від цього: щойно `server_ts` входить у UNIQUE-кортеж, два рядки з ОДНАКОВИМ `(user_id, idempotency_key)` можуть співіснувати за РІЗНИХ timestamps — другий INSERT більше не падає з 23505 незалежно від того, збігся `server_ts` чи ні, і apply-шлях виконується двічі. Порожність таблиці знімає ризик "перестворення гарячої таблиці", але НЕ цей структурний ризик — він стосується кожного майбутнього рядка, не лише backfill-у. Деталі — доданий "Addendum (2026-08-04)" у [ADR-0065](../../../governance/adr/0065-sync-op-log-retention-and-multi-instance-fanout.md). Схема лишилась незмінною; тригер реалізації (§ Compliance в ADR-0065) не змінився.

> **Оновлено 2026-05-15.** Code-debt audit annex (Claude Opus 4.7 external session, monorepo-wide scan). **Closed in this PR (`refactor(server): consolidate sleep() helper into lib/timing`):** consolidated 6 duplicated `sleep(ms)` helpers (`db.ts`, `lib/anthropic.ts`, `lib/bankProxy.ts`, `lib/webpushSend.ts`, `modules/ai-memory/embeddings.ts`, `push/send.ts`) into the existing `lib/timing.ts:sleep` export; replaced 7 hardcoded AI-call timeout literals with named constants — new `modules/nutrition/timeouts.ts:NUTRITION_AI_TIMEOUTS_MS` (5 sites: day-plan/week-plan/recommend-recipes/shopping-list/food-search) and `modules/chat/chat.ts:CHAT_TOOL_TIMEOUT_MS` (2 sites). **New items added to backlog (low signal-to-noise, not blockers):** (a) `apps/server/src/auth/encryptingAdapter.ts:95` — `TODO(token-reencrypt)` lazy rollover relies on user-triggered OAuth (no background re-encryption path; blocks key-rotation playbook); (b) `apps/server/src/modules/sync/syncV2.ts:243` + `syncV2Stream.ts:42` — `TODO(roadmap-pr-050)` `sync_op_log` партиціювання + архівація (tied to roadmap PR-050); (c) `apps/server/src/auth/sessionProtection.ts` — 2 non-test `as unknown as X` casts (document, не блокує).

> Scope: **`apps/server/src/`** (Node.js 20 ESM, Express 5, PostgreSQL, Better Auth, Anthropic, Monobank/Privat, web-push, Pino, Prometheus, Sentry). У тексті нижче історично згадувався tree `server/*.js` — той самий продукт після переносу в monorepo; нові PR мають посилатися лише на `apps/server/src/**/*.ts`.
>
> Методологія: пофайловий аудит + зведення по категоріях. Перший PR — лише цей документ. Виправлення йдуть окремими тематичними PR (A–E, див. Roadmap).
>
> **Status update (refresh):** з моменту створення цього документу реалізовано P0-A–P0-E (див. [Status log](#status-log)). Поточний залишок P0 — нульовий; актуальні блокери в категорії «Банки» і «AI-квоти» закриті, web-push тепер з timeout/retry/breaker. Решта — P1/P2.
>
> Позначки:
>
> - **Блокер** — реальний ризик (race condition, leak, відсутність timeout на зовнішній HTTP).
> - **Високий** — помітний борг (валідація обходить центральну схему, дублювання логіки, широкий catch).
> - **Середній** — косметика / consistency (нейм, дрібні оптимізації).
> - **Низький** — nice-to-have.

## Зміст

1. [Summary — per-category](#summary--per-category)
2. [Per-file findings](#per-file-findings)
3. [Consolidated issue groups](#consolidated-issue-groups)
4. [Bank integrations deep-dive](#bank-integrations-deep-dive)
5. [AI quota deep-dive](#ai-quota-deep-dive)
6. [Database & migrations review](#database--migrations-review)
7. [Observability & logging review](#observability--logging-review)
8. [Secret-logging audit](#secret-logging-audit)
9. [Tests coverage map](#tests-coverage-map)
10. [Gradual TypeScript migration plan](#gradual-typescript-migration-plan)
11. [Roadmap — PR breakdown](#roadmap--pr-breakdown)

---

## Summary — per-category

| Категорія               | Статус                | Короткий висновок                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Валідація (zod)         | ~~Високий~~ → **OK**  | ✅ PR A. `RefinePhotoSchema` синхронізована з handler-ом (`prior_result`/`portion_grams`/`qna`). `mono`/`privat`/`sync` використовують централізовані `*QuerySchema`/`*BodySchema`. Ручна перевірка `req.body` не знайдена у `apps/server/src` (grep `req\.body\.` поза `validate*` → 0).                                                                                                                                                                                                                                                                                                                                                                   |
| Error handling          | ~~Високий~~ → **OK**  | ✅ PR A + Express 5. Широкі `catch { res.status(500).json({ error: e.message }) }` не знайдені. Handler-и — native async + `ExternalServiceError`/`ValidationError`/`RateLimitError` + central `errorHandler` (рідкісні прямі `res.status` у edge-case гілках — див. `modules/chat/chat.ts`). `asyncHandler` обгортку знято в PR #134.                                                                                                                                                                                                                                                                                                                      |
| Банки (mono/privat)     | ~~Блокер~~ → **OK**   | ✅ PR B. `apps/server/src/lib/bankProxy.ts` — timeout=15s (`BANK_FETCH_TIMEOUT_MS`), retry з jitter (5xx/timeout/network, respect `Retry-After`), circuit breaker 5-fails / 30s per-upstream, TTL-cache 60s для GET. `modules/mono/mono.ts` / `modules/mono/privat.ts` — тонкі адаптери.                                                                                                                                                                                                                                                                                                                                                                    |
| Web-push (sendPush)     | ~~Блокер~~ → **OK**   | ✅ [PR #335](https://github.com/Skords-01/Sergeant/pull/335). `apps/server/src/lib/webpushSend.ts` — timeout=10s (AbortController+Promise.race), retry [0, 500ms+jitter] на 5xx/timeout, per-origin circuit breaker 5-fails / 30s (FCM/Apple/Mozilla ізольовані). Outcome-класифікація: `ok`/`invalid_endpoint`/`rate_limited`/`timeout`/`circuit_open`/`error` → `external_http_requests_total{upstream="push"}`.                                                                                                                                                                                                                                          |
| AI-квоти                | ~~Високий~~ → **OK**  | ✅ PR C. `consumeQuota` — один атомарний `INSERT … ON CONFLICT DO UPDATE WHERE t.request_count + EXCLUDED.request_count <= $5 RETURNING request_count`. Pre-check `cost > limit` → 429 без TX. Per-cost параметр імплементовано (tool-use = 2, text-only = 1).                                                                                                                                                                                                                                                                                                                                                                                              |
| SQL / параметризація    | **OK**                | Усі `pool.query` параметризовані. Ризикових місць не знайдено.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| N+1                     | **OK**                | `syncPushAll` робить 1 statement на модуль у BEGIN/COMMIT — за дизайном. `sendPush` — `SELECT` + паралельний webpush.send — не N+1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Індекси / soft-delete   | **OK**                | ✅ PR D + soft-delete (005/006/024): CHECK-и, EXPLAIN-нотатки і partial-індекси закриті (див. § Міграції та індекси). Відкритий лише `idx_module_data_server_updated_at` (P2, немає фічі).                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Логи                    | **Переважно OK**      | Структурний Pino + ALS (`requestId`/`userId`/`module`) підтягуються автоматично. `X-Request-Id` в response-header + у JSON-тілі помилки. Метрики RED/USE по маршрутах — покриті.                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Таймаути / retry (HTTP) | **OK**                | ✅ Anthropic: `timeoutMs` + 3 retry. Barcode/food-search: `AbortSignal.timeout`. Банки: `bankProxy.ts` timeout+retry+breaker+cache. Web-push: [PR #335](https://github.com/Skords-01/Sergeant/pull/335) timeout+retry+per-origin breaker.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Дублювання логіки       | ~~Середній~~ → **OK** | Звірено 2026-11-21: усі три дублі закрито, див. § G. OFF/USDA нормалізатори — `lib/normalizers/`, pantry→string — `lib/pantryFormat.ts`, dual-metric `record*` — один `recordExternalHttp` у `lib/externalHttp.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Секрети в логах         | **OK**                | Sentry `sendDefaultPii=false` + `beforeSend` стрипає body/cookies. Логер не дампить headers. Email логується як SHA-256[:12]. Anthropic key не логується. `SENTRY_DSN` ✅ активовано на Coolify production (ADR-0074).                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Тести                   | **Середній**          | ✅ [PR #336](https://github.com/Skords-01/Sergeant/pull/336) + розширення: `apps/server/src/smoke.test.ts`, `modules/chat/chat.test.ts`, `modules/push/push.test.ts`, `lib/webpushSend.test.ts`, `push/send.test.ts`, `modules/nutrition/food-search.test.ts`, `modules/nutrition/barcode.test.ts`, `modules/sync/sync.test.ts` тощо. `coach.route.test.ts` покриває HTTP-контракт; `nutrition.route.test.ts` покриває happy/invalid-body усіх сімох nutrition AI маршрутів; `chat.route.test.ts` перевіряє HTTP-цикл model `tool_use` → replay → SSE `[DONE]`. Глибше системне E2E з реальним виконанням клієнтського інструмента лишається окремим шаром. |

---

## Per-file findings

Префікс у репозиторії: **`apps/server/src/`** (TypeScript; суфікс `.js` в ESM-імпортах — вимога Node для резолву модулів). Нижче — актуальний зріз після P0-A–E, TS-переносу та додаткових тестів. Абзаци про «блокери» в `mono`/`privat` без `bankProxy`, «немає `validateBody`» у nutrition, «немає `chat.test`» — **архівні** (див. git-історію PR A–E та [#335](https://github.com/Skords-01/Sergeant/pull/335)).

### Entry, app shell, DB, auth

| Файл         | Статус / залишковий борг                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `index.ts`   | **OK** — graceful shutdown, pool sampler; **низький**: `catch { /* ignore */ }` навколо Sentry flush — прийнятно.                                                                                                                                                                                                                                                                                                                          |
| `app.ts`     | **OK** — body-size caps, middleware pipeline.                                                                                                                                                                                                                                                                                                                                                                                              |
| `config.ts`  | **OK** — frozen config.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `db.ts`      | **OK** — query wrapper + метрики; ~~**середній**: глобальний `DB_SLOW_MS` 200ms~~ **закрито (звірено 2026-11-21):** поріг повільного запиту — env `SLOW_QUERY_THRESHOLD_MS` (дефолт 100 мс, `env/pgEnv.ts:63`, `db.ts:204`) з вимикачем `LOG_SLOW_QUERIES`, тюниться без релізу; сам `DB_SLOW_MS` (`env/pgEnv.ts:61`) кодом більше не читається, лише в help-тексті `db_slow_queries_total`; **низький**: catch навколо histogram observe. |
| `auth.ts`    | **OK** — Better Auth; **середній**: lazy Sentry + catch у тестових моках.                                                                                                                                                                                                                                                                                                                                                                  |
| `aiQuota.ts` | **OK** — atomic upsert + per-cost (PR C) + **per-tool ліміти/ваги shipped** (`toolCost()`/`toolLimit()`, `AI_QUOTA_TOOL_LIMITS` JSON, dedicated `tool:<name>` buckets via `consumeToolQuota()`); ~~metrics-label split~~ **shipped** (`aiQuotaBlocksTotal{reason,cost}` — `obs/metrics.ts:310`, `ai_cost_consumed_total{subject_type,bucket_type}` — `obs/metrics.ts:339`); **середній**: catch на метриках — OK.                          |
| `sentry.ts`  | **OK**; ~~**середній**: `SENTRY_TRACES_SAMPLE_RATE` 0.1 у проді може бути дорогим~~ **закрито (звірено 2026-11-21):** дефолт 0.05 через профілі `SENTRY_SAMPLE_PROFILES` (`minimal` 0.01 / `prod` 0.05 / `aggressive` 0.2, `sentry.ts:139-143`), правила per-route у `pickTracesSampleRate`, явний `SENTRY_TRACES_SAMPLE_RATE` лишився kill-switch-ем.                                                                                     |

### `http/` (infra)

- **OK** — `validate.ts`, `errorHandler.ts`, `jsonSafe.ts`, barrel `index.ts`. (`asyncHandler.ts` видалено в PR #134.)
- **`schemas.ts` — OK (post-PR A):** `RefinePhotoSchema` та nutrition/sync/mono/privat схеми **використовуються** у відповідних handler-ах (`validateBody` / `validateQuery`); попередній аудит про розсинхрон — закритий.
- **`rateLimit.ts`: OK (звірено 2026-09-23).** Лічильники вже в Redis (`getRedis`, `INCRBY`/`EXPIRE` у Lua) з деградацією на Postgres, плюс `ipLimit` і друге, `sustained`-вікно. Запис «in-memory ×N при multi-instance» застарів. Лишається `TODO(M9)` ASN-keying, dep-blocked.

### `obs/` + `lib/`

- **errors.ts** — OK; частина handler-ів досі відповідає через `res.status` у специфічних гілках (SSE) — **низький** consistency gap vs `next(e)`.
- **logger.ts**, **metrics.ts**, **requestContext.ts** — OK.
- **anthropic.ts** — OK (timeout + retry); **низький** — `recordStreamEnd` для stream — відповідальність caller (`chat.ts` дотримується).
- **bankProxy.ts**, **webpushSend.ts**, **externalHttp.ts**, **nutritionResponse.ts** (+ unit-тести) — OK.

### `routes/*`

- **OK** — `setModule` → rate-limit → handler (Express 5 native async).

### `modules/chat/chat.ts` + `modules/chat/tools.ts`

- **OK / середній:** каталог **`TOOLS`** винесено в **`chat/tools.ts`** (файл великий за LOC — **середній** борг підтримуваності, не безпеки).
- **OK** — основні шляхи помилок Anthropic мапляться на HTTP status; refund квоти при upstream-failure.
- **OK** — prompt-caching на SYSTEM_PREFIX (`cache_control: ephemeral`) активований у [#864](https://github.com/Skords-01/Sergeant/pull/864) (audit PR-12.A); per-request метрика `anthropic_prompt_cache_hit_total{version,outcome=hit|miss}` включно зі streaming-шляхом.
- **OK** — per-tool lifecycle-метрика `chat_tool_invocations_total{tool, outcome=proposed|executed|unknown_tool}` ([#924](https://github.com/Skords-01/Sergeant/pull/924), audit PR-12.C). Whitelist від `TOOLS`-реєстру (anti-cardinality), wired у обидва кроки handler-а. `proposed - executed` дає кількість запропонованих, але не виконаних tool-call-ів.
- **OK** — server-side truncation великих `tool_result`-payload-ів ([#922](https://github.com/Skords-01/Sergeant/pull/922), audit PR-12.E): threshold 2 000 chars, head 600 + tail 400 + marker; breadcrumb `chat.tool_result` несе лише довжину і sha256-префікс, без blob-у (priv-24, 2026-11-21). Метрика `chat_tool_result_truncated_total{reason}`. Закриває edge case з briefing/digest, що зривав continuation.
- ~~**Середній** — SSE heartbeat (`SSE_HEARTBEAT_MS`); на жорсткому proxy read-timeout можливі обриви — tune `ping` / `flushHeaders` за потреби.~~ **Закрито (звірено 2026-11-21):** heartbeat `: ping` кожні `SSE_HEARTBEAT_MS` (дефолт 15 с, `env/env.ts:266`) — нижче за 30–60 с idle-таймауту проксі; синтез — `modules/chat/chatStream.ts:358-361`, перший хід має власний у `chatFirstTurnStream.ts`. Тюнінг — env без релізу.
- ~~**Низький** — якщо `response.body` без `getReader()` до старту SSE — прямий `res.status(500).json` (рідкісний edge); решта stream-errors йдуть у SSE payload.~~ **Закрито (звірено 2026-11-21):** прямого 500 більше немає — `chatStream.ts:149-170` пише SSE-подію `err` і повертає `streamErrorReason: "empty_body"`, `chatFirstTurnStream.ts:177-178` повертає `reason: "empty_body"`.
- **OK** — **`chat.test.ts`** + **`chat.stream.test.ts`** ([#900](https://github.com/Skords-01/Sergeant/pull/900), audit PR-4.A) повністю покривають handler + 17 тестів на streaming-шлях `streamAnthropicToSse`/`streamOneIterationToSse` (line-buffer, chunk-boundaries, auto-continuation, cap, partial-text, abort).
- **Operations:** lifecycle нових tools формалізований у [`docs/governance/adr/0107-chat-tool-lifecycle-as-practiced.md`](../../../governance/adr/0107-chat-tool-lifecycle-as-practiced.md): спека, визначення готовності з `add-hubchat-tool.md`, стенд з касетами. Замінив ADR-0002 (фази Proposal / Safety / Rollout / KPIs не застосовувались).

### `modules/chat/coach.ts` + `coach.test.ts`

- ~~**Середній** — немає тестів на **`coachInsight`** / route-level AI.~~ **Закрито (звірено 2026-11-21):** `coach.test.ts:436` (`describe("coachInsight")`, happy і помилки) і `routes/coach.route.test.ts` (`POST /api/coach/insight` — 401 без сесії, 503 без провайдера, happy `{ insight }`, рядки 183, 245, 347). (Частина про `parseMemory` без warn застаріла: `getMemory` пише `coach_memory_parse_fallback`, звірено 2026-09-23.)
- **OK** — `validateBody` для memory POST.

### ~~`modules/sync/sync.ts` + `sync.test.ts`~~ — файлів більше немає

- **OK** — `validateBody(SyncPushSchema | SyncPullSchema | SyncPushAllSchema)`; ручний `VALID_MODULES` **знято**.
- ~~**OK** — LWW, `recordSync`; **середній** — extra `SELECT` у conflict-гілці (мікро-оптимізація).~~ **Закрито (звірено 2026-11-21):** `modules/sync/sync.ts` і `sync.test.ts` у дереві відсутні (`ls apps/server/src/modules/sync/`), sync живе в `syncV2*.ts` / `applySync*.ts`; згадки старого файлу лишились лише історичними коментарями (`modules/chat/coach.ts:123`, `modules/mono/webhook.ts:328`).

### `modules/mono/mono.ts` / `privat.ts`

- **OK** — **`bankProxyFetch`** + **`validateQuery(MonoQuerySchema | PrivatQuerySchema)`**; retry/cache/breaker (PR B). Попередні три «блокери» — **архівні**.

### `modules/push/push.ts`

- **OK** — delegація в **`webpushSend`** (timeout + retry + breaker, PR #335); є **`push.test.ts`**. Нативний пайплайн: **`push/send.ts`** + **`send.test.ts`**.

### `modules/nutrition/barcode.ts`

- **OK** — timeouts на OFF/USDA/UPCitemdb.
- **OK** — TTL in-memory кеш по штрихкоду з hit/miss sentinel.
- **OK (2026-04-28)** — **`barcode.test.ts`** покриває cascade
  (OFF → USDA → UPCitemdb), cache hit/miss, invalid input, upstream failure;
  додано regression, що transient 429/5xx upstream відповіді не кешуються як
  miss sentinel.

### `modules/nutrition/food-search.ts` + `food-search.test.ts`

- **Середній** — часткове покриття **`food-search.test.ts`**. (Вбудованої таблиці `UK_TO_EN` і дубля нормалізації з barcode вже немає: `food-search.ts` бере спільні `lib/normalizers`, звірено 2026-09-23.)

### `modules/digest/weekly-digest.ts`

- **OK** — **`validateBody(WeeklyDigestSchema, …)`** + `ExternalServiceError` / `ValidationError`.
- ~~**Середній** — довгий system prompt inline → винести в `prompts/` за бажанням.~~ **Закрито 2026-09-22.** Винесено у `apps/server/src/modules/digest/weeklyDigestPrompt.ts` (`buildWeeklyDigestPrompt`); `weekly-digest.ts` імпортує й ре-експортує функцію, зовнішні імпорти не зачеплені, логіка не змінена.

### `modules/nutrition/*`

- **OK** — ключові handler-и з **`validateBody`** (`analyze-photo`, `refine-photo`, `day-hint`, `day-plan`, `week-plan`, `shopping-list`, `recommend-recipes`, `parse-pantry`, `backup-upload`); **`backup-download`** — вузький файловий `try/catch` (ENOENT) + rethrow, без широкого `e.message` клієнту.
- **OK (2026-04-28)** — дубль pantry→prompt string між `day-plan`,
  `week-plan`, `shopping-list`, `recommend-recipes` консолідовано в
  **`lib/pantryFormat.ts`** + unit-тести.
- ~~**Низький** — переконатися, що в `parse-pantry.ts` немає shadowing імені `parsed` (перевірка ESLint).~~ **Закрито (звірено 2026-11-21):** ідентифікатора `parsed` у `modules/nutrition/parse-pantry.ts` (108 рядків) немає взагалі (`grep -n parsed` → 0), shadowing-у нема на чому статись.

---

## Consolidated issue groups

<details>
<summary>A–D + C2 — всі закриті (✅ DONE), розгорнути історичний рекорд</summary>

### A. Валідація (zod) — ~~потребує PR A~~ **✅ DONE**

Чекліст PR A виконано у **`apps/server/src`**: nutrition handler-и з `validateBody`, `RefinePhotoSchema` узгоджена з body, `sync` на `SyncPushSchema`/`SyncPullSchema`/`SyncPushAllSchema`, `mono`/`privat` з `MonoQuerySchema`/`PrivatQuerySchema`, `weekly-digest` з `WeeklyDigestSchema`, `backup-upload` з `BackupUploadSchema`. Деталі — § [Per-file findings](#per-file-findings).

### B. Центральний error handler — ~~потребує PR A~~ **✅ DONE**

Широкі `catch → res.status(500).json({ error: e.message })` зняті з доменних handler-ів на користь **`ExternalServiceError`** / **`ValidationError`** / **`RateLimitError`** + центральний **`errorHandler`** (див. `http/errorHandler.ts`). Express 5 проброшує async reject нативно (`asyncHandler` видалено в PR #134). Залишкові прямі `res.status` — лише в узгоджених гілках (наприклад, passthrough HTTP-коду від upstream у `mono.ts` / stream edge-case у `chat.ts`).

### C. Банки — ~~потребує PR B~~ **✅ DONE**

Див. deep-dive нижче.

### D. AI-квоти — ~~потребує PR C~~ **✅ DONE**

Див. deep-dive нижче.

### C2. Web-push — **✅ DONE** ([PR #335](https://github.com/Skords-01/Sergeant/pull/335))

Раніше `webpush.sendNotification` у `modules/push/push.ts` викликався без timeout/retry/breaker — повільний FCM/Apple/Mozilla міг тримати Node-worker і pg-conn.

Тепер через `apps/server/src/lib/webpushSend.ts`:

- **timeout = 10s** (`WEBPUSH_TIMEOUT_MS` env-override) через `AbortController` + `Promise.race` (web-push lib не приймає AbortSignal; controller поставлений в `abort()` по timeout-у, соккет закривається TCP-keepalive).
- **retry [0, 500ms+jitter]** на 5xx / network / timeout; **НЕ** ретраїмо 4xx (404/410 = invalid_endpoint, 429 = per-sub rate-limit).
- **Per-origin circuit breaker** (`new URL(endpoint).origin`): FCM (`https://fcm.googleapis.com`) і Apple (`https://web.push.apple.com`) — окремі стани, 5 fails / 30s open-window; half-open після timeout-у дозволяє 1 probe-запит.
- **Outcome classification**: `ok`/`invalid_endpoint`/`rate_limited`/`timeout`/`circuit_open`/`error`.
- **Метрики**: `external_http_requests_total{upstream="push", outcome="…"}` + історичний `push_sends_total{outcome}`.
- 13 unit-тестів (happy / класифікація / retry / timeout / breaker per-origin isolation).

</details>

### E. Міграції / індекси — ~~потребує PR D~~ **✅ DONE** (2026-05-03, міграція 032)

EXPLAIN-нотатки, CHECK-constraints і канонічний `idx_push_subs_user_active` закриті (див. DB-section нижче). Єдиний відкритий хвіст — `idx_module_data_server_updated_at` (P2): досі не створений і не потрібен, поки нема фічі «recent changes across all modules». Не закривати «для чистоти».

### F. Спостережуваність / логи — ~~потребує PR E~~ **✅ DONE** (PR E 2026-06-01; частково PR #335), ~~крім шардингу per-route error-rate на `route_pattern`: він лишається відкритим як окремий пункт~~ — шардинг є, закрито звіркою 2026-11-17 (див. «Gaps → PR E»)

`app_build_info`, мітка `endpoint` на AI-метриках, `GIT_SHA` у Sentry release і `.env.example` закриті (див. § Observability, «Gaps → PR E»). Відкритих хвостів немає: шардинг per-route error-rate закрито звіркою 2026-11-17 (`path` у `http_errors_total` уже route pattern, `http/requestLog.ts:86-90`).

### G. Дублювання логіки (cross-cutting)

- ~~`elapsedMs(start)`~~ → **DONE (PR [#3363](https://github.com/Skords-01/Sergeant/pull/3363)).** ✅ Винесено в спільний util `apps/server/src/lib/timing.ts:elapsedMs` (~13 call-sites мігровано на shared helper; решта `apps/server/src` модулів уже імпортують його замість локального дубля).
- ~~`pantry items → prompt string`~~ → **DONE 2026-04-28**:
  `apps/server/src/lib/pantryFormat.ts` + `pantryFormat.test.ts`.
- ~~OFF/USDA normalizers~~ → **DONE**: уніфіковано у `apps/server/src/lib/normalizers/{off,usda,upcitemdb,mono,uk-to-en}.ts` з `index.ts` re-export-ами; `modules/nutrition/barcode.ts:18` і `modules/nutrition/food-search.ts:14` імпортують спільний модуль (звірено 2026-07-01).
- ~~`FNV-1a safeKeyFromToken`~~ → **DONE 2026-04-28**:
  `apps/server/src/lib/backupKey.ts` + `backupKey.test.ts`.
- ~~dual-metric `record*` (`recordMono`, `recordPrivat`, `recordLookup`, `recordSend`)~~ → **DONE** (звірено 2026-11-21): один `recordExternalHttp(upstream, outcome, ms)` у `apps/server/src/lib/externalHttp.ts`, 13 не-тестових імпортерів. Лишився `recordLookup` у `modules/nutrition/barcode.ts:190`, але це тонка обгортка над `recordExternalHttp` плюс навмисна domain-метрика `barcode_lookups_total` для наявних дашбордів (коментар там же), а не копія логіки.

---

## Bank integrations deep-dive

| Вимога                     | Mono / Privat (після PR B)                                                                                                                                                                                                                                                          | Примітки                                            |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Fetch timeout              | ✅ `bankProxy.ts` — `BANK_FETCH_TIMEOUT_MS` (default 15s)                                                                                                                                                                                                                           |                                                     |
| Retry + jitter             | ✅ 5xx / timeout / network; respect `Retry-After`                                                                                                                                                                                                                                   |                                                     |
| Circuit breaker            | ✅ 5 fails / 30s open per upstream                                                                                                                                                                                                                                                  |                                                     |
| 60s cache (GET)            | ✅ TTL cache з ключем без збереження сирого токена                                                                                                                                                                                                                                  |                                                     |
| Validation (zod)           | ✅ `MonoQuerySchema` / `PrivatQuerySchema` + path whitelist у handler-ах                                                                                                                                                                                                            |                                                     |
| Помилки upstream → клієнту | ✅ **Closed** [#347](https://github.com/SkOrDs-02/Sergeant/pull/347): клієнту лише стабільний `{ error, code, requestId? }` (тоді `BANK_UPSTREAM_ERROR` / `BANK_UNAVAILABLE`, зараз `*_CIRCUIT_OPEN` / `*_FETCH_FAILED`, див. «Нотатки по PR B»); сирий body банку не прокидається. |                                                     |
| Наявні тести               | ✅ `modules/mono/bankProxy.test.ts`                                                                                                                                                                                                                                                 | Розширення: cache-hit / breaker-open — за бажанням. |

Реалізація (фактична): **`apps/server/src/lib/bankProxy.ts`** + тонкі **`modules/mono/mono.ts`** / **`modules/mono/privat.ts`** (делегують `bankProxyFetch`).

### Monobank webhook integration (Track A)

Webhook-based server-side integration added in PR2. Key components:

- **`modules/mono/crypto.ts`** — AES-256-GCM encryption/decryption for token-at-rest storage using `MONO_TOKEN_ENC_KEY` (32-byte hex). Never log raw tokens.
- **`modules/mono/connection.ts`** — connect (validate token → register webhook → persist encrypted token + accounts), disconnect (unregister webhook best-effort → delete connection), syncState (lightweight DB read). All gated by `MONO_WEBHOOK_ENABLED`.
- **`modules/mono/webhook.ts`** — public `POST /api/mono/webhook/:secret` endpoint. Path-secret auth with timing-safe comparison, idempotent UPSERT into `mono_transaction`, balance/event updates. Prometheus metrics: `mono_webhook_received_total{status}`, `mono_webhook_duration_ms{status}`.
- **DB schema**: `mono_connection`, `mono_account`, `mono_transaction` (migration `008_mono_integration.sql`).
- **Feature flag**: `MONO_WEBHOOK_ENABLED` (env, default `false`). When disabled, connect/disconnect/syncState return 404; webhook endpoint is always mounted but rejects unknown secrets.

---

## AI quota deep-dive

### Race condition fix

```diff
- async function consumeQuota(subject, day, limit) {
-   const client = await pool.connect();
-   try {
-     await client.query("BEGIN");
-     const sel = await client.query(
-       `SELECT request_count … FOR UPDATE`, [subject, day]
-     );
-     const cur = sel.rows[0]?.request_count ?? 0;
-     if (cur >= limit) { ROLLBACK; return {ok:false,…}; }
-     INSERT or UPDATE …
-     COMMIT;
-     return {ok:true, remaining: limit - next, limit};
-   } finally { client.release(); }
- }
+ async function consumeQuota(subject, day, limit, cost = 1) {
+   const r = await pool.query(`
+     INSERT INTO ai_usage_daily (subject_key, usage_day, request_count)
+     VALUES ($1, $2::date, $3)
+     ON CONFLICT (subject_key, usage_day) DO UPDATE
+       SET request_count = ai_usage_daily.request_count + $3
+       WHERE ai_usage_daily.request_count + $3 <= $4
+     RETURNING request_count`,
+     [subject, day, cost, limit]
+   );
+   if (r.rowCount === 0) return { ok: false, remaining: 0, limit };
+   return { ok: true, remaining: limit - r.rows[0].request_count, limit };
+ }
```

Властивості:

- Single statement → no explicit TX → no `FOR UPDATE` contention.
- `WHERE count + cost <= limit` — атомарна перевірка ліміту на рівні UPSERT.
- `cost` параметр дає готовий hook для per-tool differentiation.

### Per-tool limits

> ✅ **Shipped 2026-06-01.** Core per-tool limits implemented in `apps/server/src/modules/chat/aiQuota.ts` — `toolCost()` (`DEFAULT_TOOL_COST=3`), `toolLimit()` reads `AI_QUOTA_TOOL_LIMITS` JSON, `consumeToolQuota()` uses dedicated `tool:<name>` buckets (`TOOL_BUCKET_PREFIX`). Env shape differs from the original sketch below (`AI_QUOTA_TOOL_LIMITS` JSON map instead of a single `AI_DAILY_TOOL_LIMIT`). ~~Only open item: the metrics-label split below.~~ **Metrics-label split теж shipped** (звірено 2026-07-01 — див. пункт нижче): section повністю закрита.
>
> 📘 **Документація (2026-06-04, ✅ PR [#3363](https://github.com/Skords-01/Sergeant/pull/3363)).** Cost-формула, override через `AI_QUOTA_TOOL_COST` / `AI_QUOTA_TOOL_LIMITS` і precedence задокументовані в docstring-ах `toolCost()` / `toolLimit()` / `consumeToolQuota()` + runbook-секція "Runbook: per-tool cost-override механізм" у [`docs/governance/security/ai-quota-kill-switch.md`](../../../governance/security/ai-quota-kill-switch.md). Doc-entry `AI_QUOTA_TOOL_LIMITS` cost-override — resolved (лишається тільки metrics-label split, § нижче).

- ~~Додати `AI_DAILY_TOOL_LIMIT` (fallback = 0.5 × `AI_DAILY_USER_LIMIT`).~~ Shipped as `AI_QUOTA_TOOL_LIMITS` JSON map.
- ~~Ендпоінти з `toolUse: true` … `assertAiQuota(req, res, { cost: … })`.~~ Shipped via `consumeToolQuota()`.
- ~~Chat без tool_use / всі nutrition handler-и → `cost: 1`.~~ Shipped.
- ~~Метрики: розділити `aiQuotaBlocksTotal{reason}` на `{reason, cost}`, додати `ai_cost_consumed_total{subject_type}`.~~ **Shipped** (звірено 2026-07-01): `obs/metrics.ts:310` — `aiQuotaBlocksTotal` з `labelNames: ["reason", "cost"]`; `obs/metrics.ts:339` — `ai_cost_consumed_total` з `labelNames: ["subject_type", "bucket_type"]`; інкременти у `modules/chat/aiQuota.ts:354+`.

---

## Database & migrations review

### Курсор pull покладається на порядок BIGSERIAL, а той не збігається з порядком коміту — перевідкрито 2026-10-19 (аудит `data-12`), закрито advisory-локом на користувача

**Перевідкрито 2026-10-19.** Позначка «закрито 2026-09-23» нижче була хибною: вотермарк міграції 147 закриває лише один напрям гонки. Він стримує МОЛОДШУ транзакцію, що закомітилась першою. Зворотний напрям лишався відкритим: якщо транзакція зі СТАРШИМ xid комітиться першою, а молодша (з перемішаними, меншими `id` з `BIGSERIAL`) ще відкрита, `pg_snapshot_xmin` дорівнює xid молодшої, рядки старшої проходять фільтр `tx_id < xmin`, клієнтський курсор `max(op.id)` стрибає за `id` молодшої, і її оп-и не повертаються НІКОЛИ. Відтворено на живому Postgres (два паралельні push + читач) трьома незалежними лейнами аудиту: [`data-12`](../audits/2026-10-01-full-app-audit/data-integrity.md#data-12). Тест 147 покривав лише випадок «довгий імпорт + короткий push».

**Виправлено 2026-10-19, рішення власника: advisory-лок на користувача (варіант A).** Усі записувачі `sync_op_log` беруть `pg_advisory_xact_lock(hashtext('sync_op_log'), hashtext(userId))` через хелпер `lockUserSyncOpLog(client, userId)` (`apps/server/src/modules/sync/serverOpLog.ts`) **одразу після `BEGIN`, до будь-якого запису** (у модульну таблицю, `import_batches`, `sync_op_log`). Не в момент емісії: тоді транзакція вже тримає рядкові локи, яких чекає сусід, і виходить deadlock. Оп-и одного користувача пише одна транзакція за раз, тож `id` не чергуються, а нижчий `id` завжди комітиться раніше за вищий; pull скоупиться по користувачу, тож чужі користувачі не блокуються. SQL pull і контракт не змінено, міграції немає.

Виклик стоїть у: `syncV2Push` (`modules/sync/syncV2.ts`), `finyk/import/commit.ts`, `finyk/import/batches.ts` (undo), а також у двох інших серверних емітерів, що не були названі в аудиті, але пишуть у той самий журнал: `finyk/manualExpenses.ts` (`createManualExpense`) і `finyk/receipts/save.ts`. Порядок із `routine_streaks`-локом (`routine/applySync.ts`): user-лок завжди ПЕРШИЙ, `routine_streaks` — після нього. Лок транзакційний, знімається на COMMIT/ROLLBACK сам; повторний виклик у тій самій транзакції не блокується. **Додаєш нового записувача в `sync_op_log` (прямий `INSERT` чи `emitServerSyncOps`) — бери `lockUserSyncOpLog` одразу після `BEGIN`.**

Ціна: записи оп-логу одного користувача серіалізуються (push одного користувача чекає на імпорт виписки цього ж користувача). `idle_in_transaction_session_timeout` з `db.ts` обриває завислу транзакцію й знімає лок. Лок не лікує вже втрачені оп-и в проді: пристрої з перестрибнутим курсором лишаються з пропуском до скидання курсора (повний re-pull).

Докази: `syncV2.integration.test.ts` § «per-user advisory lock (data-12)»: транзакція A бере xid першою, B (молодша) вставляє оп і лишається відкритою, A чекає на лок (без фіксу комітиться першою), читач рухає курсор, після коміту B вимагає отримати обидва оп-и (без фіксу: `[2]` замість `[1, 2]`); другий тест перевіряє, що `syncV2Push` справді чекає на відкриту транзакцію того ж користувача. Юніт-тести фіксують порядок `BEGIN` → лок → решта запитів у кожному записувачі.

**Рішення власника 2026-11-21:** уже втрачені до фіксу оп-и (пристрої з перестрибнутим курсором) лікуємо одноразовим примусовим повним re-pull на всіх клієнтах (скидання курсора, зі знімком сервера); той самий крок закриває аудит `data-02`.

**Закрито 2026-11-21 (`sync-lost-ops-repull`):** позначка «копію відновлено» (`replica_bootstrap:<userId>`) чинна лише з версією проходу `sync_repull:<userId>` = `REPLICA_REPULL_VERSION` (`apps/web/src/core/syncEngine/replicaBootstrap.ts`), тож кожна копія один раз тягне журнал від нуля без фільтра власних оп-ів (на 410 через знімок), стартує лише з порожньою чергою `pending` і чергу не чіпає; у цьому проході живий рядок сервера перемагає локальний tombstone і при рівному `updated_at` (`healTombstoneTie` в `applyPullOp.ts`), інакше рядки `data-02` зі строгим LWW не лікувались би. Тест: `replicaRepull.test.ts`.

Нижче збережено історію першого рішення (міграція 147, вотермарк) без змін.

#### Історія: закрито 2026-09-23 (міграція 147, вотермарк транзакцій), закриття було неповним

**Заведено 2026-09-16** під час аудиту серверного шару. Це єдина знахідка того аудиту, яку свідомо **не** виправлено патчем: діагноз твердий, а лікування зачіпає контракт синку, тож рішення за власником.

**Закрито 2026-09-23, рішення власника: вотермарк по снапшоту.** Міграція `147_sync_op_log_tx_watermark.sql` додає `sync_op_log.tx_id xid8 DEFAULT pg_current_xact_id()` (nullable, дефолт окремим стейтментом, тож без переписування таблиці; старі рядки NULL і вважаються видимими). Обидва читачі курсором, `syncV2Pull` і replay `syncV2Stream`, несуть спільний предикат `SYNC_OP_LOG_COMMITTED_WATERMARK_SQL` з `syncV2-core.ts`: віддаються лише рядки з `tx_id < pg_snapshot_xmin(pg_current_snapshot())`. Поки довга транзакція відкрита, pull не віддає ні її оп-и, ні новіші за неї, тож курсор через неї не перескакує. `xid8` 64-бітний, отже проблема wraparound із варіанту «по `xmin` рядка» знята.

Ціна, свідомо прийнята: свіжі оп-и **затримуються**, поки в кластері відкрита старіша транзакція запису. Зазвичай це мілісекунди, на час великого імпорту виписки секунди. Завислу транзакцію обриває `idle_in_transaction_session_timeout` з `db.ts`. Оп-и запізнюються, але не губляться (**це твердження виявилось хибним для випадку «старший xid комітиться першим», див. data-12 вище**). Read-only транзакції (зокрема `pg_dump`) xid не мають і вотермарк не тримають.

Докази: інтеграційний тест `syncV2.integration.test.ts` § «вотермарк транзакцій» відтворює саме сценарій імпорт + push з телефона з клієнтом, що рухає курсор, і вимагає отримати обидва оп-и; юніт-тести обох хендлерів перевіряють, що предикат є в SQL. Живий канал `syncV2Stream` вотермарк НЕ покриває, і це свідомо: `notifySyncV2OpsApplied` кличеться після COMMIT push-а і шле кадри в порядку коміту з `op.id` як SSE event id, а серверні оп-и (імпорт виписки) у живий канал не потрапляють узагалі. Споживача в клієнтів поки немає (Фаза 3, `sync-client-wiring.md`). Коли він з'явиться, живий кадр мусить бути сигналом «зроби pull», а не просуванням курсора через `Last-Event-ID`, інакше повернеться цей самий баг.

**Що не так.** `syncV2Pull` (`apps/server/src/modules/sync/syncV2.ts`) віддає `WHERE user_id = $1 AND id > $2 … ORDER BY id ASC`, а клієнт пише курсором максимальний побачений `id` (`apps/web/src/core/syncEngine/syncEngineReader.ts`). `id` — `BIGSERIAL`: номер видається на `INSERT`, а видимість настає на `COMMIT`, і порядок цих двох подій між паралельними транзакціями не збігається. Тобто рядок із **меншим** `id`, що закомітився **пізніше** за вже віддану сторінку, під `id > since` не потрапить ніколи.

**Коли це стріляє.** Потрібна довга транзакція запису поруч із короткою. Такий кандидат у коді є: `modules/finyk/import/commit.ts` тримає один `BEGIN` на весь батч імпорту виписки і кличе `emitServerSyncOps` аж перед `COMMIT`. Якщо в це вікно телефон зробить свій push (коротка транзакція, більші `id`, комітиться першою) і наступний pull віддасть саме їх, клієнт просуне курсор за межу — і операції імпорту зникнуть для всіх інших пристроїв назавжди. Те саме на undo-імпорті: tombstone не доїжджає, на іншому пристрої лишається фантом.

**Чому не полагоджено одним рядком.** Три очевидні варіанти мають свою ціну, і вибір між ними — продуктовий:

- **Watermark по часу** (`AND server_ts <= now() - interval '…'`) — найпростіший, але додає всім затримку синку рівно на розмір вікна, і вікно доводиться брати «з запасом» під найдовшу транзакцію.
- **Watermark по снапшоту** (віддавати лише рядки, чий `xmin` старший за `pg_snapshot_xmin(pg_current_snapshot())`) — коректний і без затримки, але `xid` 32-бітний і порівняння вимагає акуратності з wraparound; це не той код, який можна написати «між іншим».
- **Емісія серверних оп-ів окремою короткою транзакцією після основного COMMIT** — знімає вікно, але вводить протилежний ризик: оп існує, а рядка ще немає.

**Чого НЕ бракує** (перевірено, щоб наступний не шукав там): сам курсор строго-більший по монотонному `id`, тож нескінченного циклу чи дублювання сторінок немає; `next_cursor` віддається лише на повній сторінці; ідемпотентність push закрита `UNIQUE (user_id, idempotency_key)` (міграція 027); порядок операцій у межах одного клієнта зберігається.

**Ознаки в проді, якщо вже трапилось:** запис є на пристрої-джерелі й на сервері, але відсутній на решті пристроїв, причому наступні правки того ж рядка теж не доїжджають. Це ЗБІГАЄТЬСЯ за симптомом із двома вже закритими дефектами клієнта (tombstone-guard і `rejected`-курсор), тож перед тим як лікувати цей пункт — переконайся, що йдеться саме про нього.

### ~~`user_profile.payload` не має серверного правила «чий запис новіший»~~ - закрито 2026-09-23 (memoryBank)

**Закрито 2026-09-23 (рішення власника, лише секція `memoryBank`).**
`upsertUserProfile` (`apps/server/src/modules/me/profile.ts`) тепер несе
вузький LWW-guard: коли ОБИДВІ мітки `memoryBank.updatedAt` (збережена і
вхідна) парсяться у валідну дату і вхідна старіша, сервер лишає збережену
секцію `memoryBank`, а решту payload-а (біометрію, усе інше) бере з
вхідного. У будь-якому іншому випадку (відсутня секція/мітка, непарсна
мітка, рівні мітки, вхідна новіша) поведінка та сама, що й раніше: вхідне
тіло повністю замінює збережене. **Біометрія й усі інші секції лишаються
сліпою заміною навмисно**: по-секційний timestamp узгоджений як межа
рішення, спільний для всього payload-а timestamp був би невірним, щойно
біометрія й банк памʼяті редагуються на різних пристроях у різний час.

Race-safety: транзакція з `SELECT ... FOR UPDATE` на pooled client (той
самий ідіом, що `listRoute.ts::deleteMemoryHandler`), а не один атомарний
`INSERT ... ON CONFLICT DO UPDATE SET payload = CASE ...`. Причина -
порівняння міток лишається в JS (`Date.parse`, ніколи не кидає), а не в
SQL-каст `::timestamptz`, який на спотвореному збереженому рядку впав би
помилкою просто на звичайному записі профілю.

Той самий PR полагодив і другу половину бага: `routes/me.ts` дзеркалив у
`ai_memories` (`mirrorProfileMemoryEntries`) ТІЛО ЗАПИТУ, а не те, що
`upsertUserProfile` фактично зберіг, тож застарілий пристрій, чий пуш
guard відхиляв на рівні `user_profile`, усе одно воскрешав би видалений
факт у `ai_memories`. Тепер дзеркалиться збережений (можливо, мерджений)
payload.

**Відома межа (задокументована, не полагоджена, прийнято 2026-09-23).**
`memoryBank.updatedAt` виставляє КЛІЄНТ на кожній локальній правці (єдиний
виняток - серверний бамп у `removeMemoryBankEntry`), тож пристрій із
суттєво відсталим годинником усе ще може програти свою СПРАВДІ новішу
правку банку. Сценарій вузький (два пристрої редагують банк у вікні
рішення guard-а, один із поламаним годинником), і невірний годинник -
проблема, що існувала й до цієї зміни; guard лиш зупиняє ширший, тихий
баг «будь-який запізнілий пуш перемагає».

`PUT /api/me/profile` і далі повертає збережений payload у відповіді, але
веб-клієнт (`pushCombinedProfile` у
`apps/web/src/core/profile/profileWriteThrough.ts`) результат PUT не
застосовує: застарілий пристрій просто мовчки пушить далі, доки не
дійде до наступного `GET`-reconcile (`reconcileMemoryBankWithServerProfile`
на боуті). Це прийнятно: пуш більше не воскрешає факт на СЕРВЕРІ, а
локальний неузгоджений стан на самому застарілому пристрої й так був
присутній до наступного reconcile.

API-форма не змінилась (та сама `UserProfileResponse`), тож змін у
`api-client`/контракті нема.

<details><summary>Історичний запис (заведено 2026-08-09)</summary>

**Заведено 2026-08-09** під час ревʼю PR [#762](https://github.com/SkOrDs-02/sergeant/pull/762) (L-8 фаза 2). Знахідку підняв CodeRabbit, свою ж пропозицію відкликав після розбору - запис збережено саме тому, що правильний діагноз там прозвучав, а простий фікс до нього не підходить.

**Що не так.** `upsertUserProfile` (`apps/server/src/modules/me/profile.ts`) робить сліпу заміну всього JSONB-payload-а. Клієнт шле **повний** знімок профілю після кожного локального редагування (`pushCombinedProfile` у `apps/web/src/core/profile/profileWriteThrough.ts`), тож пристрій, який давно не синхронізувався, може перезаписати свіже видалення факту з банку памʼяті - і `removeMemoryBankEntry`, і його бамп `memoryBank.updatedAt` цьому не завадять, бо сервер мітки часу **не порівнює**.

**Чому не лікується блокуванням.** `SELECT ... FOR UPDATE` на upsert-і серіалізує два записи, але пізніший усе одно робить сліпу заміну - застарілий знімок переможе просто в детермінованому порядку. Проблема не в гонці, а у **відсутності політики розвʼязання конфлікту**.

**Що потрібно насправді і чому це рішення власника.** Серверний LWW або merge: порівнювати вхідний `memoryBank.updatedAt` зі збереженим і відхиляти/зливати старіший. Три причини, чому це не дрібна правка:

- Докстрінг модуля прямо оголошує його **свідомо НЕ oplog-sync**: «no LWW-guard, no `sync_op_log` involvement». Додати LWW = змінити задекларований контракт.
- `payload` накриває не лише `memoryBank`, а й біометрію - один спільний timestamp не годиться, потрібен по-секційний.
- Потрібне правило для перекосів годинників між пристроями (мітку ставить клієнт).

**Ціна відкладання.** Сценарій вузький (видалення факту паралельно з пушем зі старого пристрою), але наслідок тихий: факт «воскресає» в UI і в RAG, а жоден лог цього не показує.

</details>

</details>

### Міграції (`apps/server/src/migrations/`)

На 2026-11-17 — **169** up-файлів міграцій (lex order, без `.down.sql`-компаньйонів), найбільший номер `167_orphan_tables_drop_phase2.sql`; файлів більше, ніж номерів, бо `091` і `160` мають по два файли (обидві пари дозволені `APPLIED_DUPLICATE_FILENAMES` у `scripts/lint-migrations.mjs`). Звірено `ls apps/server/src/migrations/*.sql | grep -v '\.down\.sql'`. Попередній маркер 2026-10-08 — **154**, найновіша `153_ai_photo_refine_grants.sql`. Попередній маркер «82 / `082_plata_card_token.sql`» від 2026-07-20 відставав на 62 міграції; проміжний маркер «117» від 2026-08-07 — на 27. **Канонічний список — сама директорія `apps/server/src/migrations/`**; повний перелік тут навмисно не дублюємо, бо інлайн-енумерація швидко дрейфує (на 2026-05-13 тут стояло «32», на 2026-05-29 — «73»). Більшість має `.down.sql` companion для local rollback (production runner у `apps/server/migrate.mjs` ніколи не виконує down-міграції).

### Індекси — по реальних query-патернах

| Таблиця              | Реальні запити                                                                                                | Індекс                                                                                                                                                                                                                                                                                                                                                                                                           | Статус |
| -------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `module_data`        | `WHERE user_id=$1 AND module=$2` (push/pull); `INSERT … ON CONFLICT (user_id, module)`                        | PK `(user_id, module)`                                                                                                                                                                                                                                                                                                                                                                                           | **OK** |
| `ai_usage_daily`     | `INSERT … ON CONFLICT (subject_key, usage_day, bucket, endpoint)`; `DELETE WHERE usage_day < NOW() - 30 days` | PK `(subject_key, usage_day, bucket, endpoint)` (**ЗАКРИТО 2026-08-04**, міграція `106_ai_usage_daily_endpoint_pk.sql`; раніше PK лишався 3-колонковим `(subject_key, usage_day, bucket)` з міграції 004, тоді як код уже писав `ON CONFLICT` на 4 колонки з міграції 104 — другий `endpoint` на ту саму трійку падав `23505`, бо `ON CONFLICT` не резолвиться проти НЕ-arbiter констрейнта) + idx `(usage_day)` | **OK** |
| `push_subscriptions` | `SELECT … WHERE user_id=$1`; `DELETE WHERE endpoint = ANY($1)`                                                | UNIQUE(endpoint) + index на user_id                                                                                                                                                                                                                                                                                                                                                                              | **OK** |
| `session`            | Better Auth — керує сама                                                                                      | n/a                                                                                                                                                                                                                                                                                                                                                                                                              | **OK** |

### EXPLAIN ANALYZE — закрито в PR D ✅

- ✅ `module_data` upsert (O(1) через PK) — план зашитий у [`016_constraints_and_query_plan_notes.sql`](../../../../apps/server/src/migrations/016_constraints_and_query_plan_notes.sql) (патерн A) + продубльовано як `COMMENT ON TABLE module_data` у [`032_query_plan_documentation.sql`](../../../../apps/server/src/migrations/032_query_plan_documentation.sql) щоб `psql \d+` показувало contract.
- ✅ `ai_usage_daily` purge (O(rows older than 30d)) — `COMMENT ON INDEX idx_ai_usage_daily_day` у `032_query_plan_documentation.sql` фіксує: `Bitmap Index Scan` на `idx_ai_usage_daily_day`; на <10k рядків Postgres сам обере seq-scan (обидва плани прийнятні).
- ✅ `push_subscriptions.user_id` — окремий `idx_push_subscriptions_user_id` НЕ потрібен; цю роль виконує partial-індекс `idx_push_subs_user_active` (`005_backend_hardening.sql`, замінив дроп-нутий `idx_push_subs_user` з 003). `032_query_plan_documentation.sql` додає `COMMENT ON INDEX idx_push_subs_user_active` що задокументовано як канонічний обʼєкт цього requirement-у.

### Consistency constraints — закрито в PR D ✅

- ✅ `ai_usage_daily.request_count > 0` — inline CHECK у [`002_ai_usage_daily.sql`](../../../../apps/server/src/migrations/002_ai_usage_daily.sql); `COMMENT ON COLUMN` додано у `032`.
- ✅ `module_data.version >= 1` — `module_data_version_positive` CHECK у [`016_constraints_and_query_plan_notes.sql`](../../../../apps/server/src/migrations/016_constraints_and_query_plan_notes.sql) (NOT VALID + VALIDATE дрилл).
- ✅ `push_subscriptions.endpoint ≤ 2048` — `push_subscriptions_endpoint_max_length` CHECK у `016`.
- ✅ `module_data.module IN (…)` — `module_data_module_check` у [`024_module_check_and_soft_delete.sql`](../../../../apps/server/src/migrations/024_module_check_and_soft_delete.sql) (defense-in-depth поверх `VALID_MODULES` set-у в sync.ts).
- ✅ FK `push_subscriptions.user_id → user.id ON DELETE CASCADE` — у [`003_baseline_schema.sql:65`](../../../../apps/server/src/migrations/003_baseline_schema.sql) (constraint `push_subscriptions_user_id_fkey`); `COMMENT ON CONSTRAINT` додано у `032`.

### Soft-delete — реалізовано (PR #012, міграції 005/006/024) ✅

- `push_subscriptions.deleted_at` (005), `push_devices.deleted_at` (006), `module_data.deleted_at` (005, на виріст), `mono_transaction.deleted_at` + `ai_usage_daily.deleted_at` + `sync_audit_log.deleted_at` (024).
- Гарячі read-path-и фільтрують `WHERE deleted_at IS NULL` через partial-індекси: `idx_push_subs_user_active`, `idx_push_devices_user_active`, `mono_transaction_active_idx`. Cascade-traversal на user-delete пробігає по тих самих індексах.
- Раніше тут стояв abstract "не додавати soft-delete глобально"; обʼєктний підхід (per-table partial-index + soft-delete column лише там, де потрібен audit / unsubscribe-flow) виявився правильним компромісом — overhead відсутній, бо partial-індекси ігнорують soft-deleted рядки.

### Довгі запити — закрито в PR D ✅

- ✅ Inline EXPLAIN ANALYZE-нотатки на гарячих міграціях (016 — 4 патерни синку/push, 024 — partial для `mono_transaction` listу, 032 — підсумкові COMMENT ON для `psql \d+`).
- `idx_module_data_server_updated_at` — досі **не створено**, нема feature-у "recent changes across all modules". Залишається у tech-debt-seed-секції (P2).

### Routine: PK-тип `routine_*` розходиться з клієнтським id (ЗАКРИТО 2026-08-01)

**Закрито 2026-08-01** міграцією
[`094_routine_pk_text.sql`](../../../../apps/server/src/migrations/094_routine_pk_text.sql):
`id` у `routine_habits` / `routine_tags` / `routine_categories` /
`routine_entries` переведено з `uuid` у `text`, drizzle-модель і снапшот-тест
підтягнуто слідом.

Гіпотеза 2026-07-24 підтвердилась повністю — і виявилась ширшою, ніж
описано нижче. Живий прогін (`docs/work/specs/audits/web-qa-pre-beta.md`) показав,
що падав не лише `routine_entries`, а **всі чотири таблиці**: `routineUid`
додає префікс `hab_`/`tag_`/`cat_` до кожного id. Тобто Рутина не мала на
сервері жодного рядка, а помилка осідала в клієнтському `sync_op_outbox` і
нікуди не спливала.

Доказ до/після — той самий `POST /api/v2/sync/push` із реальними клієнтськими
id: до міграції всі чотири `apply_failed` (контрольний op із голим UUID —
`applied`), після — всі чотири `applied`, і `pull` віддає id незмінними.

Обрано послаблення типу колонки, а не переписування id на клієнті: у
`routine_entries` id навмисно детермінований (ключ дедуплікації чекінів), тож
випадковий UUID зламав би саме цю властивість. Двофазність не знадобилась —
`uuid → text` лише розширює домен значень, FK на ці id немає.

**Чому баг прожив 12 днів.** Не через відсутність інструментації: сервер увесь
час писав `logger.warn({ msg: "sync_v2_apply_failed" })` з текстом помилки
Postgres і крутив `sync_op_log_apply_total{status="rejected"}`. Німим був
**клієнт** — `markRejected` ставив рядку `status='rejected'` у локальному
SQLite і мовчав, а SLO рахував запити, а не операції, тож батч із суцільними
реджектами повертав HTTP 200 і виглядав як успіх.

Закрито разом із міграцією:

- `markRejected` в `apps/web/src/core/syncEngine/singleton.ts` тепер шле
  термінальні реджекти (крім штатного `lww_conflict`) у logger і Sentry;
- у [SLO.md § 3.1](../../../operations/observability/SLO.md) описано правило
  `SyncApplyFailedSpike` поверх уже наявної метрики — design-only, як і решта
  алертів у цьому репо.

Nutrition-частина того ж класу закрита міграцією 095 (див. наступний запис).

<details>
<summary>Історія запису (до закриття)</summary>

**Знайдено 2026-07-24** під час фіксу tombstone-resurrection (audit routine
E-1). `routine_entries.id` у Postgres — `UUID`
([`026_routine_tables.sql:33`](../../../../apps/server/src/migrations/026_routine_tables.sql),
`packages/db-schema/src/pg/routine.ts:25`), у клієнтському SQLite — `TEXT`, а
клієнт формує id як `hab_<base36>_<rand>:YYYY-MM-DD`
(`packages/routine-domain/src/storage.ts` + `sqliteWriter/diff.ts`
`buildCompletionRowId`). Реальний push із браузера має падати на `22P02`
(`invalid input syntax for type uuid`) ще на `SELECT … WHERE id = $1` →
`apply_failed` → термінальний reject в outbox (та сама втрата чекіну, що й
E-1). Те саме для `routine_habits` / `routine_tags` / `routine_categories`.
Наявні тести маскують проблему, бо вживають валідні UUID-и.

**Чому не в цьому PR:** зміна типу PK по 4 таблицях + бекфіл + FK — Hard Rule
#4 (двофазність) і рішення власника поверхні. Знято ЛИШЕ tombstone-причину;
до цієї міграції твердження «чекін більше не губиться» непідтверджене.

**Наступний крок:** live-перевірка (dev-сервер + справжня БД + справжній
`habitId`) → окремий PR із двофазною міграцією типу.

**Оновлення 2026-07-25 (W1-ROUTINE-APPEND, стадія 1).** Нова таблиця
`routine_completion_events` (міграція
[`085`](../../../../apps/server/src/migrations/085_routine_completion_events.sql))
СВІДОМО оголошує `id TEXT`, а не `UUID` — щоб не повторити цю саму пастку.
Клієнт генерує `id` детерміновано (`buildCompletionEventId` у
`@sergeant/routine-domain`), сервер застосовує через
`INSERT ... ON CONFLICT (id) DO NOTHING`
([`applyCompletionEvents.ts`](../../../../apps/server/src/modules/sync/routine/applyCompletionEvents.ts)).
Для СТАРИХ таблиць (`routine_entries` / `routine_habits` / `routine_tags` /
`routine_categories`) борг лишається ВІДКРИТИМ і закриється лише стадією 5
(припинення запису в `routine_entries` + двофазний DROP) — до того моменту
твердження «чекін доїжджає до сервера» так само непідтверджене.

</details>

### Nutrition: PK-тип `nutrition_*` розходиться з клієнтським id (ЗАКРИТО 2026-08-01)

**Закрито 2026-08-01** міграцією
[`095_nutrition_pk_text.sql`](../../../../apps/server/src/migrations/095_nutrition_pk_text.sql)
слідом за 094 (routine).

Гіпотеза 2026-07-25 підтвердилась, і знову виявилась ширшою: уражені не дві
таблиці, а **чотири** — клієнт не шле UUID у жодній з них.

| таблиця                  | форма клієнтського id                                            |
| ------------------------ | ---------------------------------------------------------------- |
| `nutrition_pantries`     | `home` \| `p_<ms>_<idx>`                                         |
| `nutrition_pantry_items` | `pi_<uuid>` (до 2026-10-10 `<pantryId>::<idx>::<name>`, data-40) |
| `nutrition_meals`        | `meal_mig_<ts>_<idx>_<uuid>`                                     |
| `nutrition_recipes`      | `rcp_ai_<hash>`                                                  |

Прогін `POST /api/v2/sync/push` із цими id: до міграції всі чотири
`apply_failed` (контроль із голим UUID — `applied`), після — всі чотири
`applied`. Разом із PK переведено `nutrition_pantry_items.pantry_id` і
`nutrition_prefs.active_pantry_id`; FK `pantry_id → nutrition_pantries(id)`
знято й повернуто в тій самій транзакції.

**Закрито data-40 (2026-10-10):** позиційний id позиції комори
(`<pantryId>::<idx>::<name>`), через який перейменування чи зсув у масиві давали
новий id і нестабільний LWW-upsert, замінено стабільним `pi_<uuid>` із
поелементним записом із вебу. Межі (старі позиційні id, mobile й далі пише весь
список) — у поправці ADR-0077 §3.2 від 2026-10-10. Міграція 095 прибрала лише `22P02`.

<details>
<summary>Історія запису (до закриття)</summary>

**Знайдено 2026-07-25** під час W1-PANTRY-APPEND стадії 1. Той самий клас
багу, що описаний вище для routine, але в коморі — і досі не помічений.

`nutrition_pantries.id` і `nutrition_pantry_items.id` у Postgres — `UUID`
([`035_nutrition_tables.sql`](../../../../apps/server/src/migrations/035_nutrition_tables.sql)),
у клієнтському SQLite — `TEXT`. Клієнт формує обидва id як **НЕ-UUID** рядки:

- комора — `home` (default) або `p_<ms>_<idx>`
  ([`nutritionPantries.ts`](../../../../packages/nutrition-domain/src/nutritionPantries.ts));
- позиція — `` `${pantryId}::${index}::${name}` `` (детермінований id із
  позиційного LS-масиву, `extractPantrySnapshots` у
  [`nutritionStorage.ts`](../../../../apps/web/src/modules/nutrition/lib/nutritionStorage.ts)).

Отже реальний push комори з браузера має падати на `22P02`
(`invalid input syntax for type uuid`) ще на `SELECT … WHERE id = $1` у
`applyNutritionPantryItems` → `apply_failed` → термінальний reject в outbox.
Наявні тести цього не ловлять, бо вживають валідні UUID-и — рівно як у
routine-випадку.

**Додаткове зауваження:** `id` позиції містить `index` і `name`, тож
перейменування продукту або зсув у масиві **породжує новий id**. Навіть після
фіксу типу LWW-upsert по такому ключу лишається нестабільним.

**Що зроблено в стадії 1:** нова таблиця `nutrition_pantry_events`
(міграція [`086`](../../../../apps/server/src/migrations/086_nutrition_pantry_events.sql))
СВІДОМО оголошує `id` / `pantry_id` / `item_id` / `meal_id` як `TEXT`, щоб не
успадкувати пастку, і ключує згортку на `item_key` (`canonicalFoodKey`), а не
на `item_id`. FK на `nutrition_pantries(id)` через це неможливий (TEXT vs
UUID) — лишився лише FK на `"user"(id)`. Рішення зафіксоване в
[ADR-0077](../../../governance/adr/0077-pantry-append-only-ledger.md) §3.2.

**Чому не в цьому PR:** зміна типу PK по двох таблицях + бекфіл + FK — Hard
Rule #4 (двофазність) і рішення власника поверхні, як і в routine-випадку.

**Наступний крок:** live-перевірка (dev-сервер + справжня БД + справжня
комора) → окремий PR із двофазною міграцією типу. До того моменту твердження
«комора синхронізується між пристроями» — непідтверджене.

</details>

### Routine: фізичне перейменування `routine_streaks` (відкрито, `недок`)

> 🚫 **Blocked-reason: owner-decision** — токен додано 2026-09-17 при звірці
> реєстру: пункт із 2026-07-24 описував блок словами («потрібен координований
> web+mobile rollout з EAS-лагом»), але канонічного токена не мав, тож
> `grep -rn "Blocked-reason" docs/work/specs/tech-debt/` (рецепт із
> [`README.md § Статус-маркери`](./README.md#статус-маркери--що-можна-брати-зараз-а-що-ні))
> показував його як actionable. Розблокування — рішення власника про
> координований web+mobile rollout; механічної правки тут немає.

**Знайдено:** audit routine E-4. `routine_streaks.current_streak` /
`longest_streak` — net-лічильник кліків «відмітив/зняв» по всіх звичках
разом (increment-only PN-counter, clamp `>= 0`), а не derived день-стрік.
Правильне ім'я — `routine_completion_counter`.

**Зроблено 2026-07-24 (documentation-фаза):** міграція
`084_routine_streaks_phantom_docs.sql` (`COMMENT ON TABLE`/`COLUMN`, нуль
DDL) + JSDoc-попередження у `packages/db-schema/src/pg/routine.ts`,
`packages/db-schema/src/sqlite/routine.ts` і док-стрінгу
`applyRoutineStreaks`.

**Чому rename заблокований:** рядок `routine_streaks` — одночасно (a) ім'я
PG-таблиці, (b) ім'я SQLite-таблиці всередині вже встановлених web/mobile
клієнтів, (c) wire-protocol table key increment-опів з outbox. Потрібен
координований web+mobile rollout з app-store лагом (EAS) — Hard Rule #4
two-phase DROP цього класу змін не покриває.

### Pre-beta schema-debt audit (ЗАКРИТО частково 2026-08-04)

Разовий прохід по схемних боргах, скористаний тим, що прод-БД не містить
користувачів і буде wipe-нута перед бетою (founder confirmed). Міграції
`104`–`115`, `apps/server/src/migrations/`.

- ✅ **091-номер потрійний конфлікт** — `091_ai_usage_endpoint_and_cache.sql`
  (третій, ніколи не задеплоєний файл із зайнятим номером) перейменовано на
  `104_ai_usage_endpoint_and_cache.sql` + bookkeeping-guard
  `105_rename_091_ai_usage_endpoint_and_cache.sql`. `scripts/lint-migrations.mjs`
  whitelist переведено з number-based на filename-based
  (`APPLIED_DUPLICATE_FILENAMES`), щоб нові колізії по 091 більше не
  проходили мовчки.
- ✅ **`ai_usage_daily` PK vs `ON CONFLICT`** — `106_ai_usage_daily_endpoint_pk.sql`
  перебудував PK на 4 колонки `(subject_key, usage_day, bucket, endpoint)`;
  див. рядок в "Індекси" вище. Sentinel-канон для відсутнього ендпоінта —
  `'legacy'` (backfill). ~~Stage 2 має уніфікувати з живим кодом
  (`anthropicUsageStore.ts:169` досі пише `'unknown'`).~~ **Знято
  2026-09-17:** ~~файла `apps/server/src/obs/anthropicUsageStore.ts` більше не
  існує, тож у розбіжності, яку описував пункт, немає предмета.~~ **Доказ
  виправлено 2026-11-17:** файл існує, але в `apps/server/src/lib/anthropicUsageStore.ts`
  (не в `obs/`), і пункт закритий тому, що sentinel там уже уніфіковано:
  рядок 170 пише `'legacy'` з коментарем про узгодження з backfill-ом
  міграцій 104/106. Живий
  quota-шлях пише фіксовану константу `AI_QUOTA_ENDPOINT = "quota"`
  (оголошена в `apps/server/src/modules/chat/aiQuotaWeekly.ts:15`, імпортується
  в `aiQuota.ts`) і обґрунтовує це в
  докстрінгу над нею — навмисно, щоб не змішувати вісь «скільки
  повідомлень» з віссю «скільки коштував конкретний endpoint» в одній
  колонці.
- ✅ **`mono_connection.webhook_secret` (plaintext) — DROP виконано**
  (звірено 2026-09-17; формулювання «DROP НЕ виконано» було чинним на
  2026-08-04 і застаріло). `107_mono_connection_drop_webhook_secret.sql` +
  `.down.sql` на місці, і Stage 2, якого пункт вимагав, відбувся:
  `grep -rn "webhook_secret" apps/server/src --include='*.ts'` поза
  міграціями дає лише `webhook_secret_hash` / `webhook_secret_rotated_at`,
  а `modules/mono/rotateSecret.ts:154` прямо фіксує «Migration 107 dropped
  the plaintext `webhook_secret` column entirely».
- ✅ **`routine_habits.paused` — DROP НЕ виконано (свідомо).** На відміну
  від задачі, знайдено ЖИВИХ читачів/писарів по обидва боки:
  `applySyncFullState.ts` + `lib/reminders/sweep.ts` (сервер),
  `routine-domain/src/reducers.ts` + web/mobile `sqliteReader`/`sqliteWriter`
  (клієнт). Two-phase Phase 1 (сервер перестає читати/писати) ще не
  відбувся — DROP зараз повторив би incident #704. Задокументовано в
  `packages/db-schema/src/pg/routine.ts` і `sqlite/routine.ts`.
- ✅ **`fizruk_pushups` + `routine_pushups` — DROP закрито (фаза 2 з 2,
  2026-09-15).** Серверна `139_drop_routine_pushups.sql` знімає
  `routine_pushups` (TWO-PHASE-DROP: deprecation 2026-08-30, вікно
  витримано); `140_fizruk_pushups_to_workouts.sql` одним statement-ом
  конвертує кожен день лічильника у `fizruk_workouts` + item + set тією ж
  формою, що й швидкий запис (user-scoped id `pushups:<user>:<день>`,
  UTC-полудень дня, `clamp(reps*2, 30 с, 10 хв)`), і дропає
  `fizruk_pushups` (`ALLOW_DROP`: рішення власника закрити перенос одним
  днем — дані не втрачаються, конверсія в тій самій міграції). Дзеркала на
  клієнті — fizruk `007_fizruk_pushups_to_workouts` і routine
  `011_routine_drop_pushups`; клієнтський перенос фази 1
  (`pushupsToWorkouts.ts`), читачі/писарі у вебі, pull-списки sync-engine,
  серверні handler-и `applyFizrukPushups`/`applyRoutinePushups` і
  Drizzle-моделі обох таблиць видалені. Відомий наслідок: op зі старого
  клієнта в будь-яку з двох таблиць тепер відхиляється як
  `unsupported_table` і осідає в rejected-списку синку замість тихого
  дропу. Down 140 розкладає перенесені тренування назад у лічильник за
  хвостом id.
- ✅ **`finyk_networth_history.networth` REAL → DOUBLE PRECISION** —
  `108_finyk_networth_history_double.sql`, лослесс widening cast.
- ✅ **day-key доктрина (ADR-0078)** — `nutrition_pantry_events` і
  `nutrition_goal_periods` отримали `tz_offset_min` (`109_nutrition_events_tz_offset.sql`
  - клієнтська sqlite-міграція `006_nutrition_events_tz_offset.sql`),
    зрівнявши їх із `routine_completion_events` (085). `effective_from`
    переформульовано з "Kyiv-local" на device-local (коментар-only, формат
    CHECK не змінився).
- ✅ **CHECK на day-key формат** — `110_day_key_format_checks.sql` додає
  `^\d{4}-\d{2}-\d{2}$` на `routine_pushups.date_key`,
  `nutrition_water_log.date_key`, `fizruk_wellbeing.date_key`,
  `routine_completion_events.date_key`, `push_reminder_log.day_key`.
- ✅ **GDPR-схема** — `111_user_preferences_gdpr.sql`
  (`health_data_consent` + `analytics` DEFAULT TRUE→FALSE; ~~**server-side
  fallback `dataRights.ts:DEFAULT_PREFERENCES.analytics=true` НЕ
  оновлено цією міграцією — Stage 2**~~ — **Stage 2 закрито, звірено
  2026-09-17:** `apps/server/src/modules/me/dataRights.ts:49` тепер
  `analytics: false`, а `healthDataConsent: false` (рядок 55) несе
  inline-коментар «DEFAULT FALSE matches the DB column (migration 111)»), `112_user_force_verify_at.sql`
  (`"user".force_verify_at`, Phase D email-verification-sweep gate),
  `113_gdpr_cleanup_queue.sql` (ADR-0016 § ADR-6.3, wiring — Stage 2).
- ✅ **`nutrition_backups`** — `114_nutrition_backups.sql`, PG-заміна
  ефемерного `fs.writeFile` у `backup-upload.ts` (~~перенос коду — Stage 2~~
  — **Stage 2 закрито, звірено 2026-09-17:** `backup-upload.ts:60` робить
  `INSERT INTO nutrition_backups … ON CONFLICT` write-through upsert,
  `fs.writeFile` у файлі немає).
- ✅ **`user_profile`** — `115_user_profile.sql` + Drizzle-модель
  `packages/db-schema/src/pg/profile.ts`, write-through сховище для
  `USER_PROFILE`/`HUB_BIOMETRICS` (endpoint-и — Stage 2/4).
- 🚫 **`sync_op_log` retention/partition — НЕ реалізовано (свідомо).**
  Партиціювання по time-колонці вимагало б розширити
  `UNIQUE(user_id, idempotency_key)` до трьох колонок, що назавжди
  вимикає idempotency-backstop проти конкурентного дубль-інсерту. Деталі —
  addendum у [ADR-0065](../../../governance/adr/0065-sync-op-log-retention-and-multi-instance-fanout.md)
  (2026-08-04).
- ✅ **SPIKE-легасі в sqlite migrations — прибрано 2026-09-03** після
  настання `@removeBy 2026-09-01`: `ROUTINE_SPIKE_CLIENT_MIGRATIONS`/
  `ROUTINE_SPIKE_MIGRATIONS_TABLE` видалені, web+mobile `clientMigrate.ts`
  і 9 test-файлів переведені на `ROUTINE_CLIENT_MIGRATIONS`/
  `ROUTINE_MIGRATIONS_TABLE`. `001_routine_spike.sql` ledger-ім'я лишено
  свідомо — рескейл ризикує зламати вже змігровані локальні SQLite-стани
  розробників/бета-тестерів за нульову функціональну вигоду.

---

## Observability & logging review

### Вже є

- **Pino** + ALS-mixin (`requestId`/`userId`/`module` у кожному рядку).
- **Sentry** з PII-redaction, beforeSend/beforeBreadcrumb.
- **Prometheus**: `http_requests_total`, `http_request_duration_ms`, `db_query_duration_ms`, `db_slow_queries_total`, `db_errors_total`, `ai_quota_blocks_total`, `ai_quota_fail_open_total`, `external_http_requests_total`, `rate_limit_hits_total`, `sync_operations_total`, `sync_duration_ms`, `sync_payload_bytes`, `sync_conflicts_total`, `auth_attempts_total`, `auth_session_lookup_duration_ms`, `push_*`, `app_errors_total{kind,status,code,module}`, `anthropic_prompt_cache_hit_total{version,outcome}` ([#864](https://github.com/Skords-01/Sergeant/pull/864), audit PR-12.A), `chat_tool_invocations_total{tool,outcome}` ([#924](https://github.com/Skords-01/Sergeant/pull/924), audit PR-12.C — `outcome=proposed|executed|unknown_tool` lifecycle), `chat_tool_result_truncated_total{reason}` ([#922](https://github.com/Skords-01/Sergeant/pull/922), audit PR-12.E).
- **Request-id**: `X-Request-Id` header + у JSON-тілі помилок.
- **/livez**, **/readyz**, **/metrics** endpoints.

### Gaps → PR E

- ~~**Високий** — метрики відсутні на nutrition-handler-ах~~ ✅ звірено 2026-09-23: AI-гістограми мають мітку `endpoint` (`obs/metrics/domain.ts`), і nutrition-хендлери її передають (`day-plan`, `analyze-photo`, `parse-pantry`, `recommend-recipes`, `refine-photo`).
- ~~**Середній** — немає `app_build_info` gauge~~ ✅ звірено 2026-09-23: gauge є в `obs/metrics/registry.ts` (див. і пункт про `GIT_SHA` нижче).
- ~~**Середній** — per-route error-rate не має окремого шардингу на `route_pattern` (зараз `module` label — достатньо для топ-рівня).~~ ✅ звірено 2026-11-17: `http_errors_total` несе мітку `path`, і це route pattern, а не сирий URL (`req.baseUrl + req.route.path`, фолбек `unknown` проти cardinality, `http/requestLog.ts:86-90`); дашборд `docs/operations/observability/dashboards/http-red.json` рахує error-rate `sum by (path, status_class)`.
- **Низький** — ✅ закрито 2026-09-02: Sentry release / `app_build_info` беруть `GIT_SHA`, запечений у образ build-arg-ом із `deploy-api.yml`; `RAILWAY_GIT_COMMIT_SHA` знято з усіх каскадів (ADR-0074).

---

## Secret-logging audit

| Шар         | Ризик                  | Поточна поведінка                                                                                                                                                   | Статус     |
| ----------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Sentry      | send request body      | `sendDefaultPii: false`, `beforeSend` стрипає `request.data`/`cookies`, breadcrumbs стрипає `request_body_size`                                                     | **OK**     |
| Pino        | log request headers    | `requestLog.js` пише лише `method/path/status/ms/userAgent` (перевірено), НЕ `authorization`/`cookie`                                                               | **OK**     |
| Pino        | log error objects      | `serializeError()` стрипає `err.cause`/`err.response.data` для operational; `includeStack=true` лише для 5xx                                                        | **OK**     |
| Mono/Privat | upstream body → client | ✅ **Closed** [#347](https://github.com/Skords-01/Sergeant/pull/347) — scrub у `privat.ts` (+ узгоджений контракт з mono): клієнту не віддаємо сирий upstream body. | **Closed** |
| Anthropic   | api-key у logs         | `anthropicMessages` не логує key; `authorization` header ставиться inline                                                                                           | **OK**     |
| Web-push    | VAPID key у logs       | web-push.setVapidDetails() — не логується                                                                                                                           | **OK**     |
| Auth        | email                  | `emailFingerprint = SHA-256(email).slice(0,12)` у метриках і логах                                                                                                  | **OK**     |
| Auth        | password               | Better Auth не логує; body-stream стрипається у Sentry                                                                                                              | **OK**     |
| Database    | connection string      | ніде не логується (перевірено)                                                                                                                                      | **OK**     |

### `.env.example` — аудит

- Перевірити, чи всі env з `config.js` + `auth.js` + `aiQuota.js` + `rateLimit.js` + `sentry.js` + `anthropic.js` + `db.js` задокументовані.
- ~~У PR E зробити оновлення + додати `BANK_FETCH_TIMEOUT_MS`, `BANK_CACHE_TTL_MS`, `AI_DAILY_TOOL_LIMIT`, `AI_TOOL_COST`.~~

**Закрито 2026-09-22.** Файл лежить у КОРЕНІ репо (`.env.example`), не в `apps/server/`. `BANK_FETCH_TIMEOUT_MS` і `BANK_CACHE_TTL_MS` уже були коректні. `AI_DAILY_TOOL_LIMIT` / `AI_TOOL_COST` з попереднього формулювання (і з запису PR E у status log) виявились застарілими назвами - код (`apps/server/src/modules/chat/aiQuota.ts`) читає `AI_QUOTA_TOOL_COST` (default 3), `AI_QUOTA_TOOL_LIMITS`, `AI_QUOTA_TOOL_DEFAULT_LIMIT`. `AI_DAILY_USER_LIMIT` мертвий (ліміт тепер із плану, `billing/effectiveLimits.ts`, ADR-0085) - видалений із файлу. Додано `AI_PRO_PREMIUM_DAILY_LIMIT` / `AI_PRO_STANDARD_DAILY_LIMIT` (default 20/80), які код читає, а файл не згадував.

---

## Tests coverage map

> **Звірено 2026-08-01 з живим `pnpm --filter @sergeant/server test:coverage`.** Таблиця нижче — знімок з часів PR F (травень 2026) і не оновлювалась відтоді; рядки, позначені ❌/частково, могли отримати тести пізніше без синхронного апдейту цього файлу. Джерело правди по агрегатних % — `coverage-ratchet.json` (repo root) і `docs/engineering/testing/README.md` § «Coverage ratchet», не ця таблиця.

Шляхи відносно **`apps/server/src/`**.

| Файл / зона                                                                                  | Тест є?                                                                                             | Залишок (PR F / інкремент)                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `aiQuota.ts`                                                                                 | ✅ `aiQuota.test.ts`                                                                                | Симуляція гонок під навантаженням — опційно.                                                                                                                                                                                                                       |
| `auth.ts`                                                                                    | ✅ `auth.test.ts` + `auth.{callbacks,changeEmailWiring,limits,session}.test.ts`                     | ~~trustedOrigins / edge cases — розширити.~~ Закрито (звірено 2026-11-21): `auth.test.ts:147-210` пінить prod без `exp://` і localhost, з `sergeant://`, і dev-origins.                                                                                            |
| `db.ts`                                                                                      | ✅ `db.test.ts` + `db.poolSlowConnect.test.ts` + `db.poolMetrics.test.ts`                           | 88% lines (2026-08-01) — рядок вище позначав «❌», застаріло.                                                                                                                                                                                                      |
| `modules/chat/chat.ts`                                                                       | ✅ `modules/chat/chat.test.ts` + `routes/chat.route.test.ts`                                        | HTTP `tool_use` → SSE replay покрито з мокованим Anthropic; повний браузерний сценарій із виконанням клієнтського інструмента ще відкритий.                                                                                                                        |
| `modules/chat/coach.ts`                                                                      | ✅ `modules/chat/coach.test.ts` + `routes/coach.route.test.ts`                                      | HTTP auth, memory й insight покриті.                                                                                                                                                                                                                               |
| ~~`modules/sync/sync.ts`~~                                                                   | файлу немає (звірено 2026-11-21)                                                                    | Sync — `syncV2*.ts` / `applySync*.ts`, див. рядок нижче.                                                                                                                                                                                                           |
| `modules/sync/syncV2.ts`                                                                     | ✅ `modules/sync/syncV2.test.ts` + integration                                                      | 95.34% lines (2026-08-01) — рядок вище позначав «~0-1%», застаріло.                                                                                                                                                                                                |
| `modules/mono/mono.ts` / `privat.ts`                                                         | ✅ `modules/mono/bankProxy.test.ts` + `lib/bankProxy.test.ts` + `privat.test.ts`                    | ~~Інтеграційні сценарії cache/breaker — опційно.~~ Закрито (звірено 2026-11-21): `modules/mono/bankProxy.test.ts:289-379` — cache hit/TTL/без 4xx-5xx, breaker open → 503, half-open, не тріпає на 4xx/429; `lib/bankProxy.test.ts:63-166` — те саме на рівні lib. |
| `modules/push/push.ts`                                                                       | ✅ `modules/push/push.test.ts`                                                                      | Edge cases stale endpoint / dual-write метрик — опційно.                                                                                                                                                                                                           |
| `push/send.ts`                                                                               | ✅ `push/send.test.ts`                                                                              | Native APNs/FCM mocks — за потреби.                                                                                                                                                                                                                                |
| `lib/webpushSend.ts`                                                                         | ✅ `lib/webpushSend.test.ts`                                                                        | —                                                                                                                                                                                                                                                                  |
| `modules/nutrition/barcode.ts`                                                               | ✅ `modules/nutrition/barcode.test.ts`                                                              | Каскад OFF→USDA→UPC, cache hit/miss, invalid input, transient upstream failures покриті.                                                                                                                                                                           |
| `modules/nutrition/food-search.ts`                                                           | ✅ `modules/nutrition/food-search.test.ts`                                                          | 97.22% lines (2026-08-01). Розширити UK_TO_EN / merge edge cases.                                                                                                                                                                                                  |
| `modules/nutrition/{day-hint,day-plan,parse-pantry,find-recipes,shopping-list,week-plan}.ts` | ✅ per-file `*.test.ts`                                                                             | 95-100% lines (2026-08-01) — рядок нижче позначав «Anthropic tool handlers ~0-15%», застаріло.                                                                                                                                                                     |
| `modules/digest/weekly-digest.ts`                                                            | ✅ `modules/digest/weekly-digest.test.ts`                                                           | 99.17% lines (2026-08-01) — рядок вище позначав «❌», застаріло.                                                                                                                                                                                                   |
| `modules/nutrition/*`                                                                        | ✅ per-file unit + `routes/nutrition.route.test.ts` і `routes/cross-domain-routes.contract.test.ts` | Усі сім nutrition AI маршрутів мають HTTP happy/invalid-body; vision-шлях використовує мокованого Anthropic, текстовий — stub provider.                                                                                                                            |

Цільове покриття (без зміни цілей):

- `modules/chat/chat.ts`, `modules/sync/sync.ts`, `modules/chat/coach.ts` — прагнути ≥ 80% lines/branches.
- Контракт-тести: per route — (1) happy path, (2) invalid body, (3) oversize body, (4) unauthenticated, (5) rate-limited.

---

## Gradual TypeScript migration plan — ✅ DONE (archived)

**Стан (2026-05-04):** TS-міграція закрита **в усьому монорепо**, не тільки на сервері.

- `apps/server/src/**/*.ts` — 100% TS. `.js` у `apps/server/` лишилися тільки як deploy/build-glue (`migrate.mjs`, `build.mjs`).
- `apps/web/src/**/*.{ts,tsx}` — 100% TS. У production-source `.js`/`.jsx` — 0 (перевірено `find apps/web/src -type f \( -name "*.js" -o -name "*.jsx" \)`).
- `packages/openclaw-plugin/src/**/*.ts` — 100% TS (historical `tools/openclaw` workspace removed).
- `apps/mobile/src/**/*.{ts,tsx}` + `apps/mobile/app/**/*.tsx` — 100% TS (mobile також прогнано).
- `apps/mobile-shell/**/*.ts` — 100% TS.
- `packages/**/src/**` — 100% TS (включно з 4 domain-пакетами та `@sergeant/api-client`).

**Strict-режим:** `pnpm strict:coverage` <!-- removed --> = **13 / 13 пакетів = 100%** (`strict: true` + `allowJs: false` всюди — Phase 4 + Phase 5c, PR [#1454](https://github.com/Skords-01/Sergeant/pull/1454)). Решта `.js`/`.cjs`/`.mjs` у репо — конфіги збірки (vite/vitest/tailwind/jest/metro/babel/eslint), `node --test` спеці для `eslint-plugin-sergeant-design` (за конвенцією `.mjs`), та `packages/design-tokens/*.js` (навмисно дуально-публікується JS, щоб Tailwind config міг його `require`).

### Що ще лишилось (`Phase 6+`) — це **strictness-тюнінг**, не міграція

- `noUncheckedIndexedAccess` rollout — **Done** (Hard Rule #19); див. [`frontend.md` §11.1](./frontend.md).
- Інші opt-in-прапори (`exactOptionalPropertyTypes`, `noImplicitReturns`, …) — теж ✅ у [`frontend.md` §11.1](./frontend.md).
- Білд-pipeline сервера — поточний `tsx` + `tsc --noEmit` достатній; project references не потрібні (typecheck-час у CI бюджет тримає).

> Цей розділ свідомо лишається як archive-marker, щоб PR-описи з 2026-Q1, що лінкують сюди, не били 404. Будь-яке посилання на «допиляти TS-міграцію» з 2026-04-XX і пізніше — стейл; реальні залишки — strictness, а не file-rename.

---

## Roadmap — PR breakdown

| PR                  | Тема                                                                                                                                                   | Файли                                                                                                                                                                                                             | Залежності | Breaking                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------- |
| **Inventory** (цей) | Документ `docs/work/specs/tech-debt/backend.md`                                                                                                        | 1 новий файл                                                                                                                                                                                                      | —          | Ні                                                 |
| **PR A** ✅         | Уніфікація zod-валідації + central errorHandler wiring                                                                                                 | `apps/server/src/http/schemas.ts`, nutrition modules, `modules/sync/sync.ts`, `modules/mono/mono.ts`, `modules/mono/privat.ts`, `modules/digest/weekly-digest.ts`, `modules/push/push.ts`, `modules/chat/chat.ts` | Inventory  | Ні (вивід — той самий `{error, code, requestId}`). |
| **PR B** ✅         | Банки: timeout + retry + jitter + circuit breaker + 60s cache                                                                                          | `apps/server/src/lib/bankProxy.ts`, `modules/mono/mono.ts`, `modules/mono/privat.ts`, `modules/mono/bankProxy.test.ts`                                                                                            | —          | Ні (семантика GET лишається).                      |
| **PR C** ✅         | AI quota: atomic upsert + per-tool cost                                                                                                                | `apps/server/src/modules/chat/aiQuota.ts`, `apps/server/src/http/requireAiQuota.ts`, `apps/server/src/modules/chat/chat.ts`, `apps/server/src/modules/chat/aiQuota.test.ts`                                       | —          | Ні (external contract той самий).                  |
| **PR #335** ✅      | Web-push hardening: timeout + retry + per-origin circuit breaker                                                                                       | `apps/server/src/lib/webpushSend.ts` + тести, `modules/push/push.ts`                                                                                                                                              | —          | Ні (зовнішній API push-ендпоінтів незмінний).      |
| **PR #336** ✅      | Supertest-smoke на 8 ендпоінтів через `createApp()` factory                                                                                            | `apps/server/src/smoke.test.ts`, devDep `supertest` + `@types/supertest`                                                                                                                                          | —          | Ні (лише тести).                                   |
| **PR D** ✅         | Міграції: EXPLAIN ANALYZE inline-коментарі + CHECK-constraints + `idx_push_subs_user_active` як канонічний обʼєкт для `idx_push_subscriptions_user_id` | `apps/server/src/migrations/{005,016,024,032}*.sql`, оновлення `docs/work/specs/tech-debt/backend.md`                                                                                                             | —          | Ні (всі зміни — additive).                         |
| **PR E** ✅         | Log/obs polish: відсутні метрики, `app_build_info`, оновлений `.env.example`                                                                           | `apps/server/src/obs/metrics.ts`, `obs/logger.ts`, `.env.example`                                                                                                                                                 | —          | Ні.                                                |
| **PR F (опц.)** ✅  | Test coverage: chat/sync/coach ≥80% + contract tests                                                                                                   | `modules/chat/chat.test.ts`, `modules/push/push.test.ts`, `modules/nutrition/food-search.test.ts`, `modules/nutrition/*.test.ts`, route-level `coachInsight` / nutrition contract tests                           | PR A       | Ні.                                                |
| **PR TS-1**         | ~~Gradual TS migration~~ **✅ Done** (код у `apps/server/src`)                                                                                         | —                                                                                                                                                                                                                 | PR A–E     | Ні.                                                |

---

## Operational visibility — Coolify env-var changes

> 🚫 **Blocked-reason: owner-decision** — backlog, не брати зараз. Тригер → ініціатива власника `@Skords-01` після env-var incident / плановий SOC2-audit. Деталі owner/trigger — нижче у секції.

> **Контекст.** Action item §A5 з [`docs/work/specs/audits/archive/2026-05-04-csp-disable-retrospective.md`](https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/audits/archive/2026-05-04-csp-disable-retrospective.md) — staging-gate ловить deploy-config drift у репо (`vercel.json`, `Dockerfile`, `build.mjs`), але **НЕ** ловить runtime env-var changes у PaaS dashboard. Бекенд переїхав з Railway на **Hetzner + Coolify** ([ADR-0074](../../../governance/adr/0074-hosting-hetzner-coolify.md)); gap лишився: Coolify UI/API env edits теж поза git.

**Gap (перенесено з Railway-ери; актуальний для Coolify):**

- Немає автоматичного audit-trail «env-var changed in production project» у репо.
- Немає built-in change-detection dashboard («різниця між env-state сьогодні і тиждень тому») у git-tracked формі — лише snapshot у Coolify UI.

**Що зробити (high-level — деталі ініціативи пізніше):**

| Крок | Дія                                                                                                                           | Артефакт                                                |
| ---- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| 1    | Periodic snapshot Coolify env-vars (API/CLI) → SHA-256-hash-set у Redis/Postgres `coolify_env_snapshots`.                     | новий cron-script + n8n / worker                        |
| 2    | Diff-detection vs попереднього snapshot-у; на change → Sentry breadcrumb + Slack/email `@Skords-01`.                          | Sentry-tag `coolify_env_change`                         |
| 3    | Persist diff (без значень — лише keys + hash + timestamp) для governance/SOC2-evidence.                                       | Migration + admin endpoint                              |
| 4    | Hard-rule/lint: новий `*_DISABLE` / `*_BYPASS` / `*_OVERRIDE` у `EnvSchema` MUST мати entry у `secret-ownership-register.md`. | Розширити hard-rules категорією `security-flag-sunset`. |

**Owner:** `@klas149`. **Trigger** — новий env-var-related incident або плановий SOC2-audit.

## **Альтернативи розглянуті і відкинуті:** Vault/Doppler overengineering; повна заборона runtime security-knobs (частково вже в `access-policy.md`).

## Status log

| Дата       | PR                                                                    | Тема                                                    | Результат                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------- | --------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-04-XX | PR A                                                                  | Zod-валідація + central errorHandler                    | Закрив обидва рядки «Високий» у Summary. Grepped `apps/server/src` на широкі catch до res.json — 0 для доменних handler-ів; edge-case без reader у `modules/chat/chat.ts` — § Per-file. RefinePhotoSchema synced.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 2026-04-XX | PR B                                                                  | Банки: timeout/retry/breaker/cache                      | `apps/server/src/lib/bankProxy.ts` — 15s timeout, retry з jitter, 5/30s breaker, 60s cache для GET. mono/privat — тонкі адаптери.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 2026-04-XX | PR C                                                                  | AI quota atomic upsert + cost                           | `consumeQuota` — single-statement upsert з per-cost ваги. `SELECT FOR UPDATE` знято. Tool-use = cost 2.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 2026-04-XX | [#335](https://github.com/Skords-01/Sergeant/pull/335)                | Web-push hardening                                      | Новий wrapper `apps/server/src/lib/webpushSend.ts`: timeout 10s, retry [0,500ms+jitter], per-origin breaker, outcome-classification, 13 unit-тестів.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 2026-04-24 | Docs                                                                  | Inventory refresh                                       | Вирівняно шляхи з `apps/server/src`, оновлено Per-file / Tests / Bank deep-dive / міграції / TS-план.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 2026-04-XX | [#336](https://github.com/Skords-01/Sergeant/pull/336)                | Supertest-smoke                                         | 9 smoke-тестів на 8 ендпоінтів через `createApp()` factory (`/livez`, `/health` ok/503, `/metrics`, `/api/push/vapid-public`, `/api/push/send`, `/api/mono`, `/api/chat`, unknown→404).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 2026-05-03 | PR D                                                                  | Міграції: EXPLAIN ANALYZE + CHECK                       | `032_query_plan_documentation.sql` — закриває § "EXPLAIN ANALYZE" + "Consistency constraints" + verifies `idx_push_subscriptions_user_id` requirement. Усі CHECK-и (`module_data_version_positive`, `push_subscriptions_endpoint_max_length`, `module_data_module_check`, `request_count > 0`) уже були в коді з 002–024. `idx_push_subs_user_active` (005, partial WHERE deleted_at IS NULL) — канонічний обʼєкт замість окремого `idx_push_subscriptions_user_id`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 2026-05-04 | Docs                                                                  | Doc refresh                                             | § «Gradual TypeScript migration plan» формально закрито (TS-міграція = 100% у всьому монорепо: `apps/{web,server,console,mobile,mobile-shell}/src` + `packages/**/src` — 0 production `.js`/`.jsx`; `pnpm strict:coverage` <!-- removed --> = 13/13). P1-список синхронізовано з реальним станом коду: `Assets.tsx` (40 LOC), `ActiveWorkoutPanel.tsx` (240), `WeeklyDigestStories.tsx` (122), `Transactions.tsx` (288) — декомпозовані; залишається `HubDashboard.tsx` (715 LOC). Виявлено через `find apps/{web,server}/src -type f \( -name "*.js" -o -name "*.jsx" \)` + `node scripts/strict-coverage.mjs <!-- removed -->`.                                                                                                                                                                                                                                                                                                                                                                                                      |
| 2026-06-01 | PR E                                                                  | Log/obs polish: app_build_info, .env.example            | `app_build_info` gauge підтверджено в `obs/metrics.ts` (labels: version/commit/release/env/node_version, value=1 при старті; тест в `obs/metrics.test.ts`). `.env.example` доповнено документацією `BANK_FETCH_TIMEOUT_MS`, `BANK_CACHE_TTL_MS`, `AI_DAILY_TOOL_LIMIT`, `AI_TOOL_COST`, `RAILWAY_GIT_COMMIT_SHA`, `GIT_COMMIT`, `SENTRY_RELEASE`, `METRICS_TOKEN`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 2026-06-01 | PR F                                                                  | Test coverage: coach mergeMemory + food-search contract | `coach.test.ts` розширено 3 тестами на mergeMemory (LWW-upsert per weekKey, сортування desc, retention ≤12 записів). `food-search.test.ts` розширено 4 тестами (контракт `FoodSearchSuccessSchema`, порожній upstream, prefix-match «молок»→«milk», точний переклад «яйце»→«egg»). Snapshot `registerRoutes.test.ts.snap` синхронізовано з 3 новими debug-window ендпоінтами. Підсумок: 2839 tests passed, typecheck clean, 7 pre-existing billing failures незмінні.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 2026-09-03 | hotfix після [#1068](https://github.com/SkOrDs-02/sergeant/pull/1068) | ai_memories: RETIRED/STORED sources для RAG-евалу       | `main` почервонів на `RAG eval gate` + `Test coverage`: корпус RAG-евалу (730 док., кешовані ембеддинги) і parity-тест SQL CHECK ↔ TS звірялись із `ALLOWED_MEMORY_SOURCES`, а 0024 PR-1 звузив його до 4 джерел при широкому CHECK. Введено `RETIRED_MEMORY_SOURCES` + `STORED_MEMORY_SOURCES` (`modules/ai-memory/types.ts`), корпус/golden/parity — проти STORED. ~~**Борг на майбутнє (0024 PR-3):** разом із міграцією 128 спорожнити `RETIRED_MEMORY_SOURCES`, перевести корпус і golden-set RAG-евалу на живі домени (або відвʼязати domain корпусу від `ai_memories.source`) і перегенерувати кешовані ембеддинги (`rag-eval:embed`, платний виклик Voyage). Деталі — ініціатива 0024, PR-1 п. 9 і PR-3 п. 4.~~ **Закрито (звірено 2026-11-21):** 0024 PR-3 — міграція `144_ai_memories_prune_dead_sources.sql` (2026-09-19) звузила CHECK, `RETIRED_MEMORY_SOURCES = []` (`modules/ai-memory/types.ts:89`), тож `STORED_MEMORY_SOURCES` дорівнює `ALLOWED_MEMORY_SOURCES` і корпус/parity звіряються лише з живими джерелами. |

### Поточний залишок P0

Нульовий. Оригінальний список P0 («Топ-5 P0»):

1. ~~Таймаути/ретраї/breaker на `mono`/`privat`/`web-push`~~ — ✅ `bankProxy.ts` + PR #335.
2. ~~`aiQuota.consumeQuota` → атомарний upsert~~ — ✅ PR C.
3. ~~12 широких `catch(e){res.json({error:e.message})}` → `next(e)`~~ — ✅ PR A (grep по `apps/server/src` → 0 для доменних handler-ів).
4. ~~Sync zod-схем з handler-ами (`RefinePhotoSchema`)~~ — ✅ PR A.
5. ~~Supertest-smoke на 8 ендпоінтів через `createApp()` factory~~ — ✅ PR #336.

### P1 (наступний спринт) — ✅ порожній (звірено 2026-08-07)

Список закритий повністю. Кожен рядок переміряний на HEAD, а не списаний з попереднього маркера:

- ~~Розпил 5 найтовщих компонентів: `Assets.jsx` … `HubDashboard.tsx`.~~ **Усі декомпозовані** — `HubDashboard.tsx` зараз ~150 LOC (див. [`frontend.md` §4](./frontend.md)).
- ~~`vitest --coverage` у CI.~~ **Done** — job `Test coverage (vitest)` у [`ci.yml`](../../../../.github/workflows/ci.yml): `pnpm test:coverage:ci` + гейт `scripts/ci/coverage-ratchet.mjs --floors` (floors у `coverage-thresholds.json`). NB: `apps/mobile` навмисно виключений (`--filter=!@sergeant/mobile`, web-focus фаза) — саме тому mobile-floor 30 не має CI-виміру для ратчету.
- ~~TS-міграція~~ **Done**.
- ~~3–4 E2E happy-path у Playwright.~~ **Done з запасом** — **26** `@critical`-спек (звірено 2026-09-17, `grep -rl "@critical" apps/web/tests` без `auth.setup.ts`; було записано 23), переважно у `apps/web/tests/smoke/` плюс `tests/mobile/viewport-shell-regression.spec.ts`; лейн `critical-flow` блокує PR.
- ~~CSP `report-uri` + explicit `Permissions-Policy`.~~ **Done** — обидва заголовки в `apps/web/vercel.json` і `apps/landing/vercel.json`; `report-uri` + `report-to` вказують на `/api/csp-report` (сінк — `apps/server/src/routes/csp-report.ts`, `modules/observability/csp-report.ts`), `Permissions-Policy` має 19 директив і pin-тест `apps/web/src/test/permissionsPolicyHeader.test.ts`. ~~**Залишковий борг — один докстрінг:** `apps/server/src/http/security.ts` усе ще пише «`report-uri`/`report-to` endpoint НЕ налаштований».~~ **Закрито, звірено 2026-09-17:** докстрінг уже розрізняє API-CSP (`report-uri` навмисно немає — API віддає JSON без скриптів) і фронтенд-політику з `report-uri`/`report-to` на `/api/csp-report`. **Але той самий докстрінг ніс інший застарілий факт** — чотири згадки Railway («Railway сервер віддає лише JSON», «connect-src — Railway», «API-only (Railway)», «Vercel → Railway») після переїзду на Hetzner + Coolify ([ADR-0074](../../../governance/adr/0074-hosting-hetzner-coolify.md)). Виправлено цим проходом: `apps/server/src/http/security.ts:14,22,50,70`.

---

### Нотатки по PR A

- Змін **не видно в публічному API** за винятком: помилки валідації повертаються у форматі `{error, details: [{path, message}], code: "VALIDATION", requestId}` (раніше `{error: "..."}`). Клієнти вже цей формат обробляють (див. `server/http/validate.js`).
- SSE-стрім `chat.js` залишається без змін.

### Нотатки по PR B

- ~~При **circuit open** клієнт отримує `503 + Retry-After` + `code: "BANK_UNAVAILABLE"`.~~ **Застаріло (звірено 2026-11-21):** коди `BANK_UNAVAILABLE` / `BANK_UPSTREAM_ERROR` у коді відсутні. Зараз circuit open дає `503` з `code: "<UPSTREAM>_CIRCUIT_OPEN"` (`MONO_CIRCUIT_OPEN` / `PRIVAT_CIRCUIT_OPEN`, `lib/bankProxy.ts:249`), вичерпані ретраї мережі/таймауту — `<UPSTREAM>_FETCH_FAILED` (`:329`). Клієнт повинен ретраїти (frontend → backoff у `useMonoSync` / `usePrivatSync`, поза бекендом).

### Нотатки по PR C

- Single-statement upsert знімає необхідність у `pool.connect()`/`BEGIN`/`FOR UPDATE`. Поверніть до `pool.query` (через `query()` wrapper з метриками).
- Per-tool: додається опціональний `cost` у `assertAiQuota(req, res, {cost})`. За замовчуванням — 1. `chat` з наявним `tool_results` → 2.

---

## Push credentials

> 🚫 **Blocked-reason: external-infra** — код-pipeline готовий; це провізія секретів поза репо (Apple Developer APNs `.p8` key + Google FCM service-account). Розблокування — створити/завантажити credentials і виставити env-vars у **Coolify** (ADR-0074). Чек-ліст нижче.

Native push-send pipeline (`apps/server/src/push/send.ts::sendToUser` →
APNs через `@parse/node-apn`, FCM HTTP v1 через `google-auth-library`)
реалізовано у commit `36de093` і доставляє payload на iOS / Android / web
паралельно. Цей розділ — операційний чек-ліст для провізії credentials,
щоб native-гілка перестала бути no-op (`apns_disabled` / `fcm_disabled`).

### APNs (iOS)

1. Apple Developer → [Keys](https://developer.apple.com/account/resources/authkeys/list) →
   «+» → назва «Sergeant APNs» → галочка «Apple Push Notifications service (APNs)»
   → Register. Завантаж `AuthKey_XXXXXXXX.p8` (одноразово — повторно не дають!).
2. На тій самій сторінці скопіюй `Key ID` (10-символьний) і `Team ID`
   (у правому верхньому кутку будь-якої сторінки Apple Developer).
3. У Coolify → `apps/server` / API service → Environment Variables додай:

   | Env var           | Значення                                                                                                                                                       |
   | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `APNS_P8_KEY`     | Вміст `.p8` файлу як є (з `-----BEGIN PRIVATE KEY-----`). Coolify приймає багаторядкові значення.                                                              |
   | `APNS_KEY_ID`     | 10-символьний Key ID з кроку 2.                                                                                                                                |
   | `APNS_TEAM_ID`    | 10-символьний Team ID з кроку 2.                                                                                                                               |
   | `APNS_BUNDLE_ID`  | `com.sergeant.shell` (Capacitor) або `com.sergeant.app` (Expo RN) — має співпадати з bundle-id-ом клієнта, що реєструється через `POST /api/v1/push/register`. |
   | `APNS_PRODUCTION` | `true` для App Store / TestFlight, `false` або unset для debug-build-ів на локальному девайсі.                                                                 |

   Якщо PEM потрапив у single-line env-змінну з `\n`-escape-ами
   (наприклад, через CLI export), сервер нормалізує їх автоматично
   (див. `loadApnsKey` у `apnsClient.ts`).

### FCM (Android)

1. [Firebase Console](https://console.firebase.google.com/) → твій проєкт
   (той самий, що в `google-services.json` клієнта) → Project Settings →
   Service accounts → **Generate new private key**. Завантажиться JSON з
   полями `project_id`, `client_email`, `private_key`.
2. Закодуй JSON у base64 одним рядком:

   ```bash
   base64 -w0 firebase-adminsdk-XXXXX.json
   # або на macOS:
   base64 -i firebase-adminsdk-XXXXX.json | tr -d '\n'
   ```

3. Coolify → API service → Environment Variables:

   | Env var                    | Значення                                         |
   | -------------------------- | ------------------------------------------------ |
   | `FCM_SERVICE_ACCOUNT_JSON` | Base64-рядок з кроку 2 (вся JSON, без newlines). |

   Сервер декодує base64 на boot, парсить JSON і кешує OAuth2 access-token
   (margin 60 с до expiry — див. `getFcmAccessToken` у `fcmClient.ts`).
   Невалідний JSON → warn-log `"fcm_init_failed"` + FCM sender disabled;
   APNs / web-push продовжать працювати.

### Перевірка

Після деплою з усіма env-ами:

```bash
# локально або через Coolify / curl до prod URL
curl -X POST https://<server>/api/v1/push/test \
  -H "authorization: Bearer <session-token>" \
  -H "content-type: application/json" \
  -d '{"title":"Test","body":"Hello from server","silent":false}'
```

Відповідь — `PushSendSummarySchema` з
`{ delivered: { ios, android, web }, cleaned, errors }`. `delivered.*`
повинні бути > 0 для платформ, на яких у юзера є зареєстровані пристрої.
Якщо `errors[]` містить `"apns_disabled"` / `"fcm_disabled"` — відповідний
env-набір не підхопився; переглянь Coolify logs на `apns_disabled_log` /
`fcm_init_failed` на boot-і.

### ~~Legacy web-push HTTP (`/api/push/subscribe`)~~ — закрито 2026-09-23

Роут і handler видалені без очікування нульової метрики: власник вирішив
не чекати, бо лог `push_deprecation` ішов лише в pino і ніколи не
доїжджав до Sentry, тобто умову «у логах не буде викликів за розумне
вікно» неможливо було виміряти. Веб-клієнт до цього шляху вже не ходив.
Старі PWA-вкладки, що досі тримають цей код у service worker, тепер
отримають 404 і перереєструються через `/api/v1/push/register` при
наступному завантаженні сторінки.

### Rotation

- APNs `.p8`: Apple дозволяє до 2 активних Keys на team. Для ротації —
  створи новий Key, задеплой з новим `APNS_P8_KEY`/`APNS_KEY_ID`, і
  revoke старий через Apple Developer Console. Сервер на boot створить
  новий `apn.Provider` з актуальними кредами.
- FCM service-account: те саме — згенеруй нову приватку у Firebase
  Console → Service accounts → **Manage service account permissions** →
  новий key, задеплой, видали старий. Кеш OAuth-токена очиститься на
  рестарті.

## Конвенції для майбутніх PR

- **Жодних mass-rewrite**. Кожен PR — тематичний, reviewable за один присід (≤ 600 рядків diff там, де це можливо).
- **Жодних breaking змін у публічному API** без нотатки `BREAKING:` у title/body PR.
- CI має пройти (`pnpm lint && pnpm typecheck && pnpm test`).
- Тести обов'язкові для кожного PR з логікою (не для PR-документу).
