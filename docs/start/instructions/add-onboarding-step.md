# Playbook: додавання кроку web-онбордингу

> **Last touched:** 2026-12-29 by @dimastahov16012003. **Next review:** 2027-04-27.
> **Status:** Active
> **Runtime-specific:** no

**Trigger:** «Додай новий крок в онбординг» / зміна першого запуску нового web-користувача / новий FTUX-етап.

## Owner surface

- Primary surface: `apps/web/src/core/hub/HubHeroBlock.tsx`
- Coupled surfaces: `apps/web/src/core/onboarding/FirstActionSheet.tsx`, `FirstRecordSheet.tsx`, `firstRecord.ts`, `apps/web/src/core/app/StandaloneRoutes.tsx`
- Governing skill: `sergeant-web-ui`

## Поточний шлях

Після [PR #2094](https://github.com/SkOrDs-02/sergeant/pull/2094) людина починає на Головній. Старе посилання `/welcome` веде на `/`. Доки немає справжнього запису, `HubHeroBlock` показує `FirstActionHeroCard`. Компонент оголошено в `FirstActionSheet.tsx`.

Для покупки, звички та їжі картка відкриває `FirstRecordSheet`. Приклад можна змінити або скасувати. Після підтвердження `saveFirstRecord` записує дані, а форма передає результат через `onSaved`. Для тренування картка відкриває дію `start_workout` у Фізруку.

Згоду на аналітику окремо обробляють `AnalyticsConsentGate` і `AnalyticsConsentBanner`. Вибір людини зберігає `useAnalyticsConsentChoice`.

## Кроки

### 1. Визнач місце зміни

Для дій до першого запису перевір `FirstActionHeroCard`, для підтвердження та помилок збереження — `FirstRecordSheet`. Підказки після першого запису перевір окремо в `HubHeroBlock` та `NewcomerTimelineCard`. Врахуй наявні вибрані модулі та повернення після перерви.

### 2. Збережи доступність

Використовуй наявні контроли й токени. Перевір доступні назви, клавіатурний фокус, скасування та повернення на Головну. Текст інтерфейсу бери зі словника. Файли `apps/mobile` і `apps/mobile-shell` залиш без змін за ADR-0094.

### 3. Перевір, коли зʼявляється запис

Відкриття прикладу чи закриття форми не має створювати запису. Після помилки збереження залиш можливість повторити дію. Для кожного модуля використовуй його сховище. Перевір `firstRealEntry.ts` і `useOnboardingDoneOnRealEntry.ts` перед змінами визначення першого запису. Збережи сумісність зі старими посиланнями та збереженими рішеннями про аналітику.

### 4. Аналітика

Звір події в `packages/shared/src/lib/analyticsEvents.ts` із викликами у зміненому компоненті. Розрізняй вибір дії й успішне збереження. Якщо змінюєш контракт події, онови документацію спостережуваності в тому самому PR.

### 5. Тести

Почни з `FirstActionSheet.test.tsx`, `FirstRecordSheet.test.tsx`, `firstRecord.test.ts`, `HubHeroBlock.test.tsx` і `StandaloneRoutes.test.tsx`. Для згоди є `AnalyticsConsentGate.test.tsx` та `useAnalyticsConsentChoice.test.tsx`. Помічник `seedFTUX` навіть у режимі `cold` задає відмову від аналітики. Для перевірки першого показу банера потрібен стан без збереженого рішення.

## Verification

- [ ] Фокусні тести, перевірка типів, лінт і збірка проходять.
- [ ] Головна та перехід із `/welcome` працюють на 390 × 844 у світлій і темній темах.
- [ ] Скасування, помилка та повторний вхід зберігають очікуваний стан.
- [ ] Підтвердження створює один запис. Після оновлення сторінки він залишається.
- [ ] Збережений вибір щодо аналітики не скидається.
- [ ] Файли мобільних застосунків не змінено.

## Повʼязані матеріали

- [add-feature-flag.md](./add-feature-flag.md) для поступового ввімкнення
- [migrate-localstorage-to-typedstore.md](./migrate-localstorage-to-typedstore.md) для довготривалого web-стану
- [AGENTS.md](../../../AGENTS.md) для загальних правил репозиторію
