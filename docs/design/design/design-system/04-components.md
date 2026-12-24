# Design System — Примітиви UI, Focus, A11y та Gestures

> **Last touched:** 2026-12-24 by @claude (Button, Card, SectionHeading, EmptyState, святкування звірено з кодом мови H; попередні рішення в журналі v3.1). **Next review:** 2027-03-24.
> **Status:** Active

Цей документ охоплює UI-примітиви, focus/disabled/loading контракт, правила кодування, міграційні патерни, нові компоненти та хуки, gestures/a11y, та keyboard-first overlays (DropdownMenu, CommandPalette).

Повний index → [`../design-system.md`](../design-system.md).

---

## 5. Примітиви UI

Імпорт:

```ts
import {
  Badge,
  Banner,
  Button,
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
  EmptyState,
  FormField,
  IconButton,
  Icon,
  Input,
  SectionHeading,
  Segmented,
  Select,
  Skeleton,
  Spinner,
  Stat,
  Tabs,
  Textarea,
} from "@shared/components/ui";
```

> **Реєстр примітивів ширший за цей документ.** Барель
> [`@shared/components/ui/index.ts`](../../../../apps/web/src/shared/components/ui/index.ts)
> експортує ~70 компонентів; окремі розділи нижче мають лише ті, у яких є
> нетривіальний контракт. Без розділу тут, але з власними stories і
> докстрінгом у коді: `Avatar`, `Toast` (політика —
> [`toast-policy.md`](../../ui/toast-policy.md)), `ThemeSwitcher`
> ([`03 § 8`](./03-spacing-elevation-theming.md)), `InsightCard`,
> `DataState`, `DataTable`, `DateField` / `TimeField` / `WheelPicker`,
> `Money` / `MoneyInput` / `MaskedAmount` / `AnimatedNumber`, `DeltaChip`,
> `CollapsibleSection`, `PullToRefresh`, `SwipeToAction`, `VirtualList`,
> `CommandPaletteUI` / `KeyboardShortcutsModal`, `SectionErrorBoundary`,
> `SuspenseWithMinDelay`, `StreakFlame`, `VoiceMicButton`, `OptimizedImage`.
> Перед тим як писати «ще одну картку», подивись у барель і в Storybook
> ([`storybook.md`](../storybook.md)).

### Button

Базовий контракт для всіх кнопок. **Канонічний API — дві незалежні осі**,
як у `Badge` (`variant` × `tone`) і `Card` (`module` × `prominence`):

- **`variant`** — гучність / форма: `solid` · `soft` · `outline` · `ghost` · `text`.
- **`tone`** — колірна родина: `neutral` · `finyk` · `fizruk` · `routine` ·
  `nutrition` · `danger` · `success` · `ink`.

Підтримані клітинки (решта мовчки падає в `solid` + `neutral`):

| `variant` | `tone`                                       | Що це                                                                                              |
| --------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `solid`   | `neutral`                                    | Головна дія: заливка чорнилом. Одна на екран, у хабі й модулях                                     |
| `solid`   | `finyk` / `fizruk` / `routine` / `nutrition` | Лише на тинті hero: `-strong` заливка + `text-white` у світлій, tier-400 акцент + чорнило в темній |
| `solid`   | `danger`                                     | Деструктивна CTA із заливкою («Видалити акаунт»)                                                   |
| `solid`   | `ink`                                        | Інвертована near-black primary (v2, `bg-ink-strong`)                                               |
| `soft`    | `finyk` / `fizruk` / `routine` / `nutrition` | Лише на тинті hero: `-soft` фон + `-soft-fg` текст + `-ring/50` межа                               |
| `soft`    | `danger`                                     | Мʼяка деструктивна (soft-заливка + межа) — «Видалити» у рядку                                      |
| `soft`    | `success`                                    | Підтвердження / успіх                                                                              |
| `outline` | `neutral`                                    | Нейтральна кнопка з власною межею: прозорий фон + `border-border-strong`, без тіні                 |
| `outline` | `danger`                                     | Другорядна дія ризику: прозорий фон, нейтральна межа, danger-текст; підтвердження зберігається     |
| `ghost`   | будь-який (ігнорується)                      | Без межі й заливки, `text-muted`; один нейтральний варіант                                         |
| `text`    | будь-який (ігнорується)                      | Тихий третій рівень (v3.1): чорнило 15 / 600, без межі й заливки, зона 44 px, hover `bg-panel`     |

```tsx
<Button variant="solid">Зберегти</Button>                 // головна дія
<Button variant="outline">Скасувати</Button>              // другорядна
<Button variant="text">Показати всі</Button>              // дія в рядку чи заголовку
<Button variant="solid" tone="danger">Видалити</Button>   // остаточне підтвердження
```

**Легасі-імена знято з API.** Плоскі варіанти `primary` /
`secondary` / `danger` / `destructive` / `success` / `finyk…nutrition` /
`*-soft` / `primary-ink` і проп `module=` до 2026-11-22 жили тонкими
аліасами (`@removeBy 2026-12-01`); тепер тип `ButtonVariant` = лише емфаза,
дефолт `solid`, і плоске імʼя не проходить typecheck. У продуктовому коді
`apps/web/src` їх **нуль від 2026-09-16**: codemod PR [#38](https://github.com/zaebal-beep/Sergeant/pull/38)
перевів 255 тегів, а гейт `pnpm lint:ui-canon`
([`scripts/check-ui-canon-ratchet.mjs`](../../../../scripts/check-ui-canon-ratchet.mjs),
бюджет `legacyButton: 0`) лишається страховкою поверх tsc. Читаєш старий код або доку —
ось мапа: `primary` = `solid`+`neutral`, `secondary` = `outline`+`neutral`,
`danger` = `soft`+`danger`, `destructive` = `solid`+`danger`, `success` =
`soft`+`success`, `finyk` = `solid`+`finyk`, `finyk-soft` = `soft`+`finyk`,
`primary-ink` = `solid`+`ink`. Спека хвилі —
[`c-section-consistency-migration.md`](../../../work/specs/c-section-consistency-migration.md),
рецепт для наступних таких хвиль —
[`unify-ui-to-canon.md`](../../../start/instructions/unify-ui-to-canon.md).

- **Sizes**: `xs` (h-8) · `sm` (h-9) · `md` (h-11) · `lg` (h-12) · `xl` (h-14).
  Усі `md+` задовольняють touch-target 44×44; `xs` / `sm` / `iconOnly`
  добирають `min 44×44` лише під `@media (pointer: coarse)`.
- **States**:
  - `loading` — автоматично додає `Spinner`, ставить `aria-busy`.
  - `disabled` — `opacity-50 cursor-not-allowed`, блокує pointer-events.
  - `focus-visible` — `ring-2 ring-focus/45 ring-offset-2` (семантичний
    токен, не `ring-brand-500`; `/45` — єдина канонічна непрозорість, гейт
    `offCanonRingOpacity: 0`).
  - `active:scale-[0.98]` для press feedback.
- **`iconOnly`** — прибирає px-padding і робить квадратну геометрію.
  Альтернатива: `IconButton` (див. нижче).

#### Який варіант брати (знахідка власника 2026-09-15)

Вісь `variant` — це **гучність**, і обирається вона не за смаком, а за тим,
**чи є в кнопки власна межа й чи потрібна вона їй**. Вісь `tone` — окреме
питання «чий це колір», і відповідь на нього майже завжди `neutral`.

| Роль дії                                                  | Клітинка                                                          |
| --------------------------------------------------------- | ----------------------------------------------------------------- |
| Головна дія екрана                                        | `solid` + `neutral`, рівно одна на екран                          |
| Звичайна дія, яка тримає весь рядок блока                 | `outline` + `neutral`                                             |
| Видалення запису                                          | текстом усередині запису, не в рядку списку                       |
| Незворотна дія (видалити акаунт, відключити)              | `outline` + `danger` у блоці · `solid` + `danger` у підтвердженні |
| Скасування / відмова в парі з дією                        | `outline` + `neutral`                                             |
| Дія ВСЕРЕДИНІ вже обмеженої коробки (рядок «лейбл — дія») | `ghost`                                                           |
| Дія в рядку чи заголовку секції: «Показати всі», «Усі»    | `text` (назва = результат, не «Зробити»)                          |
| Іконка без підпису в рядку списку                         | `ghost`                                                           |

**Кольору модуля на кнопках немає** (рішення власника 2026-10-23, спека
[v3.2](../../../work/specs/planning/redesign-v3-2.md), гейт `hueOnButton`).
Рішення 2026-09-15 про модульний тон для головної дії модуля цим знято.
Клітинки з модульним `tone` лишились в API лише для кнопки на тинті hero.

Де саме стоїть дія і коли її не показувати, вирішують
[правила екрана](../screen-rules.md#де-поставити-дію).

**`ghost` не є «стриманим outline».** Це `bg-transparent text-muted` без
бордера: фон секції видно наскрізь, і єдине, що відрізняє таку кнопку від
абзаца поруч, — підпис у `text-muted`, тобто **тихіший за звичайний текст**.
Це працює рівно доти, доки межу дає рамка контейнера, в якому кнопка
стоїть. Дія-блок на всю ширину такої рамки не має і читається як голий
текст на фоні.

Найгірше це видно в парах: «Оновити чеки» (`ghost`) поруч із «Відключити»
(`soft` + `danger`, з фоном і бордером) — рядок читався як ОДНА кнопка і
підпис біля неї. Та сама пара стояла в Monobank-вебхуці та в PWA-секції.

**Скасування теж несе межу — рішення власника 2026-09-15.** Перша редакція
цієї таблиці віддавала тихій половині пари `ghost`, і це розійшлося з
кодом: із 11 кнопок «Скасувати» десять уже були з межею (`outline`), ghost
лишався рівно один. Тобто правило описувало не продукт, а припущення його
автора. Канон вирівняно на факт: сусідство з гучною кнопкою НЕ замінює
власну межу, бо поки погляд не дійшов до сусіда, скасування читається як
підпис. Ghost лишається лише там, де межу дає РАМКА, не сусід.

**Не домальовуй межу руками.** `variant="ghost" className="border border-line"`
— це `outline`, зібраний вручну і гіршою копією: справжній `outline`
відділяється не заливкою (його `bg-panel` навмисно той самий токен, що й
поверхня під ним), а парою `border-border-strong` + `shadow-e1`, яка працює
і на білій картці, і на темній панелі. Деталі — AI-CONTEXT у
[`Button.tsx`](../../../../apps/web/src/shared/components/ui/Button.tsx).

Гейт на секції Налаштувань —
[`settingsActionButtonVariants.test.ts`](../../../../apps/web/src/core/settings/settingsActionButtonVariants.test.ts):
повноширинна `ghost`-кнопка там валить тест із точним `file:line`. Скоуп
навмисно вузький — у футерах аркушів повноширинний `ghost` («Закрити»,
«Скасувати») законний.

### IconButton

Обгортка над `Button` з `iconOnly` і **обов'язковим** `aria-label`.

```tsx
<IconButton aria-label="Відкрити меню" variant="ghost" onClick={openMenu}>
  <Icon name="menu" />
</IconButton>
```

Не використовуй голий `<button>` для іконок — порушиш focus-contract.

### Card

Картка це панель: `bg-panel`, радіус 12, без рамки й тіні. Осі: `prominence` × `tone` × `padding`.

| `prominence` | Коли                                                 |
| ------------ | ---------------------------------------------------- |
| `panel`      | Дефолт: групує список або блок                       |
| `hero`       | Тинт модуля (`tone="finyk"`), одна поверхня на екран |
| `receipt`    | Край і зріз, лише деталь чека Фініка                 |
| `ghost`      | Без фону, коли потрібен лише відступ                 |

`padding`: `none` / `sm` / `md` / `lg` / `xl`. Підкомпоненти: `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter`. Пропів `module`, `variant`, `radius` і варіантів `soft` / `tinted` / `elevated` / `interactive` немає.

```tsx
<Card>…</Card>
<Card prominence="hero" tone="finyk">…</Card>
```

Запис списку це рядок, а не `Card` ([правило 3](../screen-rules.md#правила)).

### ContentGroup / ContentRow — ієрархія змісту

Після редизайну v3 власник обрав поєднання спокійних hairline-списків і
нейтральної групи для повʼязаного стану з діями. Правило працює у web-app,
а не лише в Налаштуваннях:

| Зміст                                                 | Форма                                                                                |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Одна сутність та її стан із діями (інтеграція, сесія) | `ContentGroup variant="bounded"`: одна нейтральна межа; усередині `ContentRow`       |
| Рівноправні пояснення, сервісні дії, дані користувача | `ContentGroup` + `ContentRow`: між рядками hairline, без картки на кожен рядок       |
| Щільні каталоги й списки даних                        | Чинна панель або голий список із hairline; не обводити кожну позицію                 |
| Hero, чарт, чек                                       | Їхні власні форми H; `ContentGroup` не замінює `Card prominence="hero"` чи `receipt` |

Спершу визначити власника підпунктів. Monobank і Сільпо — сусідні
групи одного рівня. Оновлення та відновлення списку операцій належать
Monobank і стоять **усередині його групи**, а не в окремій секції «Сервіс»
поруч із Сільпо. Видалення даних чеків так само лишається всередині Сільпо.
Між різними сутностями — завершена межа групи та 24px до наступної назви;
усередині — підписані рядки й hairline. Одна зовнішня рамка на групу;
вкладений `ContentGroup` може бути лише `plain`, без другої картки.
Для окремої сутності — `as="section"` і accessible name, який збігається
з видимою назвою. Описові підпункти приватності не отримують рамку лише
тому, що стали частиною цієї системи.

Функціональні підгрупи налаштувань (показ сум, вода, автокалібрування,
канали нагадувань, таймер, стан підписки) так само мають одну нейтральну
межу. `SettingsSubGroup variant="bounded"` обʼєднує назву функції й
контролі; `plain` залишається типовим для пояснень або обгортки сутності,
яка вже має свою bounded-групу. Рівні heading відображають вкладеність:
h2 налаштування модуля → h3 функція → h4 підтип, якщо він потрібний.

Великі допоміжні колекції не рендеряться повністю під іншими функціями.
`CollectionManager` показує функцію, короткий опис, кількість і «Керувати»;
повний список відкривається у спільному `Sheet` з пошуком і власною
прокруткою. Категорії/правила Фініка та теги/категорії Рутини використовують
цю саму форму. Обраний тип категорії задає список і тип створення;
чинні межі80/200 показані, але не змінені. Закриття/повторне відкриття
скидає пошук, дії/валідація/undo лишаються доменними. Основні журнали та
каталоги на своїх маршрутах зберігають data-list форми й чинну навігацію.

Заголовок секції малює `SectionHeading` або чинний заголовок екрана.
Фінансові сутності в Плані й Активах мають спільну внутрішню ієрархію: назва та дії, окремий ряд головної суми, потім прогрес і деталі. `FinanceItemHeading` задає цю розкладку без власної поверхні; самостійні записи позначені `article` з видимою назвою як accessible name. Один ліміт містить власну розбивку категорій із вкладеним відступом; борг містить свої погашення та привʼязування операцій. Зовнішня секція обʼєднує заголовок і список в одній нейтральній панелі, підгрупи відділяються hairline. Довгі назви переносяться, дії не змагаються із сумою в одному вузькому рядку. Hero лишається єдиним display-числом екрана.

`ContentGroup` не генерує додаткового рівня heading і не вводить accordion.
Дія ризику — `Button variant="outline" tone="danger"` для другорядного
відключення/очищення; остаточне видалення може бути суцільною кнопкою після
пояснення й підтвердження. Колірні заливки лишаються для станів із реальною
семантикою та для одного hero-тинту на екран, не для декоративного групування.
Усі кнопки зберігають мінімальну touch-ціль 44px; вміст і стан не ховаються
в темній темі.

Перечитування списку без видалення даних має нейтральну кнопку й пояснює,
що історія залишиться. Воно не отримує danger-семантики лише через стару
назву «очистити кеш». Підсумок багатопозиційного фото їжі показує позиції
та їхню суму, а «Змінити позиції» повертає до їхнього редактора. Загальна
назва чи КБЖВ не виглядають полями вводу, якщо зберігаються окремі позиції.

Посилання на згорнутий підрозділ Профілю передає явну router hash-ціль.
`CollapsibleSection` приймає `openSignal` (лічильник або route key), явний
`revealOnMount` для початкової route-цілі й необовʼязковий `onReveal`:
власник внутрішньої прокрутки розкриває ціль, прокручує app host і ставить
фокус без руху всього документа. Повернення звичайної вкладки зберігає
чинне відновлення її позиції.

Стан «згорнуто / розгорнуто» `CollapsibleSection` показує шевроном 16 px
третім сірим праворуч у рядку-заголовку: вправо, коли згорнуто, поворот на
90° при розгортанні (`motion-safe`, 150 мс). Тексту «Розгорнути» /
«Згорнути» немає, стан для скрінрідера несе `aria-expanded` (v3.1, гейт
`textStateLabel`).

У застосунку: інтеграції Monobank/Сільпо й сервісні дії у Налаштуваннях,
пояснення AI/памʼяті там само, сесії у Профілі, каталог можливостей
асистента. У хабі, операціях Фініка, журналі Їжі, звичках Рутини, коморі та
каталозі Фізрука вже є відповідні data-list/hero форми; там не додаються
нові рамки. Native mobile лишається замороженим.

### Input / Textarea / Select

Мова H з v3.1 (PR2, 2026-10-19):

- **Sizes**: `sm` (h-9) · `md` (h-12, 48 px) · `lg` (h-12); радіус 8
  (`rounded-lg`).
- **Variants**: `default` · `filled` · `ghost`.
- **States**: `error` (з `aria-invalid`), `success`, `disabled`.
- Межа 1 px `border-control`, не `border-strong`: `border-strong` дає
  ~1,6:1 проти панелі, а межа поля за WCAG 1.4.11 мусить мати 3:1 (рішення
  власника 2026-10-23, гейт `theme.controlFocus.test.ts`).
- Фокус обводом 2 px чорнилом без зовнішнього кільця:
  `focus-visible:border-text` + `inset-ring-text`; при `error` один набір
  (`inset-ring-danger`), `fieldFocus(error)` у `Input.tsx` обирає його сам,
  бо tailwind-merge не знає групи `inset-ring-*`. `focus-visible:`, а не
  `focus:`, аби pointer-клік не блимав.
- Підпис поля 14 / 500 другим сірим звичайним регістром (`Label` у
  `FormField` бере той самий клас); капс-ярлик лишається лише на тинті hero.
  Гейт `capsFormLabel` = 0, заборона.
- Плейсхолдер третім сірим, помилка 13 px текстом небезпеки під полем.
- **Голих полів немає** (рішення власника 2026-10-23, спека
  [`raw-input-to-primitive.md`](../../../work/specs/planning/raw-input-to-primitive.md)):
  кожне видиме текстове, числове, дата/час-поле й випадний список іде через
  `Input` / `Textarea` / `Select`. Компактне поле в рядку (вага підходу, грами,
  сума частки) - `size="sm"`, ширину задає обгортка (`className` потрапляє на
  саме поле, а обгортка примітива `w-full`). Анти-зум iOS (16 px на сенсорі)
  тримає глобальне правило `base.css`, перебивати шрифт `!` не треба. Винятки
  в `RAW_INPUT_ALLOWLIST` храповика (чат із Сержантом, рядки пошуку, прихований
  PIN) беруть з примітива межу `border-control` і фокус `fieldFocus`. Гейт
  `rawInput` = 0, заборона.

### ChoiceGroup / ChoiceCheckbox — мова станів «обрано»

`apps/web/src/shared/components/ui/Choice.tsx`, v3.1 PR2 (2026-10-19),
мультивибір PR4 (2026-10-20). Один прийом для «обрано» в усіх виборах форм;
вісім локальних копій стилю (`choiceClasses`, `RadioList`,
`FizrukChoiceList`, `RoutineChoiceList`, …) видалено в PR3-PR5. Нативні
`type="radio"` / `type="checkbox"` у TSX заборонені храповиком
(`nativeChoice`, allowlist: сам `Choice.tsx` і `Switch.tsx`).

- **Обране** = заливка чорнилом (`bg-text text-bg`; у темній токени
  перевертаються самі), **необране** = панель `bg-panel` із текстом
  чорнилом, без рамки (redesign v3.2, позиція 04: рамка лише на полях
  вводу й позначці `ChoiceCheckbox`). Те саме для плиток поза
  `ChoiceGroup`: дні `DateScrubber`, категорії `CategoryPickerField`. Без
  тіні, без hue модуля в обох темах (рішення власника 2026-10-18). Текст
  «Обрано» не пишеться, стан несе `aria-checked`.
- **`tiles`** — плитки в ряд або сітку (сітку задає `className` групи,
  `grid grid-cols-3`), коли опцій до 6 і підписи короткі; радіус 8,
  `size="sm"` (швидкі суми, шкали 1-5) радіус 6. **`rows`** — рядки на
  hairline, обраний рядок заливається на всю ширину з радіусом 8, коли
  опцій більше або підписи довгі (7 опцій «N разів на тиждень» — рядки).
  Довгі слова в плитках: менше колонок, не менший кегль.
- **Одиничний вибір**: `radiogroup` + `radio`, одна зупинка Tab, стрілки по
  колу з пропуском вимкнених, Home / End. **`multiple`**: `group` +
  `checkbox`, кожна опція своя зупинка Tab, Space перемикає; плитка
  заливається чорнилом, а **рядок мультивибору заливає позначку 20 px
  (`ChoiceCheckbox`), не весь рядок**: позначено зазвичай усе, і рядок несе
  кількість чи заміну (рішення власника 2026-10-23). `ChoiceCheckbox` стоїть у
  названій групі (`role="group"` з `aria-label` / `aria-labelledby`), імʼя
  бере з підпису, підказку через `aria-describedby`; hover `bg-panelHi`, бо на
  панелі `bg-panel` зливається.
- `ariaDescribedBy` на групі описує шкалу («погано / добре»).
- **Зняття вибору**: колбек `onDeselect` (повторний тап по обраній опції знімає
  вибір) для шкал, де оцінку можна прибрати: енергія й настрій на сторінці
  «Тіло» Фізрука. Окремий колбек, а не `onChange(null)`: тип `onChange`
  лишається `(value: V) => void` в усіх інших викликах. Рішення власника
  2026-10-23; остання локальна копія стилю вибору (`ScoreButton`) видалена.

**Що є вибором, а що ні** (рішення власника 2026-10-23, за значенням форми):

| Контрол        | Коли                                                                                                                             | Стан                     |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `ChoiceGroup`  | Результат тапу стає значенням запису чи налаштування: тип операції, темп норми, шкала самопочуття, теги звички, рахунок, одиниця | `aria-checked`, чорнило  |
| `Segmented`    | Вкладки й фільтри одного списку: період, джерело, підвкладки                                                                     | `aria-selected`, чорнило |
| `aria-pressed` | Дія-тумблер на одному обʼєкті: «куплено» в списку покупок, день у тижневому графіку, «Нове місце»                                | `aria-pressed`, чорнило  |
| `Switch`       | Увімкнено / вимкнено для налаштування                                                                                            | `role="switch"`          |

Показ стану в усіх чотирьох один: чорнило. Міграції `aria-pressed` на
`ChoiceGroup` не планується; новий код обирає контрол за рядком вище, а не
за найближчим сусідом.

### Badge

- **Variants**: `neutral` · `accent` · `success` · `warning` · `danger` ·
  `info` + модульні.
- **Tones**: `soft` (фон + колір + border) · `solid` (заливка) · `outline`.
- Бейдж несе статус, який інакше не видно. Бейдж над заголовком чи для прикраси не став.
- **Sizes**: `xs` / `sm` / `md`. Опційно `dot` (кольорова крапка-статус).

### Stat

Пара «мітка + значення» з опційним субтитром та іконкою.

- **Tones**: `default` · `success` · `warning` · `danger` + модульні.
- **Sizes**: `sm` · `md` · `lg`.
- Вирівнювання: `left` / `center` / `right`.
- Цифри автоматично отримують `tabular-nums`.

### Tabs / Segmented

- `Tabs` — верхній роутер секцій. Tones: `underline` (мінімал) / `pill`
  (м'який таб). Акценти підхоплюються з модуля (`brand`/`finyk`/…).
- `Segmented` — перемикач з 2-4 опціями (напр. період «день/тиждень/місяць»).

Обидва примітиви мають повну клавіатурну навігацію: ArrowLeft/Right,
Home/End, `role="tablist"`.

> **`role="tablist"` — це зобовʼязання, не оформлення.** Скрінрідер
> оголошує «вкладка 2 з 4» і тим самим каже людині, що між вкладками
> ходять стрілками. Роль без стрілок — обіцянка, яку інтерфейс не виконує.
>
> Аудит 2026-09-13 (PR-C5) знайшов **чотири** таких місця при трьох робочих
> реалізаціях патерну — тобто логіка лежала поруч, її просто щоразу писали
> заново. Найдорожчий випадок, `ModuleSwitcher`: roving tabindex БЕЗ
> стрілок робив неактивні модулі недосяжними з клавіатури взагалі (Tab
> пропускає, стрілки не працюють).
>
> **Пишеш ряд вкладок — бери `Tabs`, `Segmented` чи `ModuleBottomNav`.**
> Усі три мають ArrowLeft/Right, Home/End і roving tabindex. Контракт
> «роль ↔ поведінка» тримає `tablistKeyboardContract.test.ts`: новий файл із
> `role="tablist"` має бути канонічним контролом або довести власну клавіатурну
> машинерію тестом.
>
> **Активація: `auto` чи `manual`.** За замовчуванням стрілка переносить
> фокус І активує вкладку (`click()`). Якщо активація має побічний ефект
> (навігація, камера, файловий піккер), стрілки/Home/End мають лише
> переносити фокус, а вкладку вибирають Enter/Space (WCAG 3.2.1 On Focus). Цю поведінку тримає
> сам контрол разом із тестом.
>
> Роль можна й НЕ брати — це нормальний вибір для смужки фільтрів, яка
> вкладками не є. Так уже зроблено у `BodyAtlasSegGroup` і
> `PantrySourceTabs`, обидва з коментарем чому.

### SectionHeading

Єдиний стиль заголовків і ярликів секцій, без капсу. Праворуч опційно `meta` (лічильник) або `action`.

```tsx
<SectionHeading size="lg" as="h2" action={<Button variant="text">Усі</Button>}>
  Нещодавні витрати
</SectionHeading>
```

| `size` | Вигляд                                              | Коли                |
| ------ | --------------------------------------------------- | ------------------- |
| `xs`   | 14 / 600 третім сірим                               | Ярлик у шапці блока |
| `md`   | 14 / 600 чорнилом                                   | Заголовок групи     |
| `lg`   | 20 / 700; з `variant="muted"` 16 / 700 другим сірим | Заголовок секції    |
| `xl`   | 26 / 700                                            | Заголовок екрана    |

Модульні `variant` лишились в API для наявних місць і малюють нейтральний сірий. У новому коді їх не передавай. Капс-оверлайн дозволений лише на тинті hero (гейт `overlineOutsideHero`).

### Tooltip

Доступний замінник native `title="..."` (який не читається скрін-рідерами і
не дотискається з клавіатури). Хінт для контролів, у яких іконка/коротка
лейба не дає повного контексту: «зберегти», «синхронізувати»,
«дізнатися більше».

```tsx
import { Tooltip } from "@shared/components/ui";

<Tooltip content="Зберегти зміни (Ctrl+S)" placement="top">
  <Button variant="solid" tone="neutral" iconOnly aria-label="Зберегти">
    <Icon name="save" />
  </Button>
</Tooltip>;
```

**Контракт:**

- **Тригер** — рівно один React-елемент. Має форвардити
  `onMouseEnter` / `onMouseLeave` / `onFocus` / `onBlur` /
  `aria-describedby` (Sergeant `Button` / `IconButton` / `Badge` — ок).
- **Розкривається** на `mouseenter` АБО `focus-visible` після
  `openDelay` (typ. 150 мс).
- **Закривається** на `mouseleave` / `focusout` / `Escape` / outside-click.
- **`role="tooltip"`** на панелі, `aria-describedby` — на тригері (автоматично).
- **`size`** — `sm` (дефолт, compact caption) або `md` (multi-line copy).
- **`placement`** — 12-точкова решітка:
  `top|right|bottom|left` + `*-start|*-end`. Legacy-аліаси
  (`top-center`, …) теж приймаються — нормалізуються всередині.
- **Portaled to `document.body`** — панель не клипається transformed /
  `overflow: hidden`-ancestor-ами (containing-block-фікс; той самий мотив, що
  в Modal — PR #2227).
- **`motion-safe:animate-fade-in`** — реагує на `prefers-reduced-motion: reduce`.
- **Toggle off:** `disabled` — тригер далі рендериться, але tooltip
  ніколи не з'являється.

**Do:**

- Використовуй для icon-only кнопок без візуальної лейби.
- Тримай copy ≤ 1–2 рядки в `sm`; для довшого пояснення — `size="md"`.

**Don't:**

- Не клади інтерактивний контент (кнопки, лінки) у tooltip — це не
  модал. Для інтерактиву потрібен `Popover`.
- Не дублюй native `title="..."` — призводить до подвійних спливаючих хінтів.
- Не привʼязуй критично-важливу інфу лише до tooltip — користувачі
  на тач-пристроях можуть не побачити hover-стан.

### Popover

Click-driven floating-surface для меню, фільтрів, info-карток і форм-у-
попапі. На мобільному (< md) — використовуй `Sheet` замість Popover-а.

```tsx
import { Popover, PopoverItem, PopoverDivider } from "@shared/components/ui";

// Меню дій
<Popover trigger={<Button>Опції</Button>}>
  <PopoverItem onClick={onEdit}>Редагувати</PopoverItem>
  <PopoverDivider />
  <PopoverItem destructive onClick={onDelete}>
    Видалити
  </PopoverItem>
</Popover>;

// Форма-в-попапі — header + body + footer слоти
<Popover
  trigger={<Button>Фільтри</Button>}
  header="Фільтри транзакцій"
  footer={<ActionButtons />}
>
  <FilterForm />
</Popover>;
```

**Контракт:**

- **Click-toggle** на тригер; ESC + outside-click + Tab-trap, коли відкритий.
  Focus повертається на тригер при закритті (`useDialogFocusTrap`).
- **ARIA**: `aria-haspopup="true"`, `aria-expanded`, `aria-controls` на
  тригер-обгортці; коли передаєш `header` — додатково `aria-labelledby`
  на панель + автоматичний `role="dialog"` (інакше `role="menu"` для
  класичних item-меню).
- **Portaled to `document.body`** — той самий containing-block-фікс, що й
  у Tooltip / Modal.
- **`placement`** — та сама 12-точкова решітка (`top|right|bottom|left`
  - `*-start|*-end`). Дефолт — `bottom-start`.
- **Слоти**: `header` (string | JSX) і `footer` (JSX) додають візуальні
  розділювачі + padding; без них panel — компактна menu-смуга з `py-1.5`.
- **Sub-components**: `PopoverItem` (`role="menuitem"` + arrow-нав з parent)
  і `PopoverDivider` (`<hr>`).
- **Controlled mode**: `open` + `onOpenChange` (як на формі-в-попапі, де
  треба «Apply → закрити»).
- **`motion-safe:animate-fade-in`** на панелі.

**Keyboard:**

| Клавіша           | Дія                                                       |
| ----------------- | --------------------------------------------------------- |
| `Enter` / `Space` | Toggle на тригері                                         |
| `Tab`             | Cycle всередині панелі (focus-trap)                       |
| `ArrowDown / Up`  | Roving focus між `PopoverItem`-ами (тільки `role="menu"`) |
| `Home / End`      | Перший / останній item у menu-режимі                      |
| `Escape`          | Закрити панель + повернути фокус на тригер                |

**Do:**

- Використовуй для меню дій з 3-7 опцій, info-карток, фільтрів і легких
  форм (1-3 поля).
- Для меню — `PopoverItem` + `PopoverDivider` (підхоплять стрілкову
  навігацію + `role="menuitem"`).
- Для info-card / form — `header` / `footer` слоти; роль панелі автоматично
  перейде у `"dialog"`.

**Don't:**

- Не клади важкі форми (> 4-5 полів) — це Sheet/Modal.
- Не вкладай `Popover` всередину `Popover` без сильного юзкейса — кілька
  трапів конфліктують.
- Не запихай destructive multi-step дії — попап може закритися outside-click-ом
  до підтвердження. Для destructive → `ConfirmDialog`.

### EmptyState

Факт і одна дія, без іконки, ілюстрації й модульного кольору (redesign v3.2, позиція 17). Коли який рівень брати і як писати текст: [`empty-states.md`](../empty-states.md).

- `title` це факт. `description` у `sm` / `md` чує лише скрінрідер, доки не передано `showDescription`; у `lg` опис видно.
- `primaryAction` одна. У `sm` / `md` кнопка сама знижується до `outline`, бо суцільна на екрані вже є.
- `secondaryAction` і `tertiaryLink` потрібні сторінкам помилок.
- `hint` чує лише скрінрідер.

| `size` | Коли                                        |
| ------ | ------------------------------------------- |
| `sm`   | Порожня секція чи результат пошуку          |
| `md`   | Порожня вкладка, дефолт                     |
| `lg`   | Сторінки 404, 500 і офлайн (`core/errors/`) |

```tsx
<EmptyState
  size="sm"
  title="Операцій немає"
  primaryAction={<Button onClick={openAdd}>Додати витрату</Button>}
/>
```

Помилка описує стан системи і дає шлях далі: «Сторінку не знайдено», кнопка «На головну». Людину не звинувачує.

### Spinner

Канонічний індикатор завантаження (4 розміри). Використовується всередині
`Button loading`, інлайн-фетчі, skeleton overlay.

### Switch

Token-styled iOS-style pill-тогл. `<button role="switch">` з повним
WAI-ARIA-контрактом: `aria-checked` відбиває стан, `aria-labelledby` /
`aria-describedby` відсилають на видиму мітку та опис,
`focus-visible:ring-2 ring-brand-500/45` (дизайн-конвенція).

- **Sizes**: `sm` 36×20 · `md` 44×26 (дефолт — мінімум-touch-target).
- **States**: `disabled`, `error` (додає `aria-invalid` + danger ring).
- **Controlled**: `checked` + `onChange`. **Uncontrolled**: `defaultChecked`.
- **Keyboard**: Space / Enter (native button), додатково ArrowLeft / ArrowRight
  за патерном WAI-ARIA Switch.
- **A11y**: зміна стану викликає `hapticTap()` + screen-reader announce
  `{label} увімкнено / вимкнено` (override через `announceText`).

```tsx
<Switch
  size="md"
  checked={pushOn}
  onChange={setPushOn}
  label="Push-сповіщення"
  description="Надсилати нагадування про звички"
/>
```

### Slider

Token-styled слайдер з власними тумбами `role="slider"`. Підтримує
single-значення та range (дві тумби), тіки, валю-tooltip при drag/focus,
вертикальну орієнтацію (опційно).

- **Sizes**: `sm` (трек 4 px) · `md` (6 px).
- **Orientation**: `horizontal` (дефолт) / `vertical` (знизу вгору).
- **Keyboard** (кожна тумба):
  - `→` / `↑` — +1 step, `←` / `↓` — −1 step
  - `Shift` + арров — ×10 step
  - `PageUp` / `PageDown` — ±10 % діапазону
  - `Home` / `End` — min / max
- **Range**: дві тумби; значення не можуть перехрещуватися (вбудований
  clamp).
- **Drag**: pointer capture на track — працює з мишею/тачем/stylus.
- **A11y**: `aria-valuemin/max/now`, `aria-valuetext`, `aria-orientation`,
  звуження range через динамічний `aria-valuemax`/`aria-valuemin` на
  сусідній тумбі.

```tsx
<Slider
  aria-label="Гучність"
  value={volume}
  onChange={setVolume}
  ticks={[0, 25, 50, 75, 100]}
  showTooltip
  formatValue={(n) => `${n}%`}
/>
```

### ProgressBar

Лінійний індикатор прогресу. Determinate та indeterminate. Цвітові
філли — `*-strong` компаньйони (дизайн-конвенція) для білого внутрішнього
тексту.

- **Sizes**: `xs` 2 px · `sm` 6 px · `md` 8 px · `lg` 12 px (h-1/1.5/2/3).
- **Variants**: `brand` / `success` / `warning` / `danger`.
- **Indeterminate**: обмежений бар летає треком (1.4 s loop). Під
  `prefers-reduced-motion: reduce` фол-бек на повноширокий
  `pulse-soft` (WCAG 2.3.3).
- **A11y**: `role="progressbar"` + `aria-valuenow/max/min`, `aria-busy`
  коли indeterminate. Опційний inner-label (`labelPlacement="inside"`) або
  outside.

```tsx
<ProgressBar value={65} size="lg" variant="success" label="65%" />
<ProgressBar indeterminate aria-label="Синхронізація" />
```

### Skeleton

Плейсхолдери завантаження. Стандартна анімація — `motion-safe:animate-pulse`;
режим `shimmer` — token-driven `motion-safe:animate-shimmer`. Під
`prefers-reduced-motion: reduce` обидва режими колапсяться до
статичного muted-блоку.

- **Variants** (`variant` props або окремі компоненти):
  - `rect` (дефолт) — гнучкий блок; розмір через `className`.
  - `text` (`<SkeletonText lines={N} />`) — багаторядковий текст з
    детерміновано варіативними ширинами (останній рядок коротший).
  - `avatar` (`<SkeletonAvatar />`) — круг.
  - `card` (`<SkeletonCardBlock />`) — повна картка з avatar +
    назва/субтитр + три рядки тексту.
- **Shape-aware variants** (`SkeletonTransactionRow`, `SkeletonHabitRow`,
  `SkeletonWorkoutSet`, `SkeletonMealCard`) — для відповідних модулів;
  див. «Скелети» в § Мотион.

```tsx
<SkeletonText lines={4} shimmer />
<SkeletonAvatar className="w-12 h-12" />
<SkeletonCardBlock />
```

---

## 6. Focus, disabled, loading — єдиний контракт

| Стан             | Поведінка                                                                                                                                                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `:focus-visible` | `ring-2 ring-focus/45 ring-offset-2 ring-offset-bg` на кнопках; примітиви `Input` / `Textarea` / `Select` — межа `border-text` + `inset-ring-text` без зовнішнього кільця, при помилці `inset-ring-danger` (§ Input, v3.1) |
| `:disabled`      | `opacity-50`, `cursor-not-allowed`, `pointer-events-none`                                                                                                                                                                  |
| `loading`        | Показує `Spinner`, встановлює `aria-busy="true"`, disables pointer events                                                                                                                                                  |
| `:active`        | `active:scale-[0.98]` для прес-feedback                                                                                                                                                                                    |
| `:hover`         | Тільки там, де `hover:` реально працює (не-touch); зсуву, збільшення й тіні на hover немає                                                                                                                                 |

### 6.1 Semantic A11y / states tokens (Wave 2, 2026-05-13)

Migrated all primitives (`Button`, `Input`, `Select`, `Tabs`, `Switch`,
`Sheet`, `EmptyState`, `ModuleBottomNav`, `SkipLink`, `InputDialog`) +
high-traffic shell (Hub headers, search, onboarding, auth) від raw
`brand-500` / `primary` на семантичні a11y-токени. Це розв'язує бренд-палітру
від ролі (focus / selection / caret / scrollbar / divider) — оновлення
бренду не ламає a11y-контракт.

| Token (CSS-var)             | Tailwind utility(s)                      | Роль                                                   |
| --------------------------- | ---------------------------------------- | ------------------------------------------------------ |
| `--c-ring`                  | `ring-focus`, `bg-focus`, `text-focus`   | Канонічний клавіатурний focus ring (45% альфа default) |
| `--c-ring-strong`           | `ring-focus-strong`, `bg-focus-strong`   | Солід focus для busy surfaces / hero карток            |
| `--c-ring-offset`           | `ring-offset-focus-offset`               | Background-offset для ring-пари (рідко явно)           |
| `--c-selection-bg` / `-fg`  | `bg-selection`, `text-selection-fg`      | `::selection` / `::-moz-selection` wash                |
| `--c-caret`                 | `caret-brand` (спеціальний utility)      | Текстовий курсор в input/textarea                      |
| `--c-scrollbar-thumb`       | `bg-scrollbar-thumb`                     | Default thumb (global scrollbar)                       |
| `--c-scrollbar-thumb-hover` | `bg-scrollbar-thumb-hover`               | Hover-стейт thumb                                      |
| `--c-scrollbar-track`       | `bg-scrollbar-track`                     | Опційно видимий track — default трансперентний         |
| `--c-divider-weak`          | `border-divider-weak`, `bg-divider-weak` | Hairline між рядками у списку                          |
| `--c-divider`               | `border-divider`, `bg-divider`           | Стандартний дільник усередині картки                   |
| `--c-divider-strong`        | `border-divider-strong`                  | Дільник між великими секціями (header → content)       |

#### Canonical focus pattern

```tsx
// Стандартна кнопка / link / iconbutton (дизайн-конвенція)
className =
  "focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/45 focus-visible:ring-offset-2 focus-visible:ring-offset-bg";

// Інпут. Примітив `Input` несе фокус сам і з v3.1 інакше: межа
// `focus-visible:border-text` + `inset-ring-text`, без кільця (§ Input).
// Для сирого <input> поза примітивом — утиліта `.input-focus`
// (utilities.css), єдине законне місце з `/30`: кільце БЕЗ офсету — інша
// роль, тому храповик `offCanonRingOpacity` CSS не сканує.
className = "input-focus caret-brand";

// Hero / busy surface — solid ring для extra-punch
className =
  "focus-visible:ring-2 focus-visible:ring-focus-strong focus-visible:ring-offset-2 focus-visible:ring-offset-bg";
```

#### Module-accent focus exceptions (дизайн-конвенція)

Tabs/SubTabs з module variant (`finyk`, `fizruk`, `routine`, `nutrition`)
зберігають модульний ring (`ring-finyk/45` і т.д.), щоб focus
підсилював module identity. Це єдиний виявлений виняток; brand variant
вже на `ring-focus`.

#### Do / Don't

```tsx
// ❌ Раніше (raw палітра, ламається при ребренді)
<button className="focus-visible:ring-2 focus-visible:ring-brand-500/45">

// ✅ Тепер (семантичний a11y-токен)
<button className="focus-visible:ring-2 focus-visible:ring-focus/45">

// ❌ Чистий `focus:` кольоровий (дизайн-конвенція — tokens + review, ex-Hard Rule #14, retired ADR-0081)
<button className="focus:ring-2 focus:ring-emerald-500">

// ❌ Кольоровий ринг на своєму colour-family без module-context
<button className="focus-visible:ring-violet-500">

// ❌ Hex в className (дизайн-конвенція)
<hr className="border-[#ebe4da]" />

// ✅ Семантичний divider
<hr className="border-divider" />
```

#### Contrast / WCAG notes

- Кільце фокусу бере суцільний `--c-focus-solid`, ≥ 3:1 проти кожної поверхні в обох темах (WCAG 1.4.11, гейт `theme.controlFocus.test.ts`).
- `--c-divider-weak` — явно нижче 3:1 проти panel; використовувати
  тільки як hairline (не єдиний індикатор розмежування).

#### Showcase

[`DesignShowcase`](../../../../apps/web/src/core/DesignShowcase/index.tsx) — розділ
«A11y / States» (link `#a11y`): focus rings в 4 variants, selection wash
на боді і в код-блоці, caret demo, global scrollbar + `custom-scrollbar`
варіант, divider trio, token cheat-sheet.

---

## 10. Coding rules

- `pnpm lint:imports` блокує імпорт `./components/ui/*` всередині
  модулів — використовуй `@shared/components/ui`.
- `eslint no-restricted-syntax` блокує retired-палітри `forest-*` і
  `accent-NNN` (табличні варіанти). Використовуй `accent`, `brand-500`,
  `fizruk`, `routine`, `nutrition`, `finyk`.
- Не створюй кастомних кнопок і карток поза `@shared/components/ui`.
  Якщо потрібен новий паттерн — додай варіант у примітив, а не пиши
  inline `<button className="h-11 px-5 bg-teal-500 text-white ...">`.
- Не пиши hex-кольори в `className`. Додай CSS-змінну + Tailwind alias.
- Hover-ефекти не повинні ламати touch-скрол; завжди враховуй
  `@media (hover: hover)` або використовуй `active:` для touch.

---

## 11. Міграційні патерни

Правиш наявний екран і бачиш ліворуч, заміни на праворуч:

| Знайди                                               | Заміни на                     |
| ---------------------------------------------------- | ----------------------------- |
| Капс-ярлик `uppercase tracking-*` поза hero          | `<SectionHeading size="xs">`  |
| `<button className="h-9 w-9 rounded-full ...">`      | `<IconButton aria-label="…">` |
| `bg-white dark:bg-stone-900 border border-stone-200` | `bg-panel` без рамки          |
| Рядки списку, кожен у `Card`                         | Рядки з лінією в одній панелі |
| Червона чи жовта рамка навколо попередження          | Текст статусу без рамки       |
| Ad-hoc `<svg className="animate-spin ...">`          | `<Spinner size="sm" />`       |
| `text-gray-500` / `text-stone-500`                   | `text-muted`                  |
| `focus:ring-*`                                       | `focus-visible:ring-*`        |

---

## 12. Нові компоненти (2026-04)

### CelebrationModal

Модалка лише для рідкісної віхи: перший запис, досягнута ціль накопичення. Звичайне збереження підтверджує тост, позначка звички показує стан сама.

- Текст називає факт із числом: «Ціль досягнуто: 20 000 ₴». Похвали характеру, окликів і емодзі немає (рішення власника 2026-09-23).
- Конфеті не супроводжує щоденну дію.
- Фокус-трап, Escape і `prefers-reduced-motion` підтримано.

### ModulePageLoader

Module-specific skeleton loader для lazy-loaded modules.

```tsx
import { ModulePageLoader } from "@shared/components/ui/ModulePageLoader";

<Suspense fallback={<ModulePageLoader module="finyk" />}>
  <FinykApp />
</Suspense>;
```

**Modules:** `finyk` | `fizruk` | `routine` | `nutrition`
Показує релевантні skeleton елементи для кожного модуля.

### PullToRefreshIndicator

Native-like pull-to-refresh для PWA.

```tsx
import { usePullToRefresh } from "@shared/hooks/usePullToRefresh";

// Хук повертає стан (`isPulling` / `isRefreshing` / `pullDistance` /
// `pullProgress` / `canRefresh`), індикатор — окремий компонент.
const state = usePullToRefresh({
  onRefresh: async () => {
    await refetch();
  },
  scrollRef,
});

<PullToRefreshIndicator state={state} />;
```

---

## 13. Нові хуки (2026-04)

### useFocusTrap

Accessibility focus trap для модалів.

```tsx
const modalRef = useFocusTrap<HTMLDivElement>(isOpen, onClose);
<div ref={modalRef}>...</div>;
```

---

## 16. Gestures & a11y (2026-04, batch 3)

Третій batch UX-покращень додав три горизонтальні примітиви: dismiss-by-drag для
overlay-ів, headless-сповіщення для скрін-рідерів, і live-feedback для tab-swipe.

### Sheet — swipe-to-dismiss

`Sheet` (bottom sheet) і `ConfirmDialog` (модалка) тепер закриваються
свайпом униз. Жест прив'язаний до **handle pill + header** (Sheet) або до
всього контейнера (ConfirmDialog), щоб не конфліктувати зі скролом /
текстовими інпутами в body.

- Поріг: `80px` (`useSwipeToDismiss` default).
- Snap-back: `200ms cubic-bezier(0.32, 0.72, 0, 1)` через `translate3d`.
- Coercion: на `ConfirmDialog` dismiss = "cancel" (не "confirm").

Жест працює і на тач-скрінах, і на трекпадах через **Pointer Events** з
`setPointerCapture`. Зворотну сумісність із кнопкою `×` / Escape
збережено.

### ModuleSettingsDrawer — swipe-right-to-dismiss

`ModuleSettingsDrawer` (правий side-drawer) використовує той самий хук
з `direction: "right"`. Жест прив'язаний **тільки до header** —
налаштування в body часто містять інпути / списки, які не мають
"крастися" вбік під час скролу.

### `useSwipeToDismiss` — спільний headless хук

```tsx
import { useSwipeToDismiss } from "@shared/hooks";

const swipe = useSwipeToDismiss({
  threshold: 80, // default 80px
  direction: "down", // "down" | "right"
  overshootResistance: 1, // 1 = no resistance, >1 = rubber-band
  enabled: open,
  onDismiss: onClose,
});

return (
  <div
    {...swipe.bind}
    style={{
      // Consumer reapplies the same axis it passed in options.
      transform: `translate3d(0, ${swipe.dragOffset}px, 0)`,
      transition: swipe.dragging
        ? "none"
        : "transform 200ms cubic-bezier(0.32, 0.72, 0, 1)",
    }}
  />
);
```

**Контракт:**

| Поле         | Тип                                      | Призначення                               |
| ------------ | ---------------------------------------- | ----------------------------------------- |
| `bind`       | `{ onPointerDown / Move / Up / Cancel }` | Розпаковуй у елемент-ручку через `{...}`  |
| `dragOffset` | `number` (≥ 0)                           | Поточний offset уздовж осі для transform  |
| `dragging`   | `boolean`                                | true в момент drag — вимикай `transition` |

**Не біндь жест на body зі скролом / інпутами** — handle/header only,
інакше pointer events перехоплюються до scroll-у.

### `ScreenReaderAnnouncerProvider` + `useAnnounce`

Глобальний headless-об'явник, змонтований **в `App.tsx` над
`ApiClientProvider` / `AuthProvider`**, рендерить два невидимі
`aria-live` регіони (`polite` + `assertive`). `useAnnounce()`
повертає імперативний `announce(message, options?)`, який AT
(NVDA / JAWS / VoiceOver / TalkBack) озвучить у наступному циклі.

```tsx
import { useAnnounce } from "@shared/components/ui";

const { announce } = useAnnounce();

// Polite — для нейтральних подій
announce("Тренування збережено.");

// Assertive — для помилок / критичних змін
announce("Не вдалось зберегти. Спробуй ще раз.", { assertive: true });
```

Викликай `announce()`:

- При відкритті будь-якого `Sheet` (озвучує `title`).
- При тоглі `Switch` (через проп `announceText`, див. нижче).
- При завершенні мутації, яку користувач ініціював, але результат не
  показує одразу візуально (workout finish, save settings, …).

**Не дублюй `aria-live`** на сторінках — провайдер уже один на весь
застосунок. Це особливо важливо для мобільних read-режимів, де AT
читають кожен live-регіон окремо.

### `Switch` — `announceText`

```tsx
<Switch
  checked={pushOn}
  onChange={setPushOn}
  label="Push-сповіщення"
  announceText={(checked) =>
    checked ? "Push-сповіщення увімкнено" : "Push-сповіщення вимкнено"
  }
/>
```

Якщо `announceText` не передано і `label` задано — `Switch` все одно
озвучить дефолтне `"{label} увімкнено / вимкнено"`. Без `label` — нічого
не озвучується. Щоб явно придушити озвучення при заданому `label`,
передай `() => ""`. Колбек отримує **новий** стан після toggle.

### `useSwipeNavigation` — shared swipe-between-tabs hook

Спільний хук для горизонтального свайпу між табами модульних шеллів
(Фінік / Фізрук / Рутина / Харчування).

```ts
import { useSwipeNavigation } from "@shared/hooks/useSwipeNavigation";

const swipe = useSwipeNavigation({
  onSwipeLeft: goToNextTab,   // ← next tab
  onSwipeRight: goToPrevTab,  // ← previous tab
  atStart: activeIndex === 0,
  atEnd: activeIndex === tabs.length - 1,
  enabled: !isModalOpen,
});

// Wire handlers to the page wrapper:
<div
  onTouchStart={swipe.onTouchStart}
  onTouchMove={swipe.onTouchMove}
  onTouchEnd={swipe.onTouchEnd}
  style={{ transform: `translate3d(${swipe.dragDx * 0.45}px, 0, 0)` }}
>
```

**Відмова від свайпу:** Додай `data-no-swipe` до будь-якого
горизонтально-прокрутного елементу, щоб він не перехоплював жест
(фільтр-стрічки, каруселі тощо). Елементи з `overflow-x: auto|scroll`
автоматично виключаються.

**Visual feedback (Finyk pattern):**

- **Live drag follow** — page wrapper рухається разом із пальцем
  (`translate3d(dx * 0.45, 0, 0)`) для тактильного відгуку.
- **Top progress bar** — тонка `bg-{module}` смужка згори, що
  заповнюється до threshold (`swipe.dragDx / threshold * 100%`).

---

## 18. DropdownMenu та Command Palette (2026-05, Track 5)

Дві keyboard-first примітиви, які витягують продукт зі стану «це просто
вебсайт». DropdownMenu — для контекстних дій на конкретному елементі;
Command Palette — глобальний ⌘K / Ctrl+K surface для cross-cutting
команд (навігація, налаштування, темa, AI).

### 18.1 DropdownMenu

```tsx
import { DropdownMenu, Icon, Button } from "@shared/components/ui";
import type { DropdownMenuEntry } from "@shared/components/ui";

const items: DropdownMenuEntry[] = [
  { type: "label", label: "Профіль" },
  {
    type: "item",
    id: "edit",
    label: "Редагувати",
    icon: <Icon name="edit" />,
    shortcut: "⌘ E",
  },
  {
    type: "item",
    id: "share",
    label: "Поділитись",
    description: "Згенерувати посилання",
  },
  { type: "separator" },
  {
    type: "submenu",
    id: "more",
    label: "Більше",
    items: [
      { type: "item", id: "archive", label: "Архівувати" },
      { type: "item", id: "delete", label: "Видалити", destructive: true },
    ],
  },
];

<DropdownMenu
  ariaLabel="Дії з елементом"
  items={items}
  trigger={
    <Button variant="outline" tone="neutral">
      Меню <Icon name="chevron-down" />
    </Button>
  }
/>;
```

**Entry types:** `item` · `submenu` · `separator` · `label`.

**Клавіатурна навігація:**

| Клавіша                 | Дія                                                 |
| ----------------------- | --------------------------------------------------- |
| `ArrowDown` / `ArrowUp` | Перейти на наступний / попередній item (wrap).      |
| `Home` / `End`          | Перший / останній focusable item.                   |
| `Enter` / `Space`       | Активувати item або відкрити підменю.               |
| `ArrowRight`            | Відкрити підменю (на submenu-row).                  |
| `ArrowLeft`             | Закрити підменю.                                    |
| `Escape`                | Закрити меню, фокус повертається на trigger.        |
| `Tab`                   | Закрити меню, природна tab-навігація продовжується. |
| `a…z` / `0…9`           | Type-ahead (буфер очищується через 500 мс).         |

**ARIA:** `aria-haspopup="menu"` + `aria-expanded` на trigger;
`role="menu"` на панелі; `role="menuitem"` + `aria-disabled` на рядках;
підменю — `aria-haspopup="menu"` + `aria-expanded`.

**Стилі:** виключно semantic tokens (`bg-panel`, `border-line`,
`text-text`, `text-danger`, `bg-panelHi` для фокусу).
`focus-visible:ring-brand-500/45` — клавіатурне кільце; pointer-hover
ділить ту саму `bg-panelHi`-підсвітку.

### 18.2 CommandPalette

```tsx
// 1. У app shell — раз:
import { CommandPalette, CommandPaletteProvider } from "@shared/components/ui";

<CommandPaletteProvider>
  <CommandPalette />
  <RestOfApp />
</CommandPaletteProvider>;

// 2. В будь-якому компоненті — реєструємо команди:
useRegisterCommand("hub.nav", [
  {
    id: "hub.go-home",
    title: "Перейти на головну",
    group: "Навігація",
    icon: <Icon name="home" />,
    keywords: ["hub", "home", "головна"],
    run: () => navigate("/"),
  },
]);
```

⌘K / Ctrl+K палітра **не слухає сама** (2026-09-16, рішення власника):
клавішу тримає `useHubKeyboardShortcuts` у `RootLayout`, який з увімкненим
`hub_command_palette` кличе `useCommandPaletteControls().open()`, а без
нього відкриває пошук хаба. Пошук хаба з палітрою — її режим: команда
«Глобальний пошук» і рядок «Шукати „…“ у Sergeant» у хвості будь-якого
запиту (`openHubSearch(query)` з `hubNav.ts`). Реєстр клавіш —
[`ui/shortcuts.md`](../../ui/shortcuts.md).

**Клавіатура у відкритій палітрі:** `ArrowUp/Down` — навігація по
плоскому списку (через групи), `Home/End` — перший / останній,
`Enter` — виконати, `Escape` — закрити.

**ARIA:** `role="dialog"` + `aria-modal` + `aria-labelledby`;
`role="listbox"` для результатів, `role="option"` + `aria-selected` для
рядків. `aria-activedescendant` оновлюється на input разом з
`activeIndex` — screen reader озвучує активну команду, поки фокус
лишається в інпуті.

**Recent commands:** зберігаються у `localStorage` (до 6 останніх ID)
через `createTypedStore` з версією і zod-схемою — впишеться в існуючий
storage-allowlist.

**Стилі:** `bg-panel`, `border-line`, `shadow-float`, `bg-black/50` для
backdrop. Фокусне кільце — `focus-visible:ring-brand-500/45` з
`ring-offset-panel` (узгоджено з `Button`).

### 18.3 Анатомія підказок

Shortcut-hint і footer hint-и використовують `<kbd>` з токенами:
`bg-surface-muted border border-line text-muted text-2xs font-mono`.
Це уніфікує вигляд cmd-keys на overlays, modals, palette і inline-help.

### 18.4 Status

`DropdownMenu`, `CommandPalette` — Active (Track 5). Demo команди в
`useDemoCommands` — Scaffolded: реальні handlers приходять follow-up
PR-ами per-модуль. `console.log` + toast «WIP» — навмисна заглушка.

---

## 19. Що далі

Стан на 2026-09-16 — старий список цього розділу закрито:

- ~~Storybook-подібна сторінка з живими прикладами~~ — є два: Storybook 10
  ([`storybook.md`](../storybook.md)) і `/design-showcase` (dev / preview).
- ~~WCAG-audit автотестом (axe) у CI~~ — `pnpm --filter @sergeant/web test:a11y`
  (Playwright + axe) плюс блокуючий job `Mobile UI audit (44px touch targets)`.
- ~~Догнати модулі під єдині примітиви~~ — хвиля C-секції 2026-09-15/16
  (PR [#38](https://github.com/zaebal-beep/Sergeant/pull/38),
  [#41](https://github.com/zaebal-beep/Sergeant/pull/41)): один API кнопки,
  один модуль дат, канонічна непрозорість фокус-кільця, токени розмірів
  іконок — усе під храповиком `pnpm lint:ui-canon`.

Відкрите — у реєстрі знахідок огляду
[`2026-09-13-product-full-review.md`](../../../work/specs/audits/2026-09-13-product-full-review.md)
(§ «8. Система»): рукописні фокус-кільця (стеля `handRolledFocusRing`, не
борг на міграцію), PR-C5 (три механізми табів — частково), PR-C9 (зашитий
гліф «+»).
