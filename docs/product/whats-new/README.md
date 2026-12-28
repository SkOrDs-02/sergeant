# What's New — release notes content

> **Last touched:** 2026-12-28 by @claude (рядок на Головній замість аркуша, що вискакує; поля `area`, `title`, `href`, `module`). **Next review:** 2027-03-28.
> **Status:** Active

Це **джерело істини** для «Що нового» в застосунку
(`apps/web/src/core/whatsNew/`). З 2026-12-28 аркуш сам не вискакує (рішення
власника): на Головній останнім у «Варто знати» стоїть рядок із `title`
випуску, тап відкриває аркуш. Рядок зникає після прочитання або через 7 днів
від дати випуску. Останній випуск завжди відкривається в Налаштуваннях →
Додатково → «Можливості».

> **PR-18** з [FTUX master tracker](../../work/specs/launch/product-os/ftux-master-tracker.md)
> §3.3. Метрика — `d7_returning_user_engagement_with_whats_new ≥ 30%`
> (відкрив modal AND клікнув по CTA / прочитав scroll-to-end за 7 днів
> від реліз-дати).

## Структура

```
docs/product/whats-new/
├── README.md                      # цей файл — формат + how-to
└── YYYY-MM-DD-<slug>.md           # один файл на реліз (історія, не
                                   # parsing target — див. нижче)
```

App-side **не парсить markdown** — він читає типізовану таблицю з
[`apps/web/src/core/whatsNew/releases.ts`](../../../apps/web/src/core/whatsNew/releases.ts).
Markdown-файли тут — це довша версія з контекстом для команди / changelog
для зовнішніх читачів. Дві сторони мають збігатися (id, дата, заголовок,
list-of-items), але механічно `releases.test.ts` перевіряє лише **наявність**
`docs/product/whats-new/<id>.md` і згадку `id` у ньому; текст items, дата й
заголовок звіряються вручну, джерело правди при розбіжності — `releases.ts`.
Тон стрічки (жодного формального «Ви») окремо гейтить `releases.tone.test.ts`.

## Як додати новий реліз

1. **Створи markdown** `docs/product/whats-new/YYYY-MM-DD-<slug>.md` за шаблоном
   нижче. `<slug>` = коротка kebab-case-назва (`cold-start`, `mobile-parity`,
   `paywall-launch`).
2. **Додай TS-запис** у `apps/web/src/core/whatsNew/releases.ts`:

   ```ts
   export const RELEASES: readonly WhatsNewRelease[] = [
     {
       id: "2026-05-06-cold-start", // має співпадати з file-stem
       date: "2026-05-06",
       title: "Холодний старт без порожнього дашборду",
       items: [
         {
           kind: "feature",
           area: "Сержант",
           title: "Можна виправити суму в чаті",
           text: "Зміни вчорашню каву на 68 грн",
           href: "/assistant",
         },
       ],
       cta: { label: "Спробувати", href: "/?tour=cold-start" },
     },
     // ↓ старі записи — внизу.
   ];
   ```

   До пʼяти пунктів, один факт у кожному. `href` веде прямо до обіцяної дії;
   якщо вести нікуди, поля немає, і рядок лишається текстом. Для сторінки
   модуля додай `module`: у вимкнений модуль перехід не показується. Не пиши
   чисел, які швидко старіють (скільки вправ чи програм).

   `id` — це **сортовний** ключ; рядок пропонує найсвіжіший запис, якого
   юзер ще не бачив (`localStorage["sergeant.whatsNew.lastSeenId.v1"]`,
   `storage.ts`). З 2026-09-03 `pickRelease` додатково гейтить за віком
   акаунта: якщо `lastSeenId` порожній, а реліз вийшов **до** дня реєстрації
   (київський день-ключ), модал не показується — ноти написані для того,
   хто вже був тут, а не для новачка.

3. **Запусти tests** — `releases.test.ts` валідовує:
   - `id` унікальні + парсяться як ISO date,
   - кожен item у `items[]` має `kind` ∈ `feature | fix | improvement`,
   - markdown-файл `docs/product/whats-new/{id}.md` існує і згадує `id`
     (drift gate — лише наявність, не текст),
   - `RELEASES` відсортовано від нового до старого.
4. **Не редагуй старі записи.** Користувачі вже їх бачили — зміна `title` /
   `items[]` створює дискрепанс «modal vs PostHog event payload». Замість
   цього додай новий реліз з тегом `improvement`.

## Чернетка між релізами — `_draft-next.md`

Фікси накопичуються не по одному: між викатками бети їх збирає
[`_draft-next.md`](./_draft-next.md), і **запису в `releases.ts` для нього
немає навмисно**.

Причина в тому, що `releases.ts` — не беклог, а черга показу. Новий запис
миттєво стає `RELEASES[0]` і виїде користувачам на найближчому деплої, а
модалка одноразова: показавши недописаний список, переграти його не можна
(правити старий запис заборонено — п. 4 вище).

Drift-гейт це дозволяє: `releases.test.ts` вимагає markdown для **кожного
запису в `releases.ts`**, але не навпаки. Markdown без TS-запису — легальний
стан, і саме на ньому тримається чернетка.

Порядок випуску описаний у самому `_draft-next.md` § «Як випустити».

## Шаблон markdown

```md
# YYYY-MM-DD — <human-readable заголовок>

> **Modal id:** `YYYY-MM-DD-<slug>` —
> [`apps/web/src/core/whatsNew/releases.ts`](../../../apps/web/src/core/whatsNew/releases.ts)

## TL;DR

Один абзац: чим випуск цінний для людини, яка вже користується застосунком.

## Items

- **Feature** — <text що співпадає з `items[].text` де `kind: "feature"`>
- **Fix** — ...
- **Improvement** — ...

## Чому

Контекст для команди: який audit-finding / sprint-item / feedback-loop
породив цей реліз. Лінкуй PR-и (`#NNNN`), audit-id-и (`M-XX`,
`8.1.<n>`), sprint-item-и (`S<phase>.<n>`).

## Метрики

- Що ми очікуємо побачити в PostHog 7 днів після реліза.
- Що б показало fail (rollback criterion).
```

## Аналітика

Чотири events через `trackEvent`:

- `whats_new_shown` — `{ id, release_date }`: рядок показано на Головній, раз
  за сесію.
- `whats_new_opened` — `{ id, source: "home" | "settings" }`: аркуш відкрито.
- `whats_new_dismissed` — `{ id, via: "close" }`: аркуш закрито без переходу.
- `whats_new_cta_clicked` — `{ id, href }`: перехід із пункту або кнопки.

До 2026-12-28 `whats_new_shown` означав аркуш, що відкрився сам, тож
порівнювати його через цю дату не можна.

Funnel у PostHog: `whats_new_shown → whats_new_cta_clicked` за 7 днів —
це і є `d7_returning_user_engagement_with_whats_new`. Pre-launch ціль
≥ 30% (PR-18 acceptance per FTUX master tracker §3.3).

## Чому не parsing-from-markdown

1. **Type safety.** TS-запис ловить друкарські помилки у CTA href,
   неправильні `kind`-теги, drift між `id` та порядком сортування —
   compile-time, не runtime.
2. **Bundle size.** Парсинг markdown у браузері = `unified` /
   `remark-parse` (~30 KB gzip) у головному бандлі або lazy-chunk при
   open. Ні те, ні інше не потрібно для 1-2 release-i на квартал.
3. **PostHog payload stability.** Зміна заголовку у markdown НЕ змінює
   PostHog event у production (`title` не входить у payload). Але якщо
   б ми парсили markdown, мовчазне переписування файлу могло б змінити
   `id` (file-stem) → splittened funnels. TS-таблиця — explicit edit.
4. **No SSR coupling.** Vite resolve-ить `releases.ts` як звичайний
   модуль; не треба вирішувати «де парсити, де серіалізувати».

> **Принцип.** Markdown тут — людський changelog (PR description fodder,
> blog post drafts, support FAQ). TS-запис — те, що бачить продукт.
