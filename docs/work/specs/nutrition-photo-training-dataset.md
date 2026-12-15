# SPEC: датасет виправлень фото страв для навчання моделі

> **Last touched:** 2026-12-15 by @claude. **Next review:** 2027-07-11.
> **Status:** Active

## Проблема

Фото страв розпізнає готова модель через OpenRouter, і заміри показали, що вона точна. Власна модель може стати дешевшою чи точнішою на наших стравах, але навчати її нема на чому: те, як людина виправляє розпізнане (назви, вагу, КБЖВ), ніде не зберігається. Без кількох тисяч таких пар рішення «своя модель чи готова» не ухвалити.

## Мета

Кожне фото, яке людина зберегла в журнал, лишає на сервері пару «що розпізнала модель -> що людина зберегла», разом із самим кадром, і цю пару можна вивантажити одним скриптом у JSONL. Готова модель лишається основною; збір нічого не змінює в потоці фото.

## Рішення дизайну

- **Згода окремим тумблером, opt-out** (рішення власника 2026-12-14). `user_preferences.ai_training_consent BOOLEAN NOT NULL DEFAULT TRUE`, тумблер «Фото страв для навчання моделі» в «Згода та дані». Збір іде лише з кадрів, які вже пройшли гейт `healthDataConsent` на `analyze-photo`. Серверна перевірка fail-closed: немає рядка налаштувань чи збій БД означає «не збирати». Вимкнення стирає вже зібране (`upsertUserPreferences`), так само як відкликання `healthDataConsent`: фото їжі це дані здоровʼя, без цієї згоди кадри не зберігаються.
- **Сервер пише відповідь моделі сам**, а не довіряє клієнту: `analyze-photo` після успішного аналізу їжі кладе кадр (BYTEA), MIME, id моделі й нормалізовану відповідь; `refine-photo` того самого кадру дописує останню уточнену відповідь і відповіді людини на питання моделі.
- **Кадр вдруге не їде.** Клієнт після збереження в журнал шле `POST /api/nutrition/photo-feedback` з SHA-256 рядка `image_base64.trim()` (той самий вираз, що в гранті refine, `photoRefineGrant.ts`) і позиціями як збережено: назва, грами, ккал, білки, жири, вуглеводи. Відповідь `{ stored }`; `false` не помилка.
- **У датасет ідуть лише підтверджені пари.** Кадр без збереження в журнал довше доби стирається (підчищення по користувачу при кожному записі і глобально пачкою раз на 10 хв).
- **Експорт без ідентифікатора людини.** `exportPhotoDataset` віддає `id` зразка, кадр, відповідь моделі, refine, версію людини й дати, без `user_id`.
- Таблиця не потрапляє в `/api/me/export`, причина названа в `EXPORT_EXCLUSIONS` (група `aiPhotoTraining`); видалення акаунта прибирає рядки каскадом.

## Поверхня змін

- Міграція `189_ai_photo_training_samples.sql`: колонка згоди і таблиця `ai_photo_training_samples` (UNIQUE `user_id, image_sha256`, FK з каскадом, часткові індекси під підчищення й експорт).
- Сервер: `modules/nutrition/photoTrainingSamples.ts`, хендлер `photo-feedback.ts`, виклики в `analyze-photo.ts` і `refine-photo.ts`, роут у `routes/nutrition.ts`, згода в `modules/me/dataRights.ts`, виняток в `exportBuilder.ts`, скрипт `src/scripts/exportPhotoDataset.ts` (і в `build.mjs`, щоб він був у прод-образі).
- Контракт: `PhotoFeedbackSchema` і `aiTrainingConsent` у `@sergeant/shared`, `nutrition.photoFeedback` в `api-client`, OpenAPI.
- Веб: `lib/photoFeedback.ts`, `PhotoStep` віддає разом із файлом рядок кадру, `AddMealSheet` звітує після обох шляхів запису (одразу з кроку фото і через форму), тумблер у `PrivacySection`, абзаци в політиці приватності.

## Як вивантажити

На VPS (база ззовні недосяжна):

```bash
docker exec <контейнер sergeant-api-v2> node dist-server/exportPhotoDataset.js > photo-dataset.jsonl
docker exec <контейнер> node dist-server/exportPhotoDataset.js --since=2027-01-01 > new.jsonl
```

Кожен рядок: `id`, `image_base64`, `image_mime`, `ai_model`, `ai_result`, `refined_result`, `refine_qna`, `refine_count`, `final_items`, `created_at`, `corrected_at`. Локально з тунелем до бази: `pnpm --filter @sergeant/server export:photo-dataset -- --out=./photo-dataset` пише `samples.jsonl` і теку `images/`. У stderr лише кількість зразків.

## Поза скоупом v1

- Фото страви з чату Сержанта (картка «Їжа») і правки вже збереженого прийому в журналі: пари з них не пишуться.
- Об'єктне сховище для кадрів: кадри лежать у Postgres. Стиснений кадр до 2048 px це сотні КБ, тож кілька тисяч зразків займають одиниці ГБ. Якщо обсяг стане проблемою, кадри переїжджають у сховище, а в таблиці лишається ключ.
- Саме навчання моделі і порівняння з готовою.

## Верифікація (обовʼязково)

- `src/migrations/__tests__/189-ai-photo-training-samples.test.ts`: живий Postgres, справжній код збору, експорту і відкликання згоди (analyze -> refine -> збереження, вимкнена згода, відсутній рядок налаштувань, підчищення незбережених, експорт без `user_id`, каскад, down/up).
- `photo-feedback.test.ts` (хендлер), контракт `nutrition-photo-feedback.contract.test.ts`, `lib/photoFeedback.test.ts` (хеш збігається з серверним), `AddMealSheet.test.tsx` (звіт після запису).

## Ризики та відкриті питання

- Opt-out для даних про здоровʼя юридично слабший за opt-in: власник прийняв це свідомо 2026-12-14, політика приватності каже про збір прямо і пояснює, як його вимкнути.
- Скільки пар уже зібрано: `SELECT count(*) FROM ai_photo_training_samples WHERE corrected_at IS NOT NULL` у терміналі Postgres у Coolify.
