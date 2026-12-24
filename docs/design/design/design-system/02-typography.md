# Design System — Типографічна шкала

> **Last touched:** 2026-12-24 by @claude (шкалу й правила звірено з пресетом після мови H). **Next review:** 2027-03-24.
> **Status:** Active (v2 redesign foundation merged 2026-05)

Цей документ охоплює типографічну шкалу, семантичні утиліти та правила ієрархії тексту.

Повний index → [`../design-system.md`](../design-system.md).

---

## 3. Типографічна шкала

### Семантичні `.text-style-*` ютиліті (tier-1, fluid)

**Вісім канонічних ролей** задають усю типографіку. Кожна утиліта несе розмір, міжрядковий інтервал, вагу й трекінг разом. Джерело: `plugins.semanticTypography` у [`tailwind-preset.js`](../../../../packages/design-tokens/tailwind-preset.js).

| Утиліта                | Розмір                 | Lh   | Вага | Трекінг | Роль                                |
| ---------------------- | ---------------------- | ---- | ---- | ------- | ----------------------------------- |
| `.text-style-display`  | 40 px                  | 1    | 700  | -0.03em | Єдине найбільше число екрана        |
| `.text-style-headline` | 26 px                  | 1.15 | 700  | -0.03em | Заголовок екрана                    |
| `.text-style-title`    | 20 px                  | 1.25 | 700  | -0.02em | Заголовок секції                    |
| `.text-style-body`     | 15-16 px (`clamp`)     | 1.55 | 400  | 0       | Рядок списку, основний текст        |
| `.text-style-label`    | 13-14 px (`clamp`)     | 1.4  | 500  | 0.005em | Підпис поля, ярлик, вторинний текст |
| `.text-style-caption`  | 12 px, найменший       | 1.4  | 400  | 0.005em | Мета, час                           |
| `.text-style-overline` | 12 px, найменший       | 1.4  | 600  | 0.06em  | Капс-ярлик, лише на тинті hero      |
| `.text-style-code`     | 13-14 px, моноширинний | 1.5  | 500  | 0       | Код                                 |

`text-2xs` (10 px) лишається тільки для підписів осей графіка. Капс поза тинтом hero ловить гейт `overlineOutsideHero`, капс на підписі поля ловить `capsFormLabel`.

**Два розмірні варіанти — лише для компонентів, не для сторінкового
коду** (це не дев'ята роль, як bold у body):

- `.text-style-label-lg` — 16 px фіксовано, та сама вага/трекінг, що в
  `label`. Призначення — великий CTA (`Button lg/xl`).
- `.text-style-headline-fixed` — 26 px фіксовано. Після мови H `headline` теж
  фіксований, тож варіант лишився для наявних місць; у новому коді бери `headline`.

**Злиті в D8-sweep (куди мігрувати старі імена):** `hero` → `headline`
(значення були ідентичні), `display-hero` → `display`, `title-lg` /
`subtitle` → `title`, `body-lg` → `body`, `body-sm` / `body-strong` →
`label`. Жодна з цих утиліт **не зареєстрована**: `.text-style-hero`
у preset-і згадується лише застарілим коментарем над `.text-style-title`
(«Back-compat alias…»), самого правила немає. Пишеш старе ім'я — клас
мовчки не застосується.

**Роль + `font-*` на одному вузлі.** Ролі реєструються через
`addUtilities`, тобто мають ту саму специфічність, що й `font-semibold`,
і в зібраному CSS стоять вище — тож `text-style-caption font-semibold`
дає 600, а не 400. Роль програє явній вазі передбачувано. Перевірку
прив'язано до порядку в білді (AI-DANGER у preset-і) — переміряй, перш
ніж спиратись.

### Line-height & letter-spacing — за роллю, а не за розміром

Інтервал і трекінг уже зашиті в ролі, окремі `leading-*` і `tracking-*` поруч із `text-style-*` не додавай.

### Font-feature defaults

На рівні `html` (`apps/web/src/styles/base.css`) глобально вмикаються
OpenType-фічі:

```css
font-feature-settings:
  "kern" 1,
  /* кернінг          */ "liga" 1,
  /* common ligatures */ "calt" 1,
  /* contextual alts  */ "ss01" 1; /* stylistic set 01 */
font-kerning: normal;
text-rendering: optimizeLegibility;
```

Родина — **Manrope Variable** (v2 redesign 2026-05; `fontFamily.sans` і
`.display` у preset-і, DM Sans Variable лишається у fallback-стеку, mono —
JetBrains Mono Variable). `ss01` у base.css так і шипиться — під Manrope,
не під DM Sans, як писав старий коментар.

Це підв'язує всі екрани до однакових базових гліфів. Якщо потрібно
відключити для специфічного блоку (наприклад, ASCII-арт або суворо
літеральні гліфи) — `font-feature-settings: normal` на елементі.

### Tabular nums — `.tnum`

Числові колонки (таблиці, статистики, hero-цифри) **обов'язково**
вмикають `font-variant-numeric: tabular-nums` — інакше пропорційний
шрифт стрибає на ±2 px у пропорційних 5/6/7. Утиліта:

```html
<td class="tnum text-right">12 400</td>
```

`.tnum` живе в `tailwind-preset.js` поряд з `.text-style-*`.
Старий `.tabular-nums` (визначений у `apps/web/src/styles/base.css`)
лишається back-compat-аліасом.

### Legacy `.text-*` шкала (tier-2) — видалена

Другої шкали більше немає. `.text-display` / `.text-display-stat` /
`.text-display-hero` / `.text-h1…h3` / `.text-body` / `.text-body-sm` /
`.text-caption` / `.text-eyebrow` / `.text-meta` / `.text-micro` жили в
`apps/web/src/styles/utilities.css` паралельно до `.text-style-*` — два
«display hero», два caption і два набори заголовків означали, що однакова
роль на різних екранах отримувала різний розмір. У D8-sweep (цикл 5) усі
31 вживання переведено на ролі вище; на місці шкали в `utilities.css`
лишився лише tombstone-коментар («Legacy типографічна шкала — ВИДАЛЕНА»).
Правила `sergeant-design/prefer-text-style` теж більше немає (retired
ADR-0081), тож повернення legacy-класу механічно не ловиться — лише
review; механічно гейтиться тільки 12px-floor
(`scripts/check-design-conventions.mjs`).

Вага:

- `font-medium` (500) — секундарний акцент
- `font-semibold` (600) — дефолт заголовків
- `font-bold` (700) — заголовки й головне число

Числа завжди з `tabular-nums` у таблицях / статистиках.

### Заборонено: arbitrary `text-[Npx]` / `text-[Nrem]`

Ad-hoc `text-[12px]` / `text-[40px]` / `text-[2.5rem]` обходять
`text-style-*` — це призводить до vertical-rhythm-дрифту і регресій типу 8 px підпису
поверх трояндового фону (нижче WCAG-комфорту). Дизайн-конвенція — tokens +
review (колишнє lint-правило `no-arbitrary-text-size` retired ADR-0081):
будь-яке `text-[N(px|rem|em)]` — знахідка для design-review.

DS-примітиви, які власне визначають raw-px-токени (`Button`, `Input`,
`Badge`, `Stat`, `SectionHeading`, `Label`, `Toast`, `Skeleton`, `Tabs`,
`Segmented`, `Card`), звільнено від конвенції, бо вони — джерело істини
для самих утиліт.

### Довгий текст

Компонента `Prose` в `apps/web/src` **немає** (і в barrel
`@shared/components/ui` теж). Довгий текст набирається ролями напряму —
`.text-style-body` для абзаців, `.text-style-caption text-muted` для
підписів — а ширину рядка обмежує Tailwind `max-w-prose` на самому
елементі (так робить, наприклад, `core/DesignShowcase`). Окремого токена
`--max-line-length` немає.

### Do / Don't — гайдлайни ієрархії

- Один `display` на екран: це головне число. Заголовок екрана `headline`, секції `title`.
- Під `display` стоїть `label`, який пояснює число. Ярлик над числом дозволений лише на тинті hero.
- Речення, яке людина має прочитати, набирай щонайменше `label`; `caption` лишай меті й часу (гейт `no-sentence-in-caption`).
- `text-2xs` поза осями графіка це порушення.
- Старі імена (`title-lg`, `subtitle`, `body-lg`, `body-sm`, `hero`, `display-hero`) не зареєстровані, клас мовчки не спрацює.
