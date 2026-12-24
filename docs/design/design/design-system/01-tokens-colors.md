# Design System — Принципи та Кольорові токени

> **Last validated:** 2026-12-24 by @claude (поверхні, текст і контраст звірено з `theme.css` після мови H). **Next review:** 2027-03-24.
> **Status:** Active (v2 redesign foundation merged 2026-05; brand palette → stone via 2026-07 M1)

Цей документ охоплює базові принципи дизайн-системи, кольорові токени та WCAG AA контраст.

Повний index → [`../design-system.md`](../design-system.md).

---

## 1. Принципи

1. **Семантичні токени → Tailwind-утиліти → примітиви.** Ніяких hex-кодів в
   `className` (`bg-[#10b981]`, `text-[#fff]/50` — дизайн-конвенція:
   tokens + review, ex-Hard Rule #11, retired
   [ADR-0081](../../../governance/adr/0081-repository-simplification.md)).
   Якщо потрібен новий колір — додай його
   у `packages/design-tokens/tailwind-preset.js` разом із
   `-soft` / `-strong` компаньйонами, не inline в компонент.
2. **Темна тема — first-class.** Всі токени живуть у CSS-змінних
   `:root` та `.dark`; теми перемикаються класом без перезапису стилів.
   Парні `dark:` override з сирою палітрою (`bg-teal-100 dark:bg-teal-900/30`)
   — заборонений анти-патерн. [`archive/dark-mode-audit.md`](https://github.com/Skords-01/Sergeant/blob/d1a37e0bed4e403477376eae9ee9a078e4179da8/docs/05-design/design/archive/dark-mode-audit.md)
   збережений як історія міграції; поточний guardrail — дизайн-конвенція,
   що тримається tokens + review (ex-Hard Rule #13, retired ADR-0081).
3. **Модулі діляться токенами, а не стилями.** `bg-finyk-surface`,
   `text-fizruk`, `border-routine/30` — це семантичні аксенти; вся базова
   типографіка, spacing, радіуси одні для всіх. Всередині
   `apps/<app>/src/modules/<X>/` дозволені лише акценти модуля `<X>` —
   дизайн-конвенція module-accent containment (tokens + review,
   ex-Hard Rule #12, retired ADR-0081) + [`module-accent.md`](../module-accent.md).
4. **Accessibility не опція.** Клавіатурний фокус завжди видимий
   (`focus-visible:ring-2 ring-focus/45 ring-offset-2 ring-offset-bg`),
   touch-targets ≥44×44 px, контраст ≥4.5:1 для тексту, ≥3:1 для
   UI-елементів (WCAG AA). Дизайн-конвенція — `focus:` для viz-стилів
   заборонений, тільки `focus-visible:`.
5. **Мобільний first.** Базові пропси розраховані на 375px; планшет
   (768px) отримує додатковий breakpoint.

---

## 2. Кольорові токени

### 2.1 Семантичні поверхні

| Token           | Роль                                      | Світла    | Темна     |
| --------------- | ----------------------------------------- | --------- | --------- |
| `bg`            | Фон сторінки                              | `#fbfbfa` | `#0e1116` |
| `panel`         | Панель: групує список або блок            | `#f2f2f0` | `#171c23` |
| `panelHi`       | Поле вводу й hover на панелі              | `#ffffff` | `#1f252e` |
| `line`          | Лінія між рядками, верх нижньої навігації | `#e3e3e0` | `#262c35` |
| `border-strong` | Обвід кнопки `outline`                    | `#c9c9c5` | `#343b45` |
| `control`       | Межа поля, трек перемикача, чекбокс       | `#7d7d81` | `#6b7480` |

`surface`, `surface-muted` і `border` лишаються аліасами на `panel`, `panelHi` і `line`. Джерело значень: `:root` і `.dark` у [`theme.css`](../../../../apps/web/src/styles/theme.css).

Правила поверхонь:

- Сторінка майже біла, панель тональна, без рамки й тіні. Список лежить на сторінці або панелі, рядки ділить `line`.
- Тинт модуля (`bg-{module}-tint`) має одна поверхня на екран. Фон сторінки в модулі той самий, що в хабі.
- `control` має ≥3:1 проти кожної поверхні (WCAG 1.4.11); `line` для межі поля надто тихий. Гейт: `apps/web/src/styles/theme.controlFocus.test.ts`.
- Колір кільця фокусу суцільний, `--c-focus-solid`; прозорість у класі `ring-focus/45` його не стосується.
- Обране в контролах показує чорнило, без кольору модуля ([мова станів](./04-components.md#choicegroup--choicecheckbox--мова-станів-обрано)). Токени `{module}-edge` лишились для `Tabs` і сумісності, у новому виборі їх не бери.
- Прозорість функціональна: скрим і hover. Півпрозорих панелей немає.

Мобайл має власну темну тему в [`apps/mobile/global.css`](../../../../apps/mobile/global.css) за рішенням власника 2026-09-12; значення вище стосуються лише веба.

### 2.2 Текст

| Token    | Роль                               | Світла    | Темна     |
| -------- | ---------------------------------- | --------- | --------- |
| `text`   | Чорнило: увесь текст і всі числа   | `#1c1c1e` | `#e6e8eb` |
| `muted`  | Другий сірий: підзаголовки рядків  | `#55555a` | `#aab2bb` |
| `subtle` | Третій сірий: ярлики, плейсхолдери | `#6e6e73` | `#8b949e` |

`fg-*` лишаються аліасами. Прозорість на кольоровому токені тексту заборонена гейтом `no-opacity-on-text-token`.

### 2.3 Бренд і модулі

> **Хаб — нейтральний батько (2026-07 design-audit M1).** `brand` — це
> ідентичність hub / shell, і вона **свідомо безбарвна** (warm-stone ramp).
> Раніше `brand` аліасив teal, через що shell був невідрізнюваний від finyk і
> фактично ставав п'ятим акцентом. Тепер shell тихий — рівно один module-accent
> читається на екрані. `brand` **не** module-color: ніколи не вживай його як
> акцент модуля (дизайн-конвенція). Клавіатурний фокус — **окрема** підсистема:
> лишається teal через `--c-ring`, тож decoupling `brand` від teal не гасить
> focus-індикатор. Повна історія палітри — §2.6.

| Token          | Hex (light)           | Використання                                                          |
| -------------- | --------------------- | --------------------------------------------------------------------- |
| `brand`        | `#44403c` (stone-700) | Hub / shell текст+іконки, нейтральний primary CTA (`bg-brand-strong`) |
| `brand-strong` | `#292524` (stone-800) | Solid-заливки з `text-white` (~14:1)                                  |
| `accent`       | `#0f766e` (teal-700)  | Семантичний акцент + focus ring (`--c-accent` / `--c-ring`)           |
| `finyk`        | `#0f766e` (teal-700)  | ФІНІК — гроші, баланси (2026-07: було emerald `#10b981`)              |
| `fizruk`       | `#0e7490` (cyan-700)  | ФІЗРУК — тренування (v2 redesign 2026-05; було teal-500)              |
| `routine`      | `#eb7691` (rose-500)  | Рутина — звички, трояндові                                            |
| `nutrition`    | `#92cc17` (lime-500)  | Харчування — ліма                                                     |

Для кожного модуля доступні градаційні шкали `-50`…`-900` + hero-поверхні:
`bg-finyk-surface`, `bg-fizruk-surface`, `bg-routine-surface`,
`bg-nutrition-surface` (світла тінт поверхня під hero-картку модуля).

> **`-surface` статичний, окрім Фізрука.** `bg-finyk-surface`,
> `bg-routine-surface`, `bg-nutrition-surface` лишаються статичним світлим
> hex, тож у темній темі їм потрібна ручна пара
> `dark:bg-{m}-surface-dark/15`. `bg-fizruk-surface` з 2026-10-02 тема-залежний
> (`--c-fizruk-surface`: світла cyan-50, темна cyan-700 @15% над панеллю
> `#262f30`): 13 із 15 його вживань пари не мали, і вибраний чип, бейдж
> суперсету та поточний рядок сесії в темній давали 1.05–1.74:1. Тема-залежна
> заливка без пари — `bg-{m}-soft`; нова вибрана/поточна заливка Фізрука —
> `bg-fizruk-surface` + контур `border-fizruk-edge`.

> **`brand` vs `accent` — не плутати.** `brand` = нейтральний stone (hub
> chrome); `accent` = teal-700 (`--c-accent`) для focus-ring/CTA-highlight, які
> НЕ належать конкретному модулю. Це різні токени з 2026-07 — до M1 обидва
> вказували на один emerald. Джерело істини — `packages/design-tokens/tokens.js`
> (`brandColors.stone` / `brandColors.teal`) + `apps/web/src/styles/theme.css`
> (`--c-accent`, `--c-ring`).

> **`accent-strong`-alias.** `accent-strong` (вживане в audit-документах і
> module-accent контракті) — це alias на `brand-strong` (`#292524`, stone-800,
> ≥4.5:1 проти `text-white`). Окремого CSS-змінного `--c-accent-strong` нема —
> WCAG-AA-companion живе під канонічною назвою `bg-brand-strong` /
> `text-brand-strong`. Module-варіант — `bg-module-accent-strong` (резолвиться
> з `--module-accent-strong-rgb`, який публікує `ModuleAccentProvider`;
> див. [`module-accent.md`](../module-accent.md)).

### 2.4 Статуси

| Token     | Solid     | Soft (bg)      | Використання       |
| --------- | --------- | -------------- | ------------------ |
| `success` | `#10b981` | `success-soft` | Успіх, виконано    |
| `warning` | `#f59e0b` | `warning-soft` | Попередження       |
| `danger`  | `#ef4444` | `danger-soft`  | Помилки, видалення |
| `info`    | `#0ea5e9` | `info-soft`    | Нейтральний статус |

`-soft` токени адаптуються під темну тему автоматично — не пиши
`bg-red-50 dark:bg-danger/15`, пиши `bg-danger-soft`.

**Текст статусу і акценту — окремий тир на тему** (`tokens.js`):

| Тир                       | Світла (`-800`, заливка під `text-white` і текст)                                                          | Темна — ink-текст (`-400`, `--c-{x}-ink`)                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| статуси `statusStrongHex` | success `#065f46` · warning `#92400e` · danger `#991b1b` · info `#075985`                                  | `statusInkHex`: success `#34d399` · warning `#fbbf24` · danger `#f87171` · info `#38bdf8`                                  |
| акценти `accentStrongHex` | brand `#292524` (stone-800) · finyk `#115e59` · fizruk `#155e75` · routine `#8d4256` · nutrition `#466212` | `accentInkHex`: brand `#d6d3d1` (stone-300) · finyk `#2dd4bf` · fizruk `#22d3ee` · routine `#f68da4` · nutrition `#b0e636` |

`text-{status}-strong` / `text-{accent}-strong` у темній темі резолвляться в
ink-тир через CSS-змінну, а не через ручні `dark:`-пари (2026-08-21 для
статусів, 2026-09-02 для акцентів — ручні пари мовчки пропускали третину
місць). Найтісніша пара — `danger`-ink на `surfaceHi` (4.64:1) — саме вона
тримає стелю глибини темної теми.

Окрема п'ята родина — **кольори категорій витрат Фініка** `categoryColors`
(18 ключів у `tokens.js`, включно з `other` і спільним `income`), свідомо
розведена по hue з модульними акцентами; гейт
`categoryColors.contract.test.js`, правити через
`packages/design-tokens/categoryColors.gen.js`. Таблиця — у
[`DESIGN.md`](../../../../DESIGN.md) (AUTOGEN-блок `palette`).

### 2.5 Data-viz (графіки)

Канонічний набір у `apps/web/src/shared/charts/chartTheme.ts`:

- `chartSeries.finyk / .fizruk / .routine / .nutrition` — бренд-акценти
  серій для модуля (primary + secondary + surface).
- `chartPaletteList` — 8-кольорова гармонійна палітра для pie/категорій.
- `chartAxis` / `chartGrid` / `chartTick` — спільні Tailwind-класи
  для осей, сітки, тіків.
- `chartGradients.finyk` тощо — пари stop'ів для заливки під лінією графіка. На екранах зараз не вживаються, новий графік бере рівну лінію або бар.

> Не імпортуй hex із `chartPalette` (`packages/design-tokens/tokens.js`,
> окремого `chartPalette.js` немає) напряму в компонент — бери через
> `chartTheme.ts`, аби міграція палітри в майбутньому вимагала одного
> файлу.

### 2.6 Версії дизайн-мови (палітра)

Sergeant пережив дві brand-міграції. Легасі-документи, коментарі та код-снепшоти
можуть посилатися на старіші назви — **завжди довіряй поточному рядку таблиці
нижче**, а не історичним згадкам emerald.

| Ера                              | Що змінилось                                                                                                                                                                                                                                                                                                                                                | Стан                                             |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| **v1 — emerald** (до 2026-05)    | Один `brand` = emerald `#10b981`; він же focus ring, CTA і акцент finyk. Модулі ще не мали окремих hue — усе «зелене».                                                                                                                                                                                                                                      | Superseded                                       |
| **v2 namespace** (2026-05)       | Parallel v2 token namespace (glass, mesh, ink-strong, Manrope). Введено окремий **fizruk = cyan-700** (розчепив fizruk від teal). Legacy `--c-*` лишились активні. Redesign-v2 закрито 2026-05-21; `--surface-*-glass` — back-compat аліаси на непрозору ink-поверхню (`theme.css`, `.dark`), `.bg-mesh` малює плоский стіл — свічення прибрано 2026-09-03. | Reference (deprecated; Manrope і cyan-700 чинні) |
| **M1 — stone rebrand** (2026-07) | `brand` decoupled від teal → нейтральний **stone** (hub — тихий батько). `finyk` перейшов emerald → **teal-700**. Focus ring лишився teal через окремий `--c-ring`. Чотири модулі: finyk teal · fizruk cyan · routine coral · nutrition lime.                                                                                                               | Superseded (routine → rose, 2026-08-07)          |

**Практичний висновок для контриб'ютора:**

- Новий CTA у hub / shell → нейтральний `bg-brand-strong` (stone), **не** emerald/teal.
- Focus ring → `ring-focus` (teal `--c-ring`; усередині модуля автоматично стає module-accent).
- `finyk` — це **teal**, не emerald. Будь-який emerald у новому коді — червоний прапор
  (лишився лише в `chartPalette[1]` як data-viz-стоп, не як brand).
- Джерела істини: `packages/design-tokens/tokens.js` (`brandColors`),
  `packages/design-tokens/tailwind-preset.js` (semantic map), `theme.css` (CSS-змінні).

Governance-trace міграцій: [`redesign-v2/`](../redesign-v2/README.md) (v2 namespace) +
[`design-consistency-audit-2026-07.md`](../design-consistency-audit-2026-07.md) (M1 stone cleanup).

---

## 9. WCAG AA контраст

Пораховано з чинних токенів 2026-12-24. Пороги тримає `packages/design-tokens/contrast.test.js`, самі числа гейта не мають.

| Текст    | Світла: сторінка / панель / поле | Темна: сторінка / панель / поле |
| -------- | -------------------------------- | ------------------------------- |
| `text`   | 16.4 / 15.2 / 17.0               | 15.4 / 13.9 / 12.6              |
| `muted`  | 7.2 / 6.6 / 7.4                  | 8.8 / 8.0 / 7.2                 |
| `subtle` | 4.9 / 4.5 / 5.1                  | 6.2 / 5.6 / 5.0                 |

Білий текст на заливці `-strong`: finyk 7.6, fizruk 7.3, routine 6.9, nutrition 7.0. Без `-strong` білий текст проходить AA лише на finyk (5.47) і fizruk (5.36); routine (2.79) і nutrition (1.93) не проходять за жодного розміру.

`subtle` на світлій панелі стоїть рівно на порозі: тьмянішого тиру немає, і прозорість на нього не накладай.
