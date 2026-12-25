#!/usr/bin/env node
// scripts/check-ui-canon-ratchet.mjs
//
// Храповик канонічного UI-API в `apps/web/src`.
//
// ЩО МІРЯЄ І ЧОМУ САМЕ ТАК. Дев'ятнадцять метрик, усі — «скільки місць вживає
// НЕканонічний спосіб зробити те, що має канонічний»:
//
//   1. `legacyButton`  — легасі-варіанти `<Button>` (`primary`, `secondary`,
//      `danger`, `finyk-soft`, …) і проп `module=`. Канон — `(variant, tone)`,
//      де `variant` ∈ solid|soft|outline|ghost|text. З 2026-11-22 тип
//      `ButtonVariantLegacy` і проп `module` знято з `Button.tsx`, тож
//      typecheck ловить їх першим; метрика лишається страховкою (бюджет 0)
//      для місць, куди tsc не дивиться (каст `as`, нетипізований виклик).
//   2. `handRolledFocusRing` — рукописний `focus-visible:ring-2` там, де є
//      готова утиліта `.focus-ring`.
//   3. `offCanonRingOpacity` — `ring-focus` із непрозорістю, відмінною від
//      канонічної (і без суфікса теж: це 1.0, а не дефолт). CSS виключено —
//      там ВИЗНАЧЕННЯ утиліт, а не call-site-и.
//   4. `numericIconSize` — `<Icon size={N}>`, де N збігається з токеном шкали.
//      Позашкальні числа легальні: числовий API лишається для one-off.
//   5. `cyrillicJsxAllowlist` — записи в `apps/web/eslint.i18n-allowlist.json`,
//      тобто файли, яким дозволено кирилицю в JSX-літералах повз каталог
//      `@shared/i18n`. Міряється не скан джерел, а сам список: правило
//      `no-cyrillic-jsx-literal` стоїть у `warn`, і єдиний спосіб не
//      червоніти — дописати файл сюди. Так список ріс 239 → 300 за літо.
//   6. `heroInkAlpha` — `text-hero-ink/NN`, альфа на ТЕКСТОВОМУ чорнилі
//      hero-картки. З 2026-10-01 baseline = 0 і це ЗАБОРОНА, а не стеля:
//      рішення власника по аудиту контрасту (A9) — «чорнило без альфи»,
//      ієрархію тримають кегль і вага. Декор (`bg-`/`border-`/`stroke-
//      hero-ink/NN`) метрика не чіпає.
//
//   7. `hoverMotion` — `hover:scale-*`, `active:scale-*`, `hover:-translate-y-*`,
//      `hover:shadow-glow*` (з будь-яким префіксом-варіантом: `group-hover:`,
//      `md:hover:` тощо). Рух на hover/press не входить у канон.
//   8. `enterMotion` — вхідна анімація: класи `animate-stagger-in`, `page-enter`
//      і JSX-використання `<StaggerChild`. Саму обгортку (імпорт, визначення)
//      не рахуємо, лише call-site-и.
//   9. `glass` — `backdrop-blur-*` (будь-який суфікс, включно з голим
//      `backdrop-blur`).
//  10. `bigRadius` — `rounded-xl|2xl|3xl|full` і їхні сторонні форми
//      (`rounded-t-2xl`, `rounded-tl-xl`, `rounded-ss-full`, …), з будь-яким
//      префіксом-варіантом. `rounded-full` легальний лише у файлах з
//      `ROUNDED_FULL_ALLOWLIST` (список шляхів нижче, причина на кожен).
//      Allowlist ПОФАЙЛОВИЙ, а не порядковий: у такому файлі дозволено ВСІ
//      `rounded-full`, зате `rounded-xl|2xl|3xl` рахуються скрізь. Порядковий
//      allowlist (за `// ui-canon-allow`) відхилено: це ще один спосіб
//      обійти гейт одним коментарем.
//  11. `kicker` — проп `eyebrow` (кікер) на `<SectionHeading`. Назва пропа в
//      `SectionHeading.tsx` саме `eyebrow` (супутні `eyebrowTone|As|Id` не
//      рахуються: без `eyebrow` вони безглузді). Скануємо РІВНО тег
//      `<SectionHeading`, як метрику кнопки.
//
//  12. `nativeChoice` - `type="radio"` / `type="checkbox"` у TSX (і в
//      динамічній формі `type={x ? "radio" : …}`). Канон вибору -
//      `ChoiceGroup` (`shared/components/ui/Choice.tsx`), обране заливкою
//      чорнилом. Поза метрикою лише `NATIVE_CHOICE_ALLOWLIST` (пофайлово, з
//      причиною).
//  13. `textStateLabel` - текст стану «Розгорнути» / «Згорнути» / «Обрано» як
//      видимий текст: ключі каталогу з `STATE_LABEL_KEYS` і літерали цих слів.
//      Стан несуть шеврон, заливка й `aria-expanded` / `aria-checked`, тож
//      значення всередині `aria-*` атрибута на тому ж рядку не рахується.
//      Загальні імена (`expand`, `collapse`, `selected`) рахуються лише в
//      ланцюжку від `messages` / `*Messages`, щоб не ловити `row.selected`.
//  14. `capsFormLabel` - `uppercase` або `text-style-overline` на тезі
//      `<label>` чи примітиві `<Label>` з `FormField` (у класах тега або в рядковій константі, яку тег бере
//      `className={NAME}`). Підпис поля 14 / 500 звичайним регістром, капс
//      лише на тинті hero, а там `<label>` немає.
//  15. `rawInput` - голий тег `<input>` / `<textarea>` / `<select>` у TSX.
//      Канон поля - примітиви `Input` / `Textarea` / `Select`
//      (`shared/components/ui/Input.tsx`, `Select.tsx`): межа `border-control`
//      (3:1), фокус межею й `inset-ring` чорнилом, 48 px, підпис 14 / 500. Поза
//      метрикою: теги з `type="file"` / `type="hidden"` (не поле вводу),
//      теги в рядкових літералах і файли з `RAW_INPUT_ALLOWLIST` (пофайлово,
//      з причиною; самі примітиви там теж). Спека
//      docs/work/specs/planning/raw-input-to-primitive.md. З 2026-10-23
//      метрика = 0 і стоїть у `ZERO_ONLY_METRICS` (заборона без боргу).
//
//  16. `nativeSelect` - сирий `<select` у TSX поза `NATIVE_SELECT_ALLOWLIST`.
//      Канон - `Select` або `ChoiceGroup rows`. Перетинається з `rawInput`:
//      та міряє всі голі поля, ця - лише вибір, за спекою v3.2.
//  17. `overlineOutsideHero` - `text-style-overline` у файлі без hero-контексту
//      (`HERO_CONTEXT_RE`: тинт модуля, `-tint-label` або hero-картка) і поза
//      `OVERLINE_ALLOWLIST`. Заголовок секції 20 / 700 звичайним регістром.
//  18. `hueOnButton` - `<Button tone=` / `variant=` модуля або `<button>` із
//      заливкою `bg-{модуль}(-strong)` поза hero-контекстом. Головна дія -
//      `solid` чорнилом.
//  19. `addActionsPerRoute` - кожна кнопка «Додати» / «+» понад одну на
//      маршрут. Рахує DOM знімального прогону (`ADD_ACTIONS_OUT`), не скан;
//      замір лежить у `.tech-debt/add-actions-per-route.json`.
//  20. `collapsedSection` - `<CollapsibleSection` на продуктових екранах. Не
//      заборона: згорнутими лишаються рідкісне й допоміжне. Стеля стежить,
//      щоб головний вміст не ховали за розкриттям (правило 4 у
//      docs/design/design/screen-rules.md). `DesignShowcase` не рахується.
//  21. `decorGradient` - градієнт Tailwind (`bg-linear-*`, `bg-gradient-*`,
//      `bg-radial*`, `bg-conic*`) або `*-gradient(` у класі, інлайн-стилі чи
//      CSS поза `GRADIENT_ALLOWLIST`. Заборона (рішення власника 2026-12-24): у вебі
//      лишаються тільки службові, край прокрутки й мерехтіння скелета.
//
// Метрики 16-18 (redesign v3.2 PR1, спека
// docs/work/specs/planning/redesign-v3-2.md § Гейти) народились нулями і
// стоять у `ZERO_ONLY_METRICS`. Метрика 19 у PR1 мала лише baseline (24),
// PR2 звів її в 0, і вона теж заборона.
//
// Метрики 12-14 (redesign v3.1 PR2, спека
// docs/work/specs/planning/redesign-v3-1.md § Гейти) скануються лише в `.tsx`
// і стартують зі стелі = факт, потім лише вниз. PR6 (2026-10-22) звів усі три
// в нуль, і тепер це заборони без baseline-боргу: `ZERO_ONLY_METRICS` валить
// гейт, якщо в бюджеті для них стоїть щось, крім 0, тож ні `--update`, ні
// ручна правка JSON не повертають стелю.
//
// Нові метрики 7-11 (CSS не скануємо: там ВИЗНАЧЕННЯ утиліт) стартують зі
// стелі = факт на момент заведення, потім лише вниз. Без запису в
// `.tech-debt/ui-canon-budget.json` гейт падає голосно (exit 1, «немає
// baseline»), а не приймає поточне значення: стартове число вписується
// `--update` не вміє (воно лише ЗНИЖУЄ), тож перший baseline нових ключів
// пишеться руками разом з абзацом у `rationale`.
//
// Додаєш метрику — це рівно пʼять місць (константа канону → гілка скану →
// ключ у лічильниках → число + абзац у бюджеті → вивід і тести), і обовʼязково
// break-тест. Покроково: docs/start/instructions/unify-ui-to-canon.md.
//
// ЧОМУ ХРАПОВИК, А НЕ ЗАБОРОНА. Заборонити все одразу не можна: фокус-рамку
// свідомо не мігрували цим раундом (256 дрібних правок у розмітці, кожна з
// ризиком зачепити верстку, і жодна не видна користувачу окремо — див.
// § Поза скоупом у docs/work/specs/c-section-consistency-migration.md).
// Але саме ЗРОСТАННЯ і є проблемою: замір 2026-09-16 показав +14 рукописних
// рамок за три дні звичайної роботи. Причина не в тому, що хтось наплутав, а
// в тому, що кожен новий код копіює найближчий сусідній. Храповик розриває
// саме це: стелю можна лише опускати.
//
// Форма — та сама, що в `.tech-debt/dead-doc-links-budget.json`, і вона вже
// довела себе: борг мертвих посилань упав 469 → 468 без окремого проєкту,
// просто тому, що PR, який чіпав ті файли, заодно їх полагодив.
//
// Запуск:   node scripts/check-ui-canon-ratchet.mjs
// Оновити:  node scripts/check-ui-canon-ratchet.mjs --update   (лише вниз)

import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..");
const WEB_SRC = resolve(REPO_ROOT, "apps", "web", "src");
const BUDGET_PATH = resolve(REPO_ROOT, ".tech-debt", "ui-canon-budget.json");
export const ADD_ACTIONS_PATH = resolve(
  REPO_ROOT,
  ".tech-debt",
  "add-actions-per-route.json",
);
export const I18N_ALLOWLIST_PATH = resolve(
  REPO_ROOT,
  "apps",
  "web",
  "eslint.i18n-allowlist.json",
);

/** Легасі-union з `Button.tsx` — усе, що НЕ є emphasis-словом. */
/**
 * Канонічна непрозорість фокус-токена. Обрана НЕ смаком, а заміром: із семи
 * живих варіантів `/45` стоїть у 124 місцях проти 21 у наступного. Тобто це
 * не «новий стандарт», який треба розкотити, а той, що вже де-факто є.
 */
export const CANON_RING_OPACITY = "45";

/**
 * Числові розміри іконок, які ТОЧНО збігаються з токеном шкали `ICON_SIZES`
 * (`Icon.tsx`). Докстрінг самого компонента каже «new code should prefer the
 * tokens», але конвенція без механізму трималась лише на рев'ю — і не
 * втрималась: 329 викликів сиділи на числах при 845 на токенах.
 *
 * Позашкальні числа (9, 10, 11, 13, 15, 18, 22, 26, 28, 32) СЮДИ НЕ ВХОДЯТЬ:
 * той самий докстрінг лишає числовий API «for one-off cases», і вимагати
 * токен там, де токена немає, означало б вимагати зміни вигляду.
 */
export const ICON_SIZE_TOKENS = {
  12: "xs",
  14: "sm",
  16: "md",
  20: "lg",
  24: "xl",
};

/**
 * Службові градієнти: край прокрутки барабана, мерехтіння скелета і маска, що
 * ріже смужку дня на поділки (видимого переходу кольору немає).
 */
export const GRADIENT_ALLOWLIST = [
  "apps/web/src/modules/routine/components/DayProgress.tsx",
  "apps/web/src/shared/components/ui/Skeleton.tsx",
  "apps/web/src/shared/components/ui/WheelPicker.tsx",
  "apps/web/src/styles/components.css",
];

/**
 * Файли, де `rounded-full` легальний (форма об'єкта кругла за змістом, а не
 * за смаком). Шляхи від кореня репо, з прямими слешами. Новий запис - лише з
 * причиною.
 */
export const ROUNDED_FULL_ALLOWLIST = [
  // Оптимізований аватар — коло за змістом; фото-панелі мають радіус panel.
  "apps/web/src/shared/components/ui/OptimizedImage.tsx",
  // Скелет аватара повторює його круглу форму; інші скелети мають H-радіуси.
  "apps/web/src/shared/components/ui/Skeleton.tsx",
  // Канонічні кружки стану звички, 22 px у зоні 44 px (мова H).
  "apps/web/src/modules/routine/components/HabitStateButton.tsx",
  "apps/web/src/modules/routine/components/habits/HabitListItem.tsx",
  // Точка діаграми розсіювання: один кружок це один спільний день.
  "apps/web/src/core/insights/LinkScatter.tsx",
  // Кругле кільце завантаження (animate-spin); інші форми переведено на H.
  "apps/web/src/core/hub/search/InlineAiRail.tsx",

  // аватар: круг і бейдж статусу на ньому
  "apps/web/src/shared/components/ui/Avatar.tsx",
  // спінер: кругле кільце
  "apps/web/src/shared/components/ui/Spinner.tsx",
  // індикатор pull-to-refresh: круглий спінер
  "apps/web/src/shared/components/ui/PullToRefreshIndicator.tsx",
  // чекбокс-кружок і конфеті-крапки
  "apps/web/src/shared/components/ui/AnimatedCheckbox.tsx",
  // перемикач: трек і кругла ручка
  "apps/web/src/shared/components/ui/Switch.tsx",
  // кружки звичок у місячній сітці Рутини
  "apps/web/src/modules/routine/components/RoutineCalendarMonthGrid.tsx",
];

/**
 * Файли, де нативний radio / checkbox легальний. Шляхи від кореня репо.
 * Новий запис - лише з причиною.
 */
export const NATIVE_CHOICE_ALLOWLIST = [
  // Сам примітив вибору.
  "apps/web/src/shared/components/ui/Choice.tsx",
  // Перемикач: прихований `sr-only` checkbox під `role="switch"`, не вибір.
  "apps/web/src/shared/components/ui/Switch.tsx",
];

/**
 * Файли, де нативний `<select>` легальний. Шляхи від кореня репо.
 * Новий запис - лише з причиною.
 */
export const NATIVE_SELECT_ALLOWLIST = [
  // Сам примітив: стилізована обгортка над нативним `<select>`.
  "apps/web/src/shared/components/ui/Select.tsx",
];

/**
 * Hero-контекст модуля: файл, що малює тинт модуля або hero-картку. Лише там
 * легальні капс-оверлайн і кнопка в hue модуля (redesign v3.2, позиції 09, 18).
 * Межа пофайлова, як у `ROUNDED_FULL_ALLOWLIST`: компонент hero це і є файл.
 */
export const HERO_CONTEXT_RE =
  /\b(?:bg-(?:finyk|fizruk|routine|nutrition)-tint|text-(?:finyk|fizruk|routine|nutrition)-tint-label)\b|prominence=["']hero["']/;

/**
 * Файли, де капс-оверлайн легальний поза тинтом. Шляхи від кореня репо
 * (префікс теки закінчується слешем). Новий запис - лише з причиною.
 */
export const OVERLINE_ALLOWLIST = [
  // Слайди історії тижня: повноекранний суцільний фон модуля, тобто hero.
  "apps/web/src/core/stories/components/slides/",
];
const MODULE_HUE = "finyk|fizruk|routine|nutrition";

/**
 * Файли, де сирий `<input>` / `<textarea>` / `<select>` легальний. Шляхи від
 * кореня репо, пофайлово: виняток на всю теку `shared/components/ui/` пускав
 * би голе поле в будь-який новий спільний компонент. Новий запис - лише з
 * причиною. Поля поза примітивами беруть з них межу й фокус (`border-control`,
 * `fieldFocus`), рішення власника 2026-10-23.
 */
export const RAW_INPUT_ALLOWLIST = [
  // Самі примітиви поля: нативний тег і є їхньою реалізацією.
  "apps/web/src/shared/components/ui/Input.tsx",
  "apps/web/src/shared/components/ui/Select.tsx",
  // Перемикач: прихований `sr-only` checkbox під `role="switch"`, не поле.
  "apps/web/src/shared/components/ui/Switch.tsx",
  // Рядок пошуку палітри команд: без рамки всередині власної панелі.
  "apps/web/src/shared/components/ui/CommandPaletteUI.tsx",
  // Поле чату з Сержантом: авторозмір, кнопки голосу й відправки всередині.
  "apps/web/src/core/components/ChatInput.tsx",
  // Пошук хаба в шапці: власна форма рядка пошуку з іконкою й очищенням.
  "apps/web/src/core/hub/search/SearchInput.tsx",
  // Пошук у каталозі можливостей Сержанта, та сама форма рядка пошуку.
  "apps/web/src/core/AssistantCataloguePage.tsx",
  // Прихований `sr-only` інпут, що ловить PIN з цифрової клавіатури екрана.
  "apps/web/src/core/security/AppLock.tsx",
];

/**
 * Ключі каталогу `@shared/i18n`, значення яких «Розгорнути», «Згорнути» або
 * «Обрано». Звірку з каталогом тримає тест храповика: новий такий ключ без
 * запису тут валить його.
 */
export const STATE_LABEL_KEYS = [
  "expand",
  "collapse",
  "selected",
  "collapseCta",
  "collapseDetails",
  "collapseFieldsLabel",
  "selectedLabel",
];
const GENERIC_STATE_KEYS = new Set(["expand", "collapse", "selected"]);
export const STATE_LABEL_WORDS = ["Розгорнути", "Згорнути", "Обрано"];

/**
 * Метрики-заборони: бюджет мусить бути рівно 0 (redesign v3.1 PR6). Інакше
 * перевищення дозволяв би один рядок у JSON, а не зміна коду.
 */
export const ZERO_ONLY_METRICS = [
  "nativeChoice",
  "textStateLabel",
  "capsFormLabel",
  "nativeSelect",
  "overlineOutsideHero",
  "hueOnButton",
  "rawInput",
  "addActionsPerRoute",
  "decorGradient",
];

export function zeroOnlyViolations(budgets) {
  return ZERO_ONLY_METRICS.filter((k) => budgets[k] !== 0);
}

export const LEGACY_BUTTON_VARIANTS = [
  "primary",
  "primary-ink",
  "secondary",
  "danger",
  "destructive",
  "success",
  "finyk",
  "fizruk",
  "routine",
  "nutrition",
  "finyk-soft",
  "fizruk-soft",
  "routine-soft",
  "nutrition-soft",
];

/**
 * Індекси, що лежать усередині рядка або коментаря.
 *
 * Не косметика: без цього гейт рахував би `<Button>` у тексті помилки
 * (`DropdownMenu.tsx` кидає «must be a single React element (e.g.
 * <Button>…</Button>)») як живий call-site. Саме на цьому спіткнувся
 * codemod цієї ж міграції, і повторювати помилку в гейті не можна — гейт,
 * який рахує неіснуючі місця, гірший за відсутній.
 */
export function maskedRanges(s) {
  const bad = new Array(s.length).fill(false);
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    const c2 = s[i + 1];
    if (c === "/" && c2 === "/") {
      while (i < s.length && s[i] !== "\n") bad[i++] = true;
      continue;
    }
    if (c === "/" && c2 === "*") {
      const st = i;
      i += 2;
      while (i < s.length && !(s[i] === "*" && s[i + 1] === "/")) i++;
      i = Math.min(i + 2, s.length);
      for (let k = st; k < i; k++) bad[k] = true;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const q = c;
      const st = i;
      i++;
      while (i < s.length) {
        if (s[i] === "\\") {
          i += 2;
          continue;
        }
        if (s[i] === q) {
          i++;
          break;
        }
        i++;
      }
      for (let k = st; k < i; k++) bad[k] = true;
      continue;
    }
    i++;
  }
  return bad;
}

/**
 * Кінець відкривного JSX-тега: `>` на глибині фігурних дужок 0, поза рядками.
 *
 * Потрібен, бо метрику треба міряти РІВНО на `<Button>`. Перша версія гейта
 * шукала `variant="danger"` де завгодно й нарахувала 203 «легасі-кнопки» —
 * серед них `EmptyState`, `Badge`, `Banner`, `ProgressBar`, у яких
 * `variant="danger"` є ЇХНІМ власним канонічним API. Гейт, що червоніє на
 * чужому компоненті, блокує легальний код і привчає обходити себе.
 */
export function tagEnd(s, start) {
  let i = start;
  let brace = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '"' || c === "'" || c === "`") {
      const q = c;
      i++;
      while (i < s.length) {
        if (s[i] === "\\") {
          i += 2;
          continue;
        }
        if (s[i] === q) break;
        i++;
      }
      i++;
      continue;
    }
    if (c === "{") {
      brace++;
      i++;
      continue;
    }
    if (c === "}") {
      brace--;
      i++;
      continue;
    }
    if (c === ">" && brace === 0) return i;
    i++;
  }
  return -1;
}

/**
 * Гасить КОМЕНТАРІ (не рядки) пробілами тієї ж довжини.
 *
 * Потрібне всередині вирізаного тега: JSX дозволяє `// коментар` між
 * пропами, і перша версія гейта порахувала за живий проп рядок
 * `// module="finyk" → \`finyk\`` з пояснення в `ReceiptScanSheet`. Рядкові
 * літерали гасити не можна — у них живуть самі значення пропів.
 */
export function blankComments(s) {
  let out = "";
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    const c2 = s[i + 1];
    if (c === "/" && c2 === "/") {
      while (i < s.length && s[i] !== "\n") {
        out += " ";
        i++;
      }
      continue;
    }
    if (c === "/" && c2 === "*") {
      const st = i;
      i += 2;
      while (i < s.length && !(s[i] === "*" && s[i + 1] === "/")) i++;
      i = Math.min(i + 2, s.length);
      for (let k = st; k < i; k++) out += s[k] === "\n" ? "\n" : " ";
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const q = c;
      out += c;
      i++;
      while (i < s.length) {
        if (s[i] === "\\") {
          out += s[i] + (s[i + 1] ?? "");
          i += 2;
          continue;
        }
        out += s[i];
        if (s[i] === q) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** Рахує обидві метрики в одному тексті. Повертає масив влучань із рядками. */
export function scanSource(relPath, src) {
  const hits = [];
  const masked = maskedRanges(src);
  const lineOf = (idx) => src.slice(0, idx).split("\n").length;

  // ── 1. легасі-кнопка — РІВНО в тегах `<Button>`, не деінде ──
  const legacySet = new Set(LEGACY_BUTTON_VARIANTS);
  const btnRe = /<Button\b/g;
  let m;
  while ((m = btnRe.exec(src))) {
    if (masked[m.index]) continue;
    const end = tagEnd(src, m.index + m[0].length);
    if (end === -1) continue;
    const tag = blankComments(src.slice(m.index, end + 1));
    const line = lineOf(m.index);

    const v = tag.match(/\svariant=("([^"]*)"|'([^']*)')/);
    const value = v ? (v[2] ?? v[3]) : null;
    if (value !== null && legacySet.has(value)) {
      hits.push({
        metric: "legacyButton",
        file: relPath,
        line,
        detail: `variant="${value}" — легасі; канон: (variant, tone)`,
      });
    }
    if (/\smodule=("[^"]*"|'[^']*'|\{)/.test(tag)) {
      hits.push({
        metric: "legacyButton",
        file: relPath,
        line,
        detail: "проп `module=` знято 2026-11-22; канон: `tone`",
      });
    }
  }

  // ── 2. рукописна фокус-рамка ──
  // Гасимо САМЕ коментарі, не рядки. Метрика кнопки маскує і те, і те
  // (`maskedRanges`), бо `<Button` у коді ніколи не є рядковим літералом —
  // а фокус-класи, навпаки, ЖИВУТЬ усередині `className="…"`. Спроба
  // перевикористати ту саму маску обвалила замір 235 → 7: гейт перестав
  // бачити власний предмет і при цьому лишився зеленим. Тобто маска не
  // «трохи сувора», вона вимикає перевірку — рівно та форма мовчазного
  // гейта, проти якої цей файл і написаний.
  //
  // Навіщо гасити коментарі взагалі: `routineIconButton.ts` описує, що
  // `.focus-ring` у `WeekDayStrip` підміняв успадкований
  // `focus-visible:ring-2` — тобто файл, який рукописну рамку ПРИБИРАЄ,
  // сирий скан рахував як такий, що її додає, і вимагав ратчет угору на
  // борг, якого не існує.
  const ringSrc = blankComments(src);
  const norm = relPath.replaceAll("\\", "/");
  const simple = (metric, re, detail) => {
    for (const x of ringSrc.matchAll(re)) {
      hits.push({
        metric,
        file: relPath,
        line: lineOf(x.index),
        detail: detail(x[0]),
      });
    }
  };
  // ── 21. декоративний градієнт ──
  // До виходу для CSS: `linear-gradient(` чи `@apply bg-linear-*` у стилях
  // малює градієнт так само, як клас у розмітці.
  if (
    !GRADIENT_ALLOWLIST.includes(norm) &&
    !norm.includes("/DesignShowcase/")
  ) {
    simple(
      "decorGradient",
      /(?<![\w-])bg-(?:linear-|gradient-|radial|conic)[\w-]*|(?:linear|radial|conic)-gradient\(/g,
      (t) => `${t} - декоративний градієнт заборонено (brandbook § Градієнти)`,
    );
  }

  const ringRe = /focus-visible:ring-2/g;
  while ((m = ringRe.exec(ringSrc))) {
    hits.push({
      metric: "handRolledFocusRing",
      file: relPath,
      line: lineOf(m.index),
      detail: "рукописна фокус-рамка; канон: утиліта `focus-ring`",
    });
  }

  // ── 3. непрозорість фокус-токена ──
  // Знахідка PR-C4, друга її половина — та, що лишилась живою після того, як
  // HC-ширину полагодили механізмом (`theme.css:1573` доводить
  // `--focus-ring-width` до рукописних кілець, тож a11y-розриву вже немає).
  // Один і той самий токен `ring-focus` пишуть СІМОМА рівнями непрозорості:
  // `/45` 124 рази, без суфікса 21, `/60` 14, `/30` 12, `/50` 5, `/40` 2,
  // `/25` 1. Жодна з цих сімок не є рішенням — це наслідок того, що новий код
  // копіює найближчий сусідній, а сусід трапляється який завгодно.
  //
  // Міряємо САМЕ `ring-focus`, не модульні тони (`ring-finyk`,
  // `ring-nutrition/60`, `ring-fizruk/50`): там різниця може бути задумом, бо
  // акцент модуля має власну насиченість. Звужувати чуже — рівно та помилка,
  // через яку перша версія метрики кнопки дала 203 хибні влучання на
  // `EmptyState` і `Badge`.
  //
  // Без суфікса — це НЕ «дефолт», а непрозорість 1.0, тобто найгучніший
  // варіант із семи.
  //
  // CSS не скануємо: там живуть ВИЗНАЧЕННЯ утиліт, а не call-site-и. `.input-focus`
  // у `utilities.css` стоїть на `/30` навмисно — це інша роль (кільце БЕЗ офсету,
  // щоб читалось усередині заповненого поля), і його модульні побратими свідомо
  // на `/25`. Порахувати визначення як дрейф — та сама помилка, що дала 203 хибні
  // влучання на `EmptyState` у першій версії метрики кнопки: гейт міряв чужий
  // канон своєю міркою.
  if (relPath.endsWith(".css")) return hits;

  const opacityRe = /focus-visible:ring-focus(?:\/(\d+))?(?![\w/-])/g;
  while ((m = opacityRe.exec(ringSrc))) {
    if (m[1] === CANON_RING_OPACITY) continue;
    hits.push({
      metric: "offCanonRingOpacity",
      file: relPath,
      line: lineOf(m.index),
      detail: m[1]
        ? `ring-focus/${m[1]} — канон \`ring-focus/${CANON_RING_OPACITY}\``
        : `ring-focus без суфікса (непрозорість 1.0) — канон \`ring-focus/${CANON_RING_OPACITY}\``,
    });
  }

  // ── 4. числовий розмір іконки там, де є токен ──
  // Скануємо РІВНО теги `<Icon`, як і метрика кнопки: `size={16}` є в інших
  // компонентів (`IconButton`, `Avatar`), і в них власний API без цієї шкали.
  const iconRe = /<Icon\b/g;
  while ((m = iconRe.exec(ringSrc))) {
    const end = tagEnd(ringSrc, m.index + 5);
    if (end < 0) continue;
    const tag = ringSrc.slice(m.index, end + 1);
    for (const hit of tag.matchAll(/\bsize=\{(\d+)\}/g)) {
      const token = ICON_SIZE_TOKENS[Number(hit[1])];
      if (!token) continue;
      hits.push({
        metric: "numericIconSize",
        file: relPath,
        line: lineOf(m.index),
        detail: `size={${hit[1]}} — канон \`size="${token}"\``,
      });
    }
    iconRe.lastIndex = end + 1;
  }

  // ── 5. альфа на `hero-ink` ──
  // Знахідка WF-23 (аудит шуму 2026-09-16) і найдорожча з усіх: полагодити
  // ОДИН файл було мало. `hero-ink` (#fdf9f3) лежить на геро-градієнті
  // модуля, і кожен крок непрозорості підмішує в чорнило колір фону. Замір
  // на СВІТЛОМУ (гіршому) кінці кожного з чотирьох градієнтів:
  //
  //   альфа   finyk   fizruk  routine  nutrition
  //   /100    5.22    5.11    5.04     4.67
  //   /95     4.88    4.78    4.72     4.39  ← вже провал
  //   /90     4.55    4.46    4.41     4.12
  //   /80     3.95    3.87    3.83     3.62
  //   /70     3.40    3.33    3.31     3.15
  //   /60     2.90    2.85    2.84     2.73
  //
  // Поріг AA для 12-14px тексту — 4.5:1, тож на nutrition не проходить
  // навіть повна непрозорість із запасом. Жоден чинний гейт цього не
  // бачив: ESLint-правило `no-opacity-on-text-token` не знає токена
  // `hero-ink`, контрастний тест у `design-tokens` міряє лише 100%-пари,
  // а axe на `/pricing` дає `incomplete` замість `violation`, бо фон —
  // `linear-gradient`, для якого він не вміє визначити колір тла.
  //
  // З 2026-10-01 метрика — ЗАБОРОНА, а не стеля над боргом: рішення
  // власника по аудиту контрасту (A9) — «чорнило без альфи», baseline = 0.
  // Було 20 місць; їх прибрано, ієрархію тримають кегль і вага, градієнт
  // не чіпали. Сканер ловить ЛИШЕ текстову утиліту `text-hero-ink/NN`:
  // декор (доріжка кільця `stroke-hero-ink/20`, ink-wash `bg-hero-ink/10`,
  // `border-hero-ink/20`) не текст, до порога 4.5:1 не підлягає й
  // метрикою не рахується. Нова альфа на текстовому чорнилі валить гейт.
  const heroInkRe = /text-hero-ink\/(\d+)/g;
  while ((m = heroInkRe.exec(ringSrc))) {
    hits.push({
      metric: "heroInkAlpha",
      file: relPath,
      line: lineOf(m.index),
      detail: `text-hero-ink/${m[1]} — альфа на геро-чорнилі заборонена (A9, 2026-10-01): бери \`text-hero-ink\` і тримай ієрархію кеглем/вагою`,
    });
  }

  // ── 7-11. рух, скло, радіуси, кікер ──
  // Без `blankComments` була б та сама фантомна згадка в докстрінгах; рядки
  // не гасимо: класи живуть у `className="…"`.
  simple(
    "hoverMotion",
    /(?:hover|active):(?:scale|-translate-y|shadow-glow)[\w.[\]/-]*/g,
    (t) => `${t} - рух/glow на hover/press поза каноном`,
  );
  simple(
    "enterMotion",
    /animate-stagger-in|page-enter|<StaggerChild(?![\w])/g,
    (t) => `${t} - вхідна анімація поза каноном`,
  );
  simple("glass", /backdrop-blur[\w[\]-]*/g, (t) => `${t} - скло поза каноном`);
  const radiusRe =
    /(?<![\w-])rounded-(?:(?:tl|tr|bl|br|ss|se|es|ee|t|r|b|l|s|e)-)?(xl|2xl|3xl|full)(?![\w-])/g;
  const fullOk = ROUNDED_FULL_ALLOWLIST.includes(norm);
  for (const x of ringSrc.matchAll(radiusRe)) {
    if (x[1] === "full" && fullOk) continue;
    hits.push({
      metric: "bigRadius",
      file: relPath,
      line: lineOf(x.index),
      detail: `${x[0]} - великий радіус поза каноном (rounded-full лише з ROUNDED_FULL_ALLOWLIST)`,
    });
  }
  const headingRe = /<SectionHeading(?![\w])/g;
  while ((m = headingRe.exec(ringSrc))) {
    const end = tagEnd(ringSrc, m.index + m[0].length);
    if (end < 0) continue;
    if (/\seyebrow(?=[=\s/>{])/.test(ringSrc.slice(m.index, end + 1))) {
      hits.push({
        metric: "kicker",
        file: relPath,
        line: lineOf(m.index),
        detail: "проп `eyebrow` (кікер) на <SectionHeading> поза каноном",
      });
    }
    headingRe.lastIndex = end + 1;
  }

  if (relPath.endsWith(".tsx")) hits.push(...stateHits(relPath, ringSrc));
  hits.push(...affordanceHits(relPath, ringSrc));
  return hits;
}

/** Метрики 16-18 (redesign v3.2 PR1) і 20. `src` - текст із погашеними коментарями. */
function affordanceHits(relPath, src) {
  const hits = [];
  const norm = relPath.replaceAll("\\", "/");
  const lineOf = (idx) => src.slice(0, idx).split("\n").length;
  const push = (metric, idx, detail) =>
    hits.push({ metric, file: relPath, line: lineOf(idx), detail });
  const hero = HERO_CONTEXT_RE.test(src);

  if (relPath.endsWith(".tsx") && !norm.includes("/DesignShowcase/")) {
    for (const x of src.matchAll(/<CollapsibleSection(?![\w-])/g)) {
      push(
        "collapsedSection",
        x.index,
        "нова згорнута секція - головний вміст показуй одразу (screen-rules, правило 4)",
      );
    }
  }

  if (relPath.endsWith(".tsx") && !NATIVE_SELECT_ALLOWLIST.includes(norm)) {
    for (const x of src.matchAll(/<select(?![\w-])/g)) {
      push(
        "nativeSelect",
        x.index,
        "сирий <select> - канон: Select (shared/components/ui/Select.tsx) або ChoiceGroup rows",
      );
    }
  }

  if (!hero && !OVERLINE_ALLOWLIST.some((p) => norm.startsWith(p))) {
    for (const x of src.matchAll(/(?<![\w-])text-style-overline(?![\w-])/g)) {
      push(
        "overlineOutsideHero",
        x.index,
        "text-style-overline поза hero-тинтом - заголовок секції 20 / 700 звичайним регістром",
      );
    }
  }

  if (hero || !relPath.endsWith(".tsx")) return hits;
  const toneRe = new RegExp(
    `\\s(?:tone=\\{?["'](${MODULE_HUE})["']|variant=["'](${MODULE_HUE})(?:-soft)?["'])`,
  );
  const fillRe = new RegExp(
    `(?<![\\w-])bg-(${MODULE_HUE})(?:-strong)?(?![\\w/-])`,
  );
  const tagRe = /<(Button|button)(?![\w-])/g;
  let m;
  while ((m = tagRe.exec(src))) {
    const end = tagEnd(src, m.index + m[0].length);
    if (end < 0) continue;
    const tag = src.slice(m.index, end + 1);
    const hit = m[1] === "Button" ? tag.match(toneRe) : tag.match(fillRe);
    if (hit) {
      push(
        "hueOnButton",
        m.index,
        `${hit[0].trim()} на <${m[1]}> поза hero - головна дія solid чорнилом`,
      );
    }
    tagRe.lastIndex = end + 1;
  }
  return hits;
}

/** Метрики 12-14. `src` - текст із погашеними коментарями. */
function stateHits(relPath, src) {
  const hits = [];
  const norm = relPath.replaceAll("\\", "/");
  const lineOf = (idx) => src.slice(0, idx).split("\n").length;
  const push = (metric, idx, detail) =>
    hits.push({ metric, file: relPath, line: lineOf(idx), detail });

  if (!NATIVE_CHOICE_ALLOWLIST.includes(norm)) {
    const typeRe =
      /\btype=(?:"(radio|checkbox)"|'(radio|checkbox)'|\{[^}]*?["'](radio|checkbox)["'])/g;
    for (const x of src.matchAll(typeRe)) {
      push(
        "nativeChoice",
        x.index,
        `нативний ${x[1] ?? x[2] ?? x[3]} - канон: ChoiceGroup (shared/components/ui/Choice.tsx)`,
      );
    }
  }

  // Значення в `aria-*` на тому ж рядку - не видимий текст.
  const insideAria = (idx) => {
    const pre = src.slice(src.lastIndexOf("\n", idx - 1) + 1, idx);
    const k = pre.lastIndexOf("aria-");
    return k >= 0 && pre.lastIndexOf(">") < k;
  };
  const keyRe = new RegExp(
    `\\b(\\w+)((?:\\.\\w+)*)\\.(${STATE_LABEL_KEYS.join("|")})(?![\\w$])`,
    "g",
  );
  for (const x of src.matchAll(keyRe)) {
    if (GENERIC_STATE_KEYS.has(x[3]) && !/messages$/i.test(x[1])) continue;
    if (insideAria(x.index)) continue;
    push(
      "textStateLabel",
      x.index,
      `${x[0]} - текст стану; канон: шеврон / заливка + aria-expanded / aria-checked`,
    );
  }
  const wordRe = new RegExp(
    `(?<![\\p{L}\\p{N}_])(${STATE_LABEL_WORDS.join("|")})(?!\\p{L})`,
    "gu",
  );
  for (const x of src.matchAll(wordRe)) {
    if (insideAria(x.index)) continue;
    push(
      "textStateLabel",
      x.index,
      `«${x[1]}» - текст стану; канон: шеврон / заливка + aria-expanded / aria-checked`,
    );
  }

  const consts = new Map();
  for (const x of src.matchAll(
    /\b(?:const|let)\s+(\w+)\s*=\s*(["'`])([^"'`]*)\2/g,
  )) {
    consts.set(x[1], x[3]);
  }
  const caps = /(?<![\w-])(?:uppercase|text-style-overline)(?![\w-])/;
  const labelRe = /<[lL]abel(?![\w-])/g;
  let m;
  while ((m = labelRe.exec(src))) {
    const end = tagEnd(src, m.index + m[0].length);
    if (end < 0) continue;
    const tag = src.slice(m.index, end + 1);
    const ref = tag.match(/\sclassName=\{\s*(\w+)\s*\}/);
    if (caps.test(tag) || (ref && caps.test(consts.get(ref[1]) ?? ""))) {
      push(
        "capsFormLabel",
        m.index,
        "капс на <label> / <Label> - підпис поля 14 / 500 звичайним регістром (капс лише на тинті hero)",
      );
    }
    labelRe.lastIndex = end + 1;
  }

  if (!RAW_INPUT_ALLOWLIST.includes(norm)) {
    // Тег у рядковому літералі не рендериться. Повний `maskedRanges` тут не
    // годиться: апостроф у JSX-тексті («м'язи») відкрив би «рядок» до
    // наступної лапки й сховав справжні поля нижче. Тож лише той самий рядок
    // коду: непарна кількість однієї з лапок перед тегом = тег у рядку.
    const inLineString = (idx) => {
      const pre = src.slice(src.lastIndexOf("\n", idx - 1) + 1, idx);
      return ['"', "'", "`"].some((q) => pre.split(q).length % 2 === 0);
    };
    const fieldRe = /<(input|textarea|select)(?![\w-])/g;
    while ((m = fieldRe.exec(src))) {
      if (inLineString(m.index)) continue;
      const end = tagEnd(src, m.index + m[0].length);
      if (end < 0) continue;
      const tag = src.slice(m.index, end + 1);
      fieldRe.lastIndex = end + 1;
      if (/\stype=["'](?:file|hidden)["']/.test(tag)) continue;
      push(
        "rawInput",
        m.index,
        `голий <${m[1]}> - канон: Input / Textarea / Select (shared/components/ui)`,
      );
    }
  }
  return hits;
}

function walk(dir, acc = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "DesignShowcase" || entry === "__tests__") continue;
      walk(full, acc);
      continue;
    }
    if (!/\.(ts|tsx|css)$/.test(entry)) continue;
    if (/\.(test|spec)\.(ts|tsx)$/.test(entry)) continue;
    if (/\.stories\.(ts|tsx)$/.test(entry)) continue;
    acc.push(full);
  }
  return acc;
}

/**
 * Метрика 5 — allowlist кирилиці в JSX. Рішення власника 2026-09-16
 * (варіант B аудиту дизайн-доків): EN-локаль заморожена як фундамент, але
 * ерозія каталогу зупиняється — новий UA-рядок іде в `@shared/i18n`, а не в
 * компонент із записом сюди. Кожен запис списку — один hit, щоб звіт
 * «перевищення» називав файли, як і решта метрик.
 */
export function allowlistHits(entries) {
  if (!Array.isArray(entries)) {
    throw new Error("eslint.i18n-allowlist.json має бути масивом шляхів");
  }
  return entries.map((file, i) => ({
    metric: "cyrillicJsxAllowlist",
    file: String(file),
    line: i + 2,
    detail: "файл у allowlist `no-cyrillic-jsx-literal` — рядки повз каталог",
  }));
}

/**
 * Метрика 18 - `addActionsPerRoute` (redesign v3.2 § Гейти). Кнопки «Додати»
 * / «+» рахує DOM, а не JSX, тож число приходить зі знімального прогону
 * (`apps/web/tests/__shots__/shots.spec.ts`, `ADD_ACTIONS_OUT`) у файл
 * `ADD_ACTIONS_PATH`. Ціль - не більше однієї такої кнопки на маршрут, тож
 * кожна зайва - один hit. Файл оновлюють разом зі зміною, що чіпає кнопки.
 */
export function addActionHits(perRoute) {
  if (!perRoute || typeof perRoute !== "object" || Array.isArray(perRoute)) {
    throw new Error(
      "add-actions-per-route.json має бути обʼєктом маршрут → число",
    );
  }
  const hits = [];
  for (const [route, count] of Object.entries(perRoute)) {
    for (let i = 1; i < count; i++) {
      hits.push({
        metric: "addActionsPerRoute",
        file: ".tech-debt/add-actions-per-route.json",
        line: 0,
        detail: `маршрут ${route}: ${count} кнопок «Додати» / «+», ціль ≤ 1`,
      });
    }
  }
  return hits;
}

function collect() {
  const hits = [];
  for (const file of walk(WEB_SRC)) {
    hits.push(
      ...scanSource(relative(REPO_ROOT, file), readFileSync(file, "utf8")),
    );
  }
  hits.push(
    ...allowlistHits(JSON.parse(readFileSync(I18N_ALLOWLIST_PATH, "utf8"))),
  );
  hits.push(
    ...addActionHits(JSON.parse(readFileSync(ADD_ACTIONS_PATH, "utf8"))),
  );
  return hits;
}

export function counts(hits) {
  const out = {
    legacyButton: 0,
    handRolledFocusRing: 0,
    offCanonRingOpacity: 0,
    numericIconSize: 0,
    cyrillicJsxAllowlist: 0,
    heroInkAlpha: 0,
    hoverMotion: 0,
    enterMotion: 0,
    glass: 0,
    bigRadius: 0,
    kicker: 0,
    nativeChoice: 0,
    textStateLabel: 0,
    capsFormLabel: 0,
    nativeSelect: 0,
    overlineOutsideHero: 0,
    hueOnButton: 0,
    addActionsPerRoute: 0,
    collapsedSection: 0,
    decorGradient: 0,
    rawInput: 0,
  };
  for (const h of hits) out[h.metric]++;
  return out;
}

function main() {
  const argv = process.argv.slice(2);
  const hits = collect();
  const now = counts(hits);

  const budget = JSON.parse(readFileSync(BUDGET_PATH, "utf8"));

  // Метрика без запису в baseline проходить МОВЧКИ: `55 > undefined` — це
  // `false`, тож гейт друкує «порушень немає» і виходить нулем. Спіймано на
  // собі, коли додавали `offCanonRingOpacity`. Відсутній ключ — це не «нова
  // метрика з нульовим боргом», це вимкнена перевірка, і вона мусить падати
  // голосно, а не мовчки дозволяти.
  const missing = Object.keys(now).filter(
    (k) => typeof budget.budgets[k] !== "number",
  );
  if (missing.length) {
    console.error(
      `❌ У ${BUDGET_PATH} немає baseline для метрик: ${missing.join(", ")}.\n` +
        `   Метрика без baseline не перевіряється — додай число, а не лишай ключ порожнім.`,
    );
    return 1;
  }

  const notZero = zeroOnlyViolations(budget.budgets);
  if (notZero.length) {
    console.error(
      `❌ ${notZero.join(", ")} - заборони без baseline-боргу, бюджет мусить бути 0.\n` +
        `   Вибір - ChoiceGroup, стан - шеврон / заливка + aria, підпис поля без капсу,\n` +
        `   поле - Input / Textarea / Select, заголовок секції без капсу поза hero, головна дія чорнилом.`,
    );
    return 1;
  }

  if (argv.includes("--update")) {
    let lowered = false;
    for (const key of Object.keys(now)) {
      if (now[key] < budget.budgets[key]) {
        console.log(`↓ ${key}: ${budget.budgets[key]} → ${now[key]}`);
        budget.budgets[key] = now[key];
        lowered = true;
      } else if (now[key] > budget.budgets[key]) {
        console.log(
          `✋ ${key}: ${now[key]} > ${budget.budgets[key]} — храповик піднімати НЕ можна.`,
        );
        return 1;
      }
    }
    if (!lowered) console.log("Нічого опускати — числа збігаються з baseline.");
    else writeFileSync(BUDGET_PATH, JSON.stringify(budget, null, 2) + "\n");
    return 0;
  }

  console.log(
    `🔍 UI-канон: легасі-кнопок ${now.legacyButton} (бюджет ${budget.budgets.legacyButton}), ` +
      `рукописних фокус-рамок ${now.handRolledFocusRing} (бюджет ${budget.budgets.handRolledFocusRing}), ` +
      `неканонічної непрозорості ${now.offCanonRingOpacity} (бюджет ${budget.budgets.offCanonRingOpacity}), ` +
      `числових розмірів іконок ${now.numericIconSize} (бюджет ${budget.budgets.numericIconSize}), ` +
      `файлів у allowlist кирилиці ${now.cyrillicJsxAllowlist} (бюджет ${budget.budgets.cyrillicJsxAllowlist}), ` +
      `альфи на геро-чорнилі ${now.heroInkAlpha} (бюджет ${budget.budgets.heroInkAlpha}), ` +
      `hover/press-руху ${now.hoverMotion} (бюджет ${budget.budgets.hoverMotion}), ` +
      `вхідної анімації ${now.enterMotion} (бюджет ${budget.budgets.enterMotion}), ` +
      `скла ${now.glass} (бюджет ${budget.budgets.glass}), ` +
      `великих радіусів ${now.bigRadius} (бюджет ${budget.budgets.bigRadius}), ` +
      `кікерів ${now.kicker} (бюджет ${budget.budgets.kicker}), ` +
      `нативних виборів ${now.nativeChoice} (бюджет ${budget.budgets.nativeChoice}), ` +
      `текстових станів ${now.textStateLabel} (бюджет ${budget.budgets.textStateLabel}), ` +
      `капс-підписів полів ${now.capsFormLabel} (бюджет ${budget.budgets.capsFormLabel}), ` +
      `сирих <select> ${now.nativeSelect} (бюджет ${budget.budgets.nativeSelect}), ` +
      `оверлайнів поза hero ${now.overlineOutsideHero} (бюджет ${budget.budgets.overlineOutsideHero}), ` +
      `hue модуля на кнопках ${now.hueOnButton} (бюджет ${budget.budgets.hueOnButton}), ` +
      `зайвих «Додати» на маршрутах ${now.addActionsPerRoute} (бюджет ${budget.budgets.addActionsPerRoute}), ` +
      `згорнутих секцій ${now.collapsedSection} (бюджет ${budget.budgets.collapsedSection}), ` +
      `градієнтів ${now.decorGradient} (бюджет ${budget.budgets.decorGradient}), ` +
      `голих полів ${now.rawInput} (бюджет ${budget.budgets.rawInput}).`,
  );

  const over = Object.keys(now).filter((k) => now[k] > budget.budgets[k]);
  if (over.length === 0) {
    const lower = Object.keys(now).filter((k) => now[k] < budget.budgets[k]);
    if (lower.length) {
      console.log(
        `\n✅ Нових порушень немає. Борг зменшився (${lower.join(", ")}) — опусти baseline:\n` +
          "   node scripts/check-ui-canon-ratchet.mjs --update\n",
      );
    } else {
      console.log("\n✅ Нових порушень немає.\n");
    }
    return 0;
  }

  console.log(`\n❌ Перевищення храповика: ${over.join(", ")}\n`);
  for (const metric of over) {
    const list = hits.filter((h) => h.metric === metric);
    console.log(`  ${metric}: ${list.length} > ${budget.budgets[metric]}`);
    for (const h of list.slice(0, 15)) {
      console.log(`    ${h.file}:${h.line}  ${h.detail}`);
    }
    if (list.length > 15) console.log(`    …ще ${list.length - 15}`);
    console.log("");
  }
  console.log(
    "Храповик можна лише опускати. Новий код мусить вживати канонічну форму:\n" +
      "  кнопка — `variant` ∈ solid|soft|outline|ghost + `tone`;\n" +
      "  фокус — утиліта `focus-ring`, не рукописний `focus-visible:ring-2`;\n" +
      "  UA-рядок — у каталог `@shared/i18n`, не в компонент із записом в allowlist;\n" +
      "  вибір — `ChoiceGroup`, стан — шеврон / заливка + aria, підпис поля без капсу;\n" +
      "  список — `Select`, капс-оверлайн лише на тинті hero, головна дія — `solid` чорнилом;\n" +
      "  одна кнопка «Додати» на маршрут (число — зі знімального прогону, ADD_ACTIONS_OUT);\n" +
      "  головний вміст - одразу на екрані, не в `CollapsibleSection`;\n" +
      "  поле — `Input` / `Textarea` / `Select`, не голий тег.\n" +
      "Мапа легасі→канон і причини — docs/work/specs/c-section-consistency-migration.md\n",
  );
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
