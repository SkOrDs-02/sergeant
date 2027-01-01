# Sergeant Brandbook & Design-система

> **Last touched:** 2026-12-25 by @claude (єдиний слоган); раніше 2026-12-24 by @claude (вигляд зведено до мови H: рецепти тіней, градієнтів, карток і руху замінено посиланнями на канон). **Next review:** 2027-03-24.
> **Status:** Active

Для `apps/web` діє мова H: сторінка `#fbfbfa` / `#0e1116`, панель `#f2f2f0` / `#171c23`, тинт лише на одному блоці даних. Невживані web-токени `cream` і `moduleSurfaces` прибрано в redesign v3 PR7. Лендінг перейшов на ту саму мову H 2026-12-22 ([контракт](./specs/2026-09-17-landing-design.md)); заморожений mobile поза цим редизайном.

> **⚠️ Канон палітри — [`DESIGN.md`](../../../DESIGN.md) (генерується з `packages/design-tokens/tokens.js`).**
> Після stone-ребренду M1 (2026-07) `brand` більше не aliasить emerald: це `stone-700 #44403c`
> (`-strong` = `stone-800 #292524`), а finyk перейшов з emerald-500 на **teal-700 `#0f766e`**
> (`-strong` / `chart-finyk` = teal-800 `#115e59`). Fizruk перейшов з teal на cyan-700 у
> v2-редизайні 2026-05. Emerald лишається лише семантичним `success`. Історичні emerald-таблиці
> нижче зберігаються як контекст бренд-ідентичності; при розбіжності перемагають токени.
> Цей документ описує бренд-ідентичність, голос і marketing-asset-и.
> **Для UI-коду** — починай із [`design-system.md`](./design-system.md): саме він
> тримає канонічні токени, type-scale, компоненти і ESLint-контракти. Якщо щось
> у брендбуку розходиться з дизайн-системою — перемагає дизайн-система.

---

## Бренд-ідентичність

### Назва й голос

- **Назва:** Sergeant (Сержант)
- **Tagline:** «Усе про себе в одному місці» (рішення власника 2026-12-25). Один на всі поверхні: заголовок сайту, соцмережі, магазини. Поруч пояснення «Гроші, тренування, звички і їжа». «Хаб життя» і «Порядок без крику» більше не вживаємо
- **Voice:** дружній, мотивуючий, підтримуючий — як корисний друг, а не drill-сержант
- **Tone:** теплий, ободрюючий, ясний, ukrainian-first

### Бренд-персональність

- **Доступний:** не лякає, вітає новачків
- **Підтримуючий:** святкує маленькі перемоги, не соромить за пропущені цілі
- **Розумний:** дає інсайти без перевантаження
- **Грайливий:** гейміфікаційні елементи в дусі Duolingo

---

## Кольорова система

### Основні бренд-кольори

#### Stone (бренд хабу — `brand`)

Головний бренд-колір з M1-ребренду (2026-07) — **нейтральний**: хаб і shell
є «нейтральним батьком», щоб на кожному екрані єдиною плямою кольору лишався
акцент модуля. `brand` у `tailwind-preset.js` = stone-700, `brand-strong` =
stone-800; рампа — `brandColors.stone` у `tokens.js`.

```text
Stone 100: #f5f5f4  (brand-subtle)
Stone 300: #d6d3d1  (text-brand-strong у «Чорнилі», --c-brand-ink)
Stone 500: #78716c  (brand-light)
Stone 700: #44403c  (PRIMARY — brand: текст, іконки хабу)
Stone 800: #292524  (brand-strong / brand-dark — заливка під text-white)
Stone 900: #1c1917
```

#### Emerald (історичний акцент)

Був головним бренд-кольором до M1 (2026-07) — символ росту, здоров'я й
фінансового добробуту. У коді emerald тепер живе лише як семантичний
`success` (`statusColors.success` = emerald-500, `-strong` = emerald-800) і
як `chartPalette[1]`; бренд і Finyk на ньому більше не сидять.

```
Emerald 50:  #ecfdf5  (Lightest surfaces)
Emerald 100: #d1fae5
Emerald 200: #a7f3d0  (Rings, borders)
Emerald 300: #6ee7b7
Emerald 400: #34d399  (success-ink у «Чорнилі»)
Emerald 500: #10b981  (statusColors.success / chartPalette[1]; legacy PRIMARY)
Emerald 600: #059669
Emerald 700: #047857
Emerald 800: #065f46  (success-strong)
Emerald 900: #064e3b  (Darkest)
```

#### Teal (модуль Finyk)

Використовується для модуля Finyk (`moduleColors.finyk.primary` = teal-700,
з 2026-07 замість emerald-500) і додаткових акцентів. Fizruk на teal більше
не сидить — див. Cyan нижче.

```
Teal 50:  #f0fdfa
Teal 100: #ccfbf1
Teal 200: #99f6e4
Teal 300: #5eead4
Teal 400: #2dd4bf
Teal 500: #14b8a6  (legacy Fizruk primary, retired у v2 redesign 2026-05)
Teal 600: #0d9488
Teal 700: #0f766e
```

Sergeant v2 редизайн (2026-05) виокремив окрему **Cyan**-палітру для
Fizruk-модуля, аби disambiguate його від finyk-спектра (тоді emerald, з
2026-07 — teal):

```text
Cyan 50:  #ecfeff
Cyan 100: #cffafe
Cyan 200: #a5f3fc  (fizruk-soft v2)
Cyan 700: #0e7490  (Fizruk primary — v2)
Cyan 800: #155e75  (fizruk-strong v2 — WCAG AA companion)
```

### Кольори модулів

Джерело — `moduleColors` у `packages/design-tokens/tokens.js`.

| Модуль    | Primary            | Surface           | Сфера      |
| --------- | ------------------ | ----------------- | ---------- |
| Finyk     | #0f766e (teal-700) | #f0fdfa (teal-50) | Фінанси    |
| Fizruk    | #0e7490 (cyan-700) | #ecfeff (cyan-50) | Фітнес     |
| Routine   | #eb7691 (rose-500) | #fff5f6 (rose-50) | Звички     |
| Nutrition | #92cc17 (lime-500) | #f8fee7 (lime-50) | Харчування |

> **Routine: коралову рампу (`#f97066` / `#fff5f3`) замінено трояндовою
> 2026-08-07** (рішення власника Б1+Р2). Нова рампа ізолюмінантна до
> попередньої, тож контрастні пари лишились чинними; причина заміни —
> корал сидів на hue 0°, тому самому, що й `danger` red-500. Ключ у
> `tokens.js` і Tailwind-класи й далі звуться `rose`.

#### Chart series

Графіки беруть семантичні `chart-{module}`, а не сиру палітру. Живі значення в `theme.css`, перемикаються за темою. Контраст із фоном сторінки у світлій темі:

| Токен             | Світла    | До сторінки |
| ----------------- | --------- | ----------- |
| `chart-finyk`     | `#0f766e` | 5.29 : 1    |
| `chart-fizruk`    | `#0e7490` | 5.17 : 1    |
| `chart-routine`   | `#c0506e` | 4.40 : 1    |
| `chart-nutrition` | `#567c0f` | 4.73 : 1    |

`chart-routine` це бар і лінія, для тексту він затьмяний.

### Семантичні кольори

```
Success:  #10b981 (Emerald 500)
Warning:  #f59e0b (Amber 500)
Danger:   #ef4444 (Red 500)
Info:     #0ea5e9 (Sky 500)
```

### WCAG-AA-тір `-strong`

Насичені відтінки вище коректні для бренд-ідентичності (лого, marketing-asset-и, скріншоти магазинів), але як текст на `body` не проходять WCAG 2.1 AA. Кожен має `-strong`-пару: бери її, коли колір стає текстом або заливкою під `text-white`.

| Family    | Насичений | `-strong`             | Hex       | До сторінки `#fbfbfa` | До `text-white` |
| --------- | --------- | --------------------- | --------- | --------------------- | --------------- |
| brand     | `#44403c` | brand (stone-800)     | `#292524` | 14.65 : 1             | 15.17 : 1       |
| success   | `#10b981` | success (emerald-800) | `#065f46` | 7.42 : 1              | 7.68 : 1        |
| warning   | `#f59e0b` | warning (amber-800)   | `#92400e` | 6.85 : 1              | 7.09 : 1        |
| danger    | `#ef4444` | danger (red-800)      | `#991b1b` | 8.03 : 1              | 8.31 : 1        |
| info      | `#0ea5e9` | info (sky-800)        | `#075985` | 7.30 : 1              | 7.56 : 1        |
| finyk     | `#0f766e` | finyk (teal-800)      | `#115e59` | 7.32 : 1              | 7.58 : 1        |
| fizruk    | `#0e7490` | fizruk (cyan-800)     | `#155e75` | 7.02 : 1              | 7.27 : 1        |
| routine   | `#eb7691` | routine (rose-800)    | `#8d4256` | 6.66 : 1              | 6.89 : 1        |
| nutrition | `#92cc17` | nutrition (lime-800)  | `#466212` | 6.72 : 1              | 6.96 : 1        |

У темній темі тексту потрібен світліший тир, ніж заливці, тому роль розведено:

| Роль                        | Утиліта                | Світла тема | Темна тема                     |
| --------------------------- | ---------------------- | ----------- | ------------------------------ |
| Заливка під `text-white`    | `bg-{accent}-strong`   | тир -800    | тир -800                       |
| Текст на сторінці чи панелі | `text-{accent}-strong` | тир -800    | тир -400, для бренду stone-300 |

Темний тир статусів (success `#34d399`, warning `#fbbf24`, danger `#f87171`, info `#38bdf8`) дає від 5.57 до 11.33 : 1 на поверхнях темної теми. Джерела значень: `statusStrongHex`, `accentStrongHex` і `accentInkHex` у `packages/design-tokens/tokens.js`; гейти: `contrast.test.js` і `apps/web/src/styles/theme.softContrast.test.ts`.

Який тир бере конкретний примітив, описує [`04-components.md`](./design-system/04-components.md).

Cross-platform: `-strong`-Tailwind-утиліти вивезені через
`packages/design-tokens/tailwind-preset.js`, тож їх автоматично отримують
як `apps/web` (Tailwind), так і `apps/mobile` (NativeWind). Для RN-споживачів, які
стилюються через `StyleSheet.create({ color: ... })`, `@sergeant/design-tokens/mobile`
вивозить `accentStrong` / `successStrong` / `warningStrong` / `dangerStrong` / `infoStrong`
з тими самими hex-значеннями (див. `packages/design-tokens/mobile.js`).

Повне обґрунтування, виміряння контрасту й історію міграції (PR #851 → PR #855)
див. у [`docs/design/design/archive/brand-palette-wcag-aa-proposal.md`](https://github.com/Skords-01/Sergeant/blob/d1a37e0bed4e403477376eae9ee9a078e4179da8/docs/05-design/design/archive/brand-palette-wcag-aa-proposal.md).

### Кольори фону (мова H)

| Роль     | Світла    | Темна     |
| -------- | --------- | --------- |
| Сторінка | `#fbfbfa` | `#0e1116` |
| Панель   | `#f2f2f0` | `#171c23` |

Тинт hue модуля живе лише на одному блоці даних. `cream` і стіл модуля знято з web; попередні теплі фони не є чинним каноном. Джерело істини — токени та `theme.css`.

### Кольори тексту (Light-режим)

```
Primary Text:   #1c1c1e (--c-text, чорнило H)
Muted Text:     #55555a (--c-muted, другий сірий H)
Subtle Text:    #6e6e73 (--c-subtle, третій сірий H)
```

Джерело істини: `--c-text` / `--c-muted` / `--c-subtle` у
[`theme.css`](../../../apps/web/src/styles/theme.css); гейт `contrast.test.js`.

---

## Типографія

### Font Family

**Manrope Variable** — геометричний sans-serif, дружній і водночас
професійний; він і `sans`, і `display`. **DM Sans** лишається в стеку лише як
фолбек після `Manrope Fallback` (метрики підігнані через Capsize у
`theme.css`). Технічні значення (великі числа, гроші, код) — `font-mono` =
**JetBrains Mono Variable**. Джерело — `fontFamily` у
`packages/design-tokens/tailwind-preset.js`; пакети —
`@fontsource-variable/{manrope,dm-sans,jetbrains-mono}` в `apps/web`.

```css
font-family:
  "Manrope Variable",
  "Manrope",
  "Manrope Fallback",
  "DM Sans Variable",
  "DM Sans",
  system-ui,
  -apple-system,
  "Segoe UI",
  sans-serif;
```

### Type-scale

Ролі, розміри й нижня межа 12 px: [`design-system/02-typography.md`](./design-system/02-typography.md#3-типографічна-шкала).

### Товщина шрифту

Вага зашита в роль: 400 текст, 500 підписи, 600 кнопки, 700 заголовки й числа.

---

## Система відступів

На основі 4px-сітки зі стандартними Tailwind-відступами:

```
0.5: 2px    (Micro gaps)
1:   4px    (Tight spacing)
1.5: 6px
2:   8px    (Small gaps)
3:   12px   (Medium gaps)
4:   16px   (Standard spacing)
5:   20px   (Card padding)
6:   24px   (Large spacing)
8:   32px   (Section spacing)
10:  40px
12:  48px   (Page margins)
```

---

## Border-radius

Радіус задає роль елемента, шкала в [`radius-rhythm.md`](./radius-rhythm.md).

---

## Тіні

Панелі й рядки тіні не мають. Тінь отримує лише те, що лежить поверх сторінки: меню, аркуш, діалог, тост. Рівні: [`03 § Тіні`](./design-system/03-spacing-elevation-theming.md#4-spacing-радіуси-тіні).

---

## Компоненти

Контракт примітивів: [`design-system/04-components.md`](./design-system/04-components.md). Коротко про характер:

- Головна кнопка чорнилом, одна на екран. Кольору модуля на кнопках немає.
- Панель тональна, без рамки й тіні. Записи списку це рядки.
- Колір модуля несуть дані й один блок із тинтом.
- Прогрес до межі показує смуга й сума, що лишилась. `ProgressRing` на екранах не вживається.

---

## Анімації

Рух позначає зміну стану. Появи блоків по черзі, підскоків і збільшення на hover немає. Токени, бюджет і `prefers-reduced-motion`: [`design-system/05-motion-offline-error.md`](./design-system/05-motion-offline-error.md).

---

## Градієнти

У вебі градієнтів на поверхнях немає: hero має рівний тинт модуля (`bg-{module}-tint`). Градієнт лишається службовим, край прокрутки у `WheelPicker`, мерехтіння скелета й маска поділок у `DayProgress`. Нового не додасть `check-ui-canon-ratchet.mjs` (`decorGradient` = 0): він дивиться класи, інлайн-стилі й CSS. Слайди історії тижня рівні: колір модуля, вступ і підсумок нейтральні.

---

## Іконки

### Гайдлайни стилю

- Stroke-товщина: 1.6–2px
- Line cap: Round
- Line join: Round
- Розміри: 16px, 18px, 20px, 22px, 24px

### Джерело іконок у web

У `apps/web` немає залежності від `lucide-react` (перевірено в
`apps/web/package.json`). Іконки — власноруч намальовані SVG-path-и в
`apps/web/src/shared/components/ui/Icon.paths.{system,status,domain,content}.tsx`,
які збираються в одну типізовану мапу й рендеряться через
`<Icon name="chevron-right" size="md" />` (`Icon.tsx`; шкала `ICON_SIZES`
xs 12 · sm 14 · md 16 · lg 20 · xl 24). Нова іконка — це новий path у
відповідному `Icon.paths.*` файлі, а не імпорт з бібліотеки. Lucide /
Heroicons — лише стилістичний референс (stroke, round cap/join), не
залежність.

---

## Доступність

### Touch-таргети

- Мінімум: 44×44px для всіх інтерактивних елементів
- Input-поля: мінімум 44px висоти

### Focus-states

Кільце 2 px суцільним `--c-focus-solid`, лише `focus-visible:`; поля вводу показують фокус межею чорнилом.

### Колірний контраст

- Текст на фонах: мінімум 4.5 : 1 (WCAG 2.1 AA, § 1.4.3)
- Large-текст (≥18 px regular **або** ≥14 px bold): мінімум 3 : 1
- Усі насичені brand-кольори (`brand` / `success` / `warning` /
  `danger` / `info` / `finyk` / `fizruk` / `routine` / `nutrition`)
  мають `-strong`-companion-а, який проходить 4.5 : 1 на body-розмірах.
  Використовуй його, коли колір виступає як текст або як fill під `text-white`.
  Повна таблиця в _Кольорова система → WCAG-AA `-strong`-тір_. Це дизайн-конвенція —
  tokens + review (колишнє ESLint-правило `no-low-contrast-text-on-fill`
  retired ADR-0081); saturated-tier-помилки ловляться на design-review.
- Showcase-роут `/design` гейтиться axe-core у CI (див.
  `apps/web/tests/a11y/axe.spec.ts`), тож будь-який примітив, що дрейфує
  назад до насиченого `-500`-fill під `text-white`, падає в pipeline
  до merge-у.

### Motion

Див. [`05-motion-offline-error.md`](./design-system/05-motion-offline-error.md).

---

## Mobile-First-принципи

1. **Дизайн mobile-first**, потім розширення для desktop
2. **Touch-friendly:** великі tap-target-и, swipe-жести
3. **Оптимізовано під iOS Safari:** без zoom на input-ах (мінімум 16px-шрифт)
4. **Safe-area-и:** поважати notch-і й home-indicator-и
5. **Performance:** мінімізувати layout-shift-и, оптимізувати картинки

---

## Dark-режим

Темна тема веба це холодний графіт: сторінка `#0e1116`, панель `#171c23`, поле `#1f252e`. Таблиця значень: [`01-tokens-colors.md`](./design-system/01-tokens-colors.md#21-семантичні-поверхні).

Мобайл лишається на власній теплій темній темі в [`apps/mobile/global.css`](../../../apps/mobile/global.css) за рішенням власника 2026-09-12.

---

## Посилання й натхнення

- **Yazio:** щоденний облік їжі без зайвих кроків.
- **Monobank:** список операцій і дія за тапом по рядку.
- **Duolingo:** регулярність як звичка. Персонажів, конфеті на щоденній дії й кілець прогресу звідти не беремо.

---

## Implementation-нотатки

### Розташування файлів

- **Tailwind-preset (web + mobile):** `packages/design-tokens/tailwind-preset.js`
- **Сирі visual-токени:** `packages/design-tokens/tokens.js`
- **Mobile-only-токени (NativeWind):** `packages/design-tokens/mobile.js`
- **Глобальний CSS (семантичні variable-и):** `apps/web/src/index.css`
- **Chart-тема (series, palette):** `apps/web/src/shared/charts/chartTheme.ts`
- **UI-примітиви (web):** `apps/web/src/shared/components/ui/`
- **UI-примітиви (mobile):** `apps/mobile/src/components/ui/`

### Ключові компоненти

Перелік і контракти: [`04-components.md`](./design-system/04-components.md).

---

## Native-патерни (iOS / Android)

> **Скоуп:** лише `apps/mobile`. Ця секція є канонічною довідкою патернів
> для mobile (фокус на brand-узгодженій native-поведінці); migration-план
> і фази лежать окремо в [`react-native-migration.md`](../../engineering/mobile/react-native-migration.md)
> (рішення Q9 / §13 фіксує, чому native-специфіка живе в брендбуку).
> Токени, палітра, voice, type-scale — web і mobile ділять.

### Safe-area & layout

Використовуй `react-native-safe-area-context` (`useSafeAreaInsets()` /
`SafeAreaView`) на кожному екрані. Ніколи не хардкодить відступи status-bar-а
чи home-indicator-а.

- **Top inset:** поважати на всіх content-екранах. Hero-градієнти й
  full-bleed-медіа можуть заходити під status-bar, але інтерактивний контент
  має починатися нижче `insets.top`.
- **Bottom inset:** завжди поважати у scroll-контейнерах, modal-ах, bottom-sheet-ах
  і sticky-CTA. Primary-дії залишаються над home-indicator-ом.
- **Side-inset-и:** застосовувати на landscape / notched-пристроях; інакше —
  стандартний page-padding.
- **Tab-bar / клавіатура:** поєднувати `insets.bottom` з активною
  tab-bar-висотою; використовувати `KeyboardAvoidingView` (`padding` на iOS,
  `height` на Android) для форм.

### Native-жести

Жести — mobile-еквівалент web-hover-у; це основний спосіб, у який користувачі
сигналізують намір. Увімкнення має бути обдуманим, а для destructive-жестів —
задокументованим.

| Жест             | Де                                                  | Нотатки                                                                           |
| ---------------- | --------------------------------------------------- | --------------------------------------------------------------------------------- |
| Swipe-back (iOS) | Усі stack-екрани за промовчанням                    | Вимикати лише на destructive-потоках (delete-wizard, unsaved-edits).              |
| Pull-to-refresh  | Finyk `Transactions`, Routine-календар, Hub-фід     | Використовувати native `RefreshControl`; прив'язувати до React Query-sync модуля. |
| Long-press       | Transaction-row, habit-cell, workout-item           | Відкриває контекстне меню (edit / duplicate / delete).                            |
| Swipe-to-delete  | Finyk `Transactions`, Routine-звички, pantry-item-и | Потребує confirm-кроку для елементів, старших за сьогодні.                        |

Список екранів по модулях, на які це мапується, див. у
[`docs/engineering/architecture/platforms.md`](../../engineering/architecture/platforms.md).

### Haptics

Використовуй `expo-haptics`. Haptic-и спрацьовують на **намір**, а не на кожний тач —
жодного haptic-спаму, haptic-у на scroll чи hover-еквівалентах.

| Feedback                     | Коли                                                   |
| ---------------------------- | ------------------------------------------------------ |
| `ImpactFeedbackStyle.Light`  | Вибір, toggle, tab-switch, segmented-control           |
| `ImpactFeedbackStyle.Medium` | Успішний save / submit / sync                          |
| `ImpactFeedbackStyle.Heavy`  | Destructive-confirm (delete, reset, disconnect)        |
| `NotificationFeedbackType.*` | Toast із семантичним значенням (success/warning/error) |

```tsx
// У save-button press-handler-і:
await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
await saveTransaction();
```

### Platform-adaptive-типографія

Mobile успадковує type-scale від `@sergeant/design-tokens` (той самий стек
`fontFamily` з пресета — Manrope Variable, DM Sans лише як фолбек — і ті
самі розміри). Платформовані відмінності залишаються на рівні OS-accessibility:

- Поважати OS `Dynamic Type` (iOS) і `Font scale` (Android) **до 1.3×**.
  Вище — clamp-имо, щоб зберегти layout карток, ring-ів, таблиць.
- Виставити `maxFontSizeMultiplier={1.3}` на `Text`-примітивах; ввести
  як default на mobile-`Text`-компоненті.
- **Не** бранчувати font-size за `Platform.OS`. Web-типографія не змінюється.

### Dark-режим

Mobile має власну теплу палітру (див. [Dark-режим](#dark-режим) вище)
і резолвить її з OS-теми:

- Читати `useColorScheme()` з React Native; за промовчанням — за системою.
- Ті самі token-імена, що й в web (`--c-bg`, `--c-panel`, `--c-text`, …) —
  відрізняються резолвлені значення, обробляються всередині `@sergeant/design-tokens`.
- Дозволити per-user-override у `HubSettings` (system / light / dark),
  збережений у MMKV.

### Motion

Використовуй `react-native-reanimated` v3 для всіх нетривіальних анімацій.
Тривалості узгоджені зі web-шкалою:

- **150 ms** — мікро (toggle, press-in, tab-switch). Відповідає web-«fast».
- **250 ms** — page / screen-transition-и. Відповідає web-«default».
- **400 ms** — modal-и й bottom-sheet-и (enter); dismiss — ~250 ms.
- Default easing — `easeOutQuad`-подібний (`Easing.out(Easing.quad)`);
  Duolingo-style-bounce «pop» лишається для святкових моментів.
- Поважати OS-**Reduce Motion** через `useReducedMotion()` — вимикати
  non-essential-анімацію (parallax, stagger, success-pulse), лишати лише
  функціональні transition-и (наприклад, sheet-відкриття/закриття) з зменшеною амплітудою.
- Мобільний `useReduceMotion`, який використовують онбординг і `useHaptic`,
  надає пріоритет останній системній події, якщо початковий знімок
  налаштування надійшов із запізненням.

### Іконки

- **Навігація & tab-и:** platform-idiomatic-набір через `@expo/vector-icons`
  (Apple HIG на iOS, Material на Android), щоб tab-bar відчувався native.
- **Content-іконки:** `lucide-react-native` (`apps/mobile/package.json`) —
  на відміну від web, де іконки намальовані вручну в `Icon.paths.*.tsx`.
  Візуальна консистентність тримається спільними правилами stroke/розміру,
  а не спільною бібліотекою.
- Правила stroke/розміру з секції [Іконки](#іконки) вище — зберігати.

### Заборонено на mobile

Web-патерни, які не перекладаються — не переносити їх у `apps/mobile`:

- **Hover-states** — замість них press-in / focus.
- **Desktop-keyboard-шорткати** — жодних `⌘K`, жодних глобальних hotkey-ів.
- **Right-click / context-menu** — замінити long-press-контекстним меню.
- **`position: fixed`-floating-панелі** — замінити bottom-sheet-ами
  (`@gorhom/bottom-sheet` або native `Modal`).
- **Tooltip-и на hover** — якщо інфо важлива, зробити tap-target-ом
  з inline-hint-ом; інакше — викинути.

---

_Цей brandbook — living document. Оновлюй у міру розвитку дизайн-системи._
