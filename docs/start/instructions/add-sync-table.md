# Playbook: Додати таблицю в синхронізацію

> **Last touched:** 2026-12-15 by @claude. **Next review:** 2027-04-09.
> **Status:** Active
> **Runtime-specific:** no

**Trigger:** "Нова сутність має їхати між пристроями" / нова таблиця в `OP_LOG_TABLE_REGISTRY` / нова клієнтська SQLite-таблиця модуля, яку треба синкати.

Таблиця в синку займає 12-15 місць у сервері, `packages/shared`, `packages/db-schema` і `apps/web`. Частину з них не ловить жоден гейт: забута таблиця в `CLIENT_PULL_SUPPORTED_TABLES` тихо не доїде на другий пристрій, а забута в `SYNC_STATE_HASH_TABLE_PKS` дасть 400 на звірці стану. Зразок цілком: `fizruk_exercise_aliases` (#1795, міграція 185, протокол 4 → 5); простіші випадки: `routine_habit_counts` (міграція 170), `nutrition_plans` (180).

## Owner surface

- Primary surfaces: `apps/server/src/modules/sync/**`, `packages/shared/src/sync/**`, `apps/web/src/core/syncEngine/**`
- Coupled surfaces: `apps/server/src/migrations/**`, `packages/db-schema/src/{pg,sqlite}/**`, `apps/web/src/modules/<модуль>/lib/{sqliteReader*,sqliteWriter/**}`, `apps/server/src/modules/me/exportBuilder.ts`
- Governing skill: `sergeant-module-sync` (плюс `sergeant-data-and-migrations` для міграції і module-owner скіл модуля)

## Анатомія

| #   | Місце                                                                                      | Що робиш                                                      | Гейт                                                                 |
| --- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------- | -------------------------------------------------------------------- |
| 1   | `apps/server/src/migrations/NNN_<назва>.sql` + `.down.sql` + `__tests__/NNN-*.test.ts`     | таблиця за спільною формою (нижче)                            | `lint-migrations`, `Migration down drill`                            |
| 2   | `packages/db-schema/src/pg/<модуль>.ts` + `pg/index.ts`                                    | Drizzle-опис серверної таблиці                                | `pg-<модуль>-snapshot.test`                                          |
| 3   | `packages/db-schema/src/sqlite/<модуль>.ts` + `sqlite/index.ts`                            | опис клієнтської таблиці                                      | `sqlite-<модуль>-snapshot.test`                                      |
| 4   | `packages/db-schema/src/sqlite/migrations/index.ts`                                        | клієнтська міграція (наступний номер списку модуля)           | snapshot-тести sqlite                                                |
| 5   | `apps/server/src/modules/sync/<модуль>/apply<Сутність>.ts` + тест                          | apply-функція: власник рядка, довжини, LWW                    | власний тест                                                         |
| 6   | `apps/server/src/modules/sync/syncV2.ts` (`OP_LOG_TABLE_REGISTRY`)                         | запис таблиці                                                 | `applySyncFullState.test` (кількість), `check-sync-protocol-version` |
| 7   | `packages/shared/src/sync/protocolVersion.ts`                                              | `SYNC_PROTOCOL_VERSION` + 1 і рядок коментаря                 | `node scripts/check-sync-protocol-version.mjs`                       |
| 8   | `scripts/__fixtures__/sync-protocol-tables.json`                                           | знімок реєстру                                                | той самий скрипт (`--update`)                                        |
| 9   | `packages/shared/src/sync/stateHash.ts` (`SYNC_STATE_HASH_TABLE_PKS`)                      | колонки PK без `user_id`                                      | немає (лише integration-тест звірки)                                 |
| 10  | `apps/web/src/core/syncEngine/applyPullOp.ts` (`CLIENT_PULL_SUPPORTED_TABLES`)             | клієнт приймає pull-операції таблиці                          | немає                                                                |
| 11  | `apps/web/src/core/syncEngine/refreshCachesAfterPull.ts`                                   | які кеші модуля освіжити після pull                           | немає                                                                |
| 12  | `apps/web/src/modules/<модуль>/lib/sqliteReader*.ts`, `sqliteWriter/adapter*.ts`, `diff/*` | читання і запис дуалрайту, diff для оп-логу                   | тести модуля                                                         |
| 13  | стан дуалрайту модуля (у Фізрука `fizrukDualWriteState.ts`)                                | таблиця в знімку стану                                        | тест стану модуля                                                    |
| 14  | `apps/server/src/modules/me/exportBuilder.ts`                                              | таблиця в експорті даних людини або в `EXPORT_EXCLUSIONS`     | `exportTables.drift.test` (кожна таблиця з `user_id`)                |
| 15  | `.agents/skills/sergeant-module-sync/SKILL.md` § Журнал рішень + канон модуля              | рядок: версія протоколу, форма, коди відмов, що зі старим API | немає                                                                |

## Кроки

### 0. Чи потрібна нова таблиця

Нове поле в наявній сутності йде колонкою, а не таблицею. Налаштування людини часто вже мають дім у `*_prefs`. Нова таблиця потрібна, коли в сутності свій життєвий цикл рядків (створення, правка, видалення окремо від решти).

### 1. Міграція (місце 1)

За [add-sql-migration.md](./add-sql-migration.md), номер = максимум + 1. Спільна LWW-форма, під яку вже написані хелпери:

- PK `(user_id, id)`; `id TEXT`, генерує клієнт.
- `user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE`.
- `created_at`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`, `deleted_at TIMESTAMPTZ` (видалення лише soft).
- `CHECK` на довжини текстових колонок; ті самі межі перевіряє apply-функція, щоб відмова мала код, а не помилку Postgres.
- Additive і single-phase: нова порожня таблиця, старий код її не читає. `.down.sql` пояснює, який код треба повернути перед відкатом.

### 2. Схеми db-schema (місця 2-4)

Серверний і клієнтський опис плюс клієнтська міграція в `sqlite/migrations/index.ts` (дзеркало серверної, без `CHECK` і FK). Оновлені знімки тестів дивишся очима: діф має містити рівно нову таблицю.

### 3. Сервер (місця 5-6)

Apply-функція за зразком сусідньої таблиці модуля: `assertRowUserId`, перевірки довжин з осмисленими кодами відмов (`missing_id`, `text_too_long` тощо), `applyIfNewer` для LWW, upsert скидає `deleted_at`, `delete` ставить його. Тест покриває новіший, старіший і рівний `updated_at`, чужий `user_id`, кожен код відмови. Запис у `OP_LOG_TABLE_REGISTRY` з коментарем про міграцію; число в `applySyncFullState.test` росте на 1.

### 4. Протокол (місця 7-9)

Фронт викочується раніше за бекенд (див. `AGENTS.md` § Deployment), тож новий клієнт на старому API отримає `table_not_allowed`, якщо версію не підняти. З підняттям він отримує `retry / unknown_table` і доїжджає після деплою.

```bash
# підняти SYNC_PROTOCOL_VERSION і дописати рядок коментаря, потім:
node scripts/check-sync-protocol-version.mjs --update
```

Колонки PK без `user_id` у `SYNC_STATE_HASH_TABLE_PKS` (зазвичай `["id"]`).

### 5. Клієнт (місця 10-13)

- Таблиця в `CLIENT_PULL_SUPPORTED_TABLES`, інакше pull її мовчки пропускає.
- Таблиця в списку модуля в `refreshCachesAfterPull.ts`, інакше екран покаже старе до перезавантаження.
- Читач, адаптер запису і diff у `sqliteWriter` модуля; сира робота з `localStorage` заборонена (typed-store).
- Таблиця в стані дуалрайту модуля, якщо модуль його має.

### 6. Експорт і журнал (місця 14-15)

Таблиця з даними людини йде в `MODULE_EXPORT_TABLES` (або `EXPORT_EXPLICIT_TABLES`) в `exportBuilder.ts`; службова, без цінності для людини, у `EXPORT_EXCLUSIONS` з причиною. Рядок у журналі рішень `sergeant-module-sync`: нова версія протоколу, форма PK, коди відмов, поведінка «новий клієнт → старий сервер», чи входить таблиця в бекап модуля. Продуктова поведінка йде в канон модуля.

## Verification

```bash
pnpm --filter @sergeant/db-schema build
pnpm --filter @sergeant/db-schema test
node scripts/check-sync-protocol-version.mjs
node scripts/lint-migrations.mjs
pnpm --filter @sergeant/server exec vitest run src/modules/sync src/modules/me src/migrations
pnpm --filter @sergeant/web exec vitest run src/core/syncEngine src/modules/<модуль>/lib
```

Integration-тести (`pnpm --filter @sergeant/server test:integration`) потребують Docker; у CI вони біжать у джобі `check`. Ручний прогін між двома пристроями: [sync-client-e2e.md](./sync-client-e2e.md).

### Definition of done

- [ ] Міграція з `.down.sql` і тестом, форма LWW, `CHECK` збігаються з перевірками apply-функції.
- [ ] Таблиця є в усіх 15 місцях анатомії або в PR сказано, чому місце не потрібне.
- [ ] `SYNC_PROTOCOL_VERSION` піднято, знімок оновлено, скрипт зелений.
- [ ] `CLIENT_PULL_SUPPORTED_TABLES`, `refreshCachesAfterPull` і `SYNC_STATE_HASH_TABLE_PKS` перевірено руками (гейтів немає).
- [ ] Експорт або виняток із причиною.
- [ ] Рядок у журналі `sergeant-module-sync`.

## Related

- [add-sql-migration.md](./add-sql-migration.md), [pre-merge-migration-checklist.md](./pre-merge-migration-checklist.md)
- [sync-client-e2e.md](./sync-client-e2e.md), [migrate-client-storage.md](./migrate-client-storage.md)
- [ADR-0073](../../governance/adr/0073-dualwrite-generic-framework.md) (ядро дуалрайту), [ADR-0078](../../governance/adr/0078-day-boundary-device-local.md) (день-ключ особистих сутностей)
