// scripts/__tests__/check-ui-canon-ratchet.test.mjs
//
// Тести на сам храповик. Перевіряють не «скрипт існує», а ті властивості,
// втрата яких зробила б його брехливим — і кожна з них має історію в цьому ж
// PR-і, бо на всіх трьох я спіткнувся, поки його писав:
//
//   1. метрика кнопки міряє РІВНО `<Button>` — перша версія рахувала
//      `variant="danger"` де завгодно і дала 203 «легасі-кнопки», серед них
//      `EmptyState`, `Badge`, `Banner`, у яких це їхній власний канон;
//   2. `<Button>` у рядковому літералі чи коментарі — не call-site (на цьому
//      ж codemod зламав `DropdownMenu.tsx`, переписавши текст помилки);
//   3. коментар МІЖ пропами всередині тега не читається як проп.
//
// Плюс дві базові: пастка `secondary` + `module` і чесність координат.
//
// Run with:  node --test scripts/__tests__/check-ui-canon-ratchet.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  addActionHits,
  allowlistHits,
  NATIVE_SELECT_ALLOWLIST,
  OVERLINE_ALLOWLIST,
  blankComments,
  CANON_RING_OPACITY,
  counts,
  NATIVE_CHOICE_ALLOWLIST,
  RAW_INPUT_ALLOWLIST,
  GRADIENT_ALLOWLIST,
  ROUNDED_FULL_ALLOWLIST,
  ICON_SIZE_TOKENS,
  maskedRanges,
  scanSource,
  STATE_LABEL_KEYS,
  STATE_LABEL_WORDS,
  tagEnd,
  ZERO_ONLY_METRICS,
  zeroOnlyViolations,
} from "../check-ui-canon-ratchet.mjs";

const F = "apps/web/src/example.tsx";
const only = (src, metric) =>
  scanSource(F, src).filter((h) => h.metric === metric);

test("канонічна кнопка порушень не дає", () => {
  const src = `
export function A() {
  return (
    <>
      <Button variant="solid" tone="finyk">Додати</Button>
      <Button variant="outline">Скасувати</Button>
      <Button variant="ghost">Закрити</Button>
    </>
  );
}`;
  assert.deepEqual(only(src, "legacyButton"), []);
});

test("легасі-варіант ловиться", () => {
  const src = `<Button variant="secondary">Скасувати</Button>`;
  const hits = only(src, "legacyButton");
  assert.equal(hits.length, 1);
  assert.match(hits[0].detail, /легасі/);
});

test("проп module= ловиться навіть при канонічному variant", () => {
  const src = `<Button variant="solid" module="finyk">Додати</Button>`;
  const hits = only(src, "legacyButton");
  assert.equal(hits.length, 1);
  assert.match(hits[0].detail, /module/);
});

test('ЧУЖИЙ компонент із variant="danger" — НЕ порушення', () => {
  // Сенс тесту: `EmptyState`, `Badge`, `Banner`, `ProgressBar` мають власний
  // канонічний API з тими самими словами. Гейт, що червоніє на них, блокує
  // легальний код.
  const src = `
    <EmptyState variant="danger" title="Помилка" />
    <Badge variant="success">ок</Badge>
    <Banner variant="primary">текст</Banner>`;
  assert.deepEqual(only(src, "legacyButton"), []);
});

test("<Button> у рядковому літералі — не call-site", () => {
  const src = `
    throw new Error(
      "DropdownMenu: trigger must be an element (e.g. <Button variant=\\"secondary\\">…</Button>)",
    );`;
  assert.deepEqual(only(src, "legacyButton"), []);
});

test("<Button> у коментарі — не call-site", () => {
  const src = `
    // приклад: <Button variant="primary">…</Button>
    /* і блоковий: <Button variant="danger" /> */
    const x = 1;`;
  assert.deepEqual(only(src, "legacyButton"), []);
});

test("коментар МІЖ пропами не читається як проп", () => {
  const src = `
    <Button
      variant="solid"
      // історія: тут колись стояв module="finyk" → \`finyk\`
      tone="finyk"
    >
      Додати
    </Button>`;
  assert.deepEqual(only(src, "legacyButton"), []);
});

test("стрілка `=>` у пропі не обриває розбір тега", () => {
  // Саме на цьому обірвався перший скан ConfirmDialog: `>` у `() =>`
  // вважався кінцем тега, і проп нижче ставав невидимим.
  const src = `
    <Button
      onClick={() => doThing()}
      variant="secondary"
    >
      Ок
    </Button>`;
  const hits = only(src, "legacyButton");
  assert.equal(hits.length, 1, "variant після стрілки має бути видимим");
});

test("рукописна фокус-рамка рахується, утиліта — ні", () => {
  const src = `
    <button className="focus-visible:ring-2 focus-visible:ring-focus/45" />
    <button className="focus-ring" />`;
  assert.equal(only(src, "handRolledFocusRing").length, 1);
});

test("згадка фокус-класу в коментарі — не вживання", () => {
  // Регресія 2026-09-15. Метрика рамки сканувала сирий текст, тож докстрінг
  // `routineIconButton.ts` — файла, який рукописну рамку ПРИБИРАЄ, — рахувався
  // як такий, що її додає, і гейт вимагав ратчет угору на неіснуючий борг.
  // Восьмеро таких фантомів сиділи в baseline від народження.
  const src = `
    /**
     * \`IconButton\` успадковує фокус від \`Button\`
     * (\`focus-visible:ring-2 ring-focus/45\`), а утиліта має власний колір.
     */
    // і однорядкова згадка: focus-visible:ring-2
    export const X = "rounded-xl border border-line";`;
  assert.deepEqual(only(src, "handRolledFocusRing"), []);
});

test("фокус-клас у className РАХУЄТЬСЯ — маска рядків тут заборонена", () => {
  // Друга половина тієї ж регресії, і вона важливіша за першу. Спроба
  // перевикористати маску метрики кнопки (`maskedRanges` гасить і рядкові
  // літерали) обвалила замір 235 → 7 і лишила гейт ЗЕЛЕНИМ: фокус-класи
  // живуть саме всередині \`className="…"\`, тож така маска не робить гейт
  // суворішим — вона його вимикає. Цей тест падає, щойно хтось «уніфікує»
  // дві метрики під спільну маску.
  const src = `
    <button className="focus-visible:ring-2 focus-visible:ring-focus/45" />
    <button className={cn("focus-visible:ring-2", extra)} />`;
  assert.equal(only(src, "handRolledFocusRing").length, 2);
});

test("неканонічна непрозорість фокус-токена ловиться, канонічна — ні", () => {
  const src = `
    <a className="focus-visible:ring-2 focus-visible:ring-focus/45" />
    <a className="focus-visible:ring-2 focus-visible:ring-focus/60" />
    <a className="focus-visible:ring-2 focus-visible:ring-focus/30" />`;
  const hits = only(src, "offCanonRingOpacity");
  assert.equal(hits.length, 2, "канонічний /45 не має рахуватись");
  assert.match(hits[0].detail, /60/);
});

test("ring-focus без суфікса — це непрозорість 1.0, а не «дефолт»", () => {
  // Найгучніший із семи варіантів, і саме тому його легко сприйняти за норму.
  const src = `<a className="focus-visible:ring-2 focus-visible:ring-focus" />`;
  const hits = only(src, "offCanonRingOpacity");
  assert.equal(hits.length, 1);
  assert.match(hits[0].detail, /без суфікса/);
});

test("модульні тони НЕ рахуються — там різниця може бути задумом", () => {
  // Та сама помилка, що дала 203 хибні влучання в першій версії метрики
  // кнопки: гейт міряв чужий канон своєю міркою.
  const src = `
    <a className="focus-visible:ring-nutrition/60" />
    <a className="focus-visible:ring-fizruk/50" />
    <a className="focus-visible:ring-finyk" />
    <a className="focus-visible:ring-danger/25" />`;
  assert.deepEqual(only(src, "offCanonRingOpacity"), []);
});

test("канон непрозорості читається з константи, не зашитий у тест", () => {
  const src = `<a className="focus-visible:ring-focus/${CANON_RING_OPACITY}" />`;
  assert.deepEqual(only(src, "offCanonRingOpacity"), []);
});

test("CSS не сканується — там ВИЗНАЧЕННЯ утиліт, не call-site-и", () => {
  // `.input-focus` у `utilities.css` стоїть на `/30` навмисно: це інша роль —
  // кільце БЕЗ офсету, щоб читалось усередині заповненого поля. Порахувати
  // визначення як дрейф означало б вимагати правки самого канону.
  const css = `
    @utility input-focus {
      @apply outline-hidden focus-visible:ring-2 focus-visible:ring-focus/30;
    }`;
  assert.deepEqual(
    scanSource("apps/web/src/styles/utilities.css", css).filter(
      (h) => h.metric === "offCanonRingOpacity",
    ),
    [],
  );
  // А той самий текст у .tsx — уже call-site і має ловитись.
  assert.equal(only(css, "offCanonRingOpacity").length, 1);
});

test("числовий розмір іконки, що збігається з токеном, ловиться", () => {
  const src = `<Icon name="edit" size={16} />`;
  const hits = only(src, "numericIconSize");
  assert.equal(hits.length, 1);
  assert.match(hits[0].detail, /size="md"/);
});

test("ПОЗАШКАЛЬНЕ число НЕ ловиться — токена для нього немає", () => {
  // Числовий API лишається легальним «for one-off cases» (докстрінг `Icon`).
  // Вимагати токен там, де його немає, означало б вимагати зміни ВИГЛЯДУ.
  const src = `
    <Icon name="a" size={13} />
    <Icon name="b" size={18} />
    <Icon name="c" size={22} />`;
  assert.deepEqual(only(src, "numericIconSize"), []);
});

test("токенний розмір порушенням не є", () => {
  const src = `<Icon name="edit" size="md" />`;
  assert.deepEqual(only(src, "numericIconSize"), []);
});

test("size={16} у ЧУЖОМУ компоненті — не порушення", () => {
  // `IconButton` і `Avatar` мають власний розмірний API без цієї шкали.
  // Той самий клас помилки, що дав 203 хибні влучання в метриці кнопки.
  const src = `
    <IconButton size={16} />
    <Avatar size={24} />`;
  assert.deepEqual(only(src, "numericIconSize"), []);
});

// ── 5. allowlist кирилиці — рішення власника 2026-09-16 (EN заморожено,
//      список перестає рости) ──

test("кожен запис allowlist кирилиці — один hit з імʼям файлу", () => {
  const hits = allowlistHits([
    "apps/web/src/core/A.tsx",
    "apps/web/src/core/B.tsx",
  ]);
  assert.equal(hits.length, 2);
  assert.equal(hits[0].metric, "cyrillicJsxAllowlist");
  assert.equal(hits[1].file, "apps/web/src/core/B.tsx");
  assert.equal(counts(hits).cyrillicJsxAllowlist, 2);
});

test("allowlist не масивом — голосна помилка, а не мовчазний нуль", () => {
  // Мовчазний нуль = вимкнений гейт (той самий клас помилки, що й
  // «метрика без baseline» у `main()`).
  assert.throws(() => allowlistHits({ files: [] }), /масивом/);
});

test("лічильник знає про всю двадцять одну метрику — інакше baseline-гейт не побачить нову", () => {
  assert.deepEqual(Object.keys(counts([])).sort(), [
    "addActionsPerRoute",
    "bigRadius",
    "capsFormLabel",
    "collapsedSection",
    "cyrillicJsxAllowlist",
    "decorGradient",
    "enterMotion",
    "glass",
    "handRolledFocusRing",
    "heroInkAlpha",
    "hoverMotion",
    "hueOnButton",
    "kicker",
    "legacyButton",
    "nativeChoice",
    "nativeSelect",
    "numericIconSize",
    "offCanonRingOpacity",
    "overlineOutsideHero",
    "rawInput",
    "textStateLabel",
  ]);
});

test("шкала читається з константи, не зашита в тест", () => {
  for (const [px, token] of Object.entries(ICON_SIZE_TOKENS)) {
    const hits = only(`<Icon name="a" size={${px}} />`, "numericIconSize");
    assert.equal(hits.length, 1, `${px}px має ловитись`);
    assert.match(hits[0].detail, new RegExp(`size="${token}"`));
  }
});

test("координати чесні — рядок указує у ВИХІДНИЙ файл", () => {
  const src = [
    "// рядок 1",
    "/* рядок 2",
    '   рядок 3 — тут згадано <Button variant="primary" />',
    "*/",
    '<Button variant="danger">Видалити</Button>',
  ].join("\n");
  const hits = only(src, "legacyButton");
  assert.equal(hits.length, 1, "згадка в коментарі не рахується");
  assert.equal(hits[0].line, 5, "справжній call-site — 5-й рядок");
});

test("tagEnd не спотикається на вкладених дужках і рядках", () => {
  const tag = `<Button className={cn("a", { b: true })} onClick={() => f(">")}>`;
  assert.equal(tagEnd(tag, "<Button".length), tag.length - 1);
});

test("blankComments гасить коментарі, але не рядкові літерали", () => {
  const src = 'const a = "// не коментар"; // хвіст';
  const out = blankComments(src);
  assert.equal(out.length, src.length, "довжина має збігатись");
  assert.ok(out.includes('"// не коментар"'), "літерал недоторканий");
  assert.ok(!out.includes("хвіст"), "коментар погашено");
});

test("maskedRanges позначає і рядки, і коментарі", () => {
  const src = 'x = "рядок"; // коментар';
  const bad = maskedRanges(src);
  assert.ok(bad[src.indexOf("рядок")], "рядок має бути замаскований");
  assert.ok(bad[src.indexOf("коментар")], "коментар має бути замаскований");
  assert.ok(!bad[0], "код поза ними — ні");
});

// ── 6. альфа на геро-чорнилі — знахідка WF-23 (аудит шуму 2026-09-16) ──

test("альфа на `text-hero-ink` ловиться і називає рівень", () => {
  const hits = only(`<p className="text-hero-ink/70">x</p>`, "heroInkAlpha");
  assert.equal(hits.length, 1);
  assert.match(hits[0].detail, /text-hero-ink\/70/);
});

test("повна непрозорість `text-hero-ink` порушенням не є", () => {
  // Саме вона і є каноном: на найтемнішому з чотирьох геро-градієнтів
  // (nutrition, lime-700) навіть /100 дає лише 4.67:1 при порозі 4.5.
  assert.deepEqual(
    only(`<p className="text-hero-ink">x</p>`, "heroInkAlpha"),
    [],
  );
});

test("альфа на ІНШОМУ токені метрикою геро-чорнила не рахується", () => {
  // Звужувати чуже — та сама помилка, що дала 203 хибні влучання в
  // метриці кнопки. `text-muted/70` живе на звичайних поверхнях, де
  // контраст рахується інакше.
  assert.deepEqual(
    only(`<p className="text-muted/70 bg-hero-ink/20">x</p>`, "heroInkAlpha"),
    [],
  );
});

test("декор на hero-ink (stroke/bg/border з альфою) не є текстом і не рахується", () => {
  // A9 (2026-10-01): заборонено лише ТЕКСТОВЕ чорнило з альфою. Доріжка
  // кільця (`stroke-hero-ink/20`), ink-wash під комірками (`bg-hero-ink/10`)
  // і контур (`border-hero-ink/20`) до порога 4.5:1 не підлягають, тож
  // метрика їх не чіпає, а baseline = 0 тримається без обхідних хитрощів.
  assert.deepEqual(
    only(
      `<circle className="stroke-hero-ink/20" /><i className="bg-hero-ink/10 border-hero-ink/20" />`,
      "heroInkAlpha",
    ),
    [],
  );
});

test("згадка класу в коментарі не рахується як вживання", () => {
  // Та сама властивість, що й у метрики фокус-рамки: інакше файл, який
  // альфу ПРИБИРАЄ і пояснює це в докстрінгу, вимагав би ратчет угору.
  assert.deepEqual(
    only(`// було text-hero-ink/70, стало повна непрозорість`, "heroInkAlpha"),
    [],
  );
});

// ── 7-11. рух, скло, радіуси, кікер: break-тести (заборонений патерн
//      червонить гейт, канонічний - ні) ──

test("hoverMotion: scale/translate/glow на hover і press ловляться", () => {
  const src = `
    <a className="hover:scale-[1.02] active:scale-95" />
    <a className="group-hover:-translate-y-0.5 md:hover:shadow-glow-finyk" />
    <a className="hover:bg-panel hover:shadow-card" />`;
  assert.equal(only(src, "hoverMotion").length, 4);
});

test("enterMotion: stagger/page-enter/StaggerChild ловляться", () => {
  const src = `
    <div className="animate-stagger-in page-enter" />
    <StaggerChild index={1}>x</StaggerChild>
    <StaggerChildren />`;
  assert.equal(only(src, "enterMotion").length, 3);
});

test("glass: backdrop-blur з будь-яким суфіксом ловиться", () => {
  const src = `<div className="backdrop-blur backdrop-blur-md supports-[backdrop-filter]:backdrop-blur-[6px]" />`;
  assert.equal(only(src, "glass").length, 3);
});

test("bigRadius: xl/2xl/3xl/full і сторонні форми ловляться, md/lg - ні", () => {
  const src = `
    <a className="rounded-xl rounded-2xl sm:rounded-3xl rounded-t-2xl rounded-tl-xl" />
    <a className="rounded-full" />
    <a className="rounded-md rounded-lg rounded-sm rounded-[10px]" />`;
  assert.equal(only(src, "bigRadius").length, 6);
});

test("bigRadius: rounded-full дозволений лише у файлах allowlist, xl - ніколи", () => {
  const allowed = ROUNDED_FULL_ALLOWLIST[0];
  const hits = scanSource(
    allowed,
    `<i className="rounded-full rounded-2xl" />`,
  ).filter((h) => h.metric === "bigRadius");
  assert.equal(hits.length, 1, "rounded-2xl рахується і в allowlist-файлі");
  assert.match(hits[0].detail, /rounded-2xl/);
  assert.equal(only(`<i className="rounded-full" />`, "bigRadius").length, 1);
});

test("kicker: проп eyebrow на SectionHeading ловиться, чужий компонент - ні", () => {
  const src = `
    <SectionHeading eyebrow="Огляд" size="lg">Заголовок</SectionHeading>
    <SectionHeading eyebrowTone="muted">x</SectionHeading>
    <SectionHeading size="xs">Без кікера</SectionHeading>
    <EmptyState eyebrow="Помилка" title="x" />
    <ModuleHeader eyebrow="ЖУРНАЛ" />`;
  assert.equal(only(src, "kicker").length, 1);
});

test("нові метрики не читають згадки в коментарях", () => {
  const src = `// було hover:scale-105 backdrop-blur rounded-2xl <StaggerChild
    export const X = 1;`;
  for (const m of ["hoverMotion", "enterMotion", "glass", "bigRadius"]) {
    assert.deepEqual(only(src, m), [], m);
  }
});

test("CSS не сканується новими метриками - там визначення утиліт", () => {
  const css = ".x { @apply backdrop-blur-md rounded-2xl hover:scale-105; }";
  assert.deepEqual(scanSource("apps/web/src/styles/u.css", css), []);
});

// ── 12-14: мова станів v3.1 ──

const T = "apps/web/src/example.tsx";
const onlyTsx = (src, metric) =>
  scanSource(T, src).filter((h) => h.metric === metric);

test("nativeChoice: radio і checkbox ловляться, зокрема динамічні", () => {
  const src = `
    <input type="radio" name="a" />
    <input type='checkbox' />
    <input type={multi ? "checkbox" : "radio"} />
    <input type="text" />
    <Button type="button" />`;
  const hits = onlyTsx(src, "nativeChoice");
  assert.equal(hits.length, 3);
  assert.match(hits[0].detail, /ChoiceGroup/);
});

test("nativeChoice: файли allowlist не рахуються, коментар теж", () => {
  for (const file of NATIVE_CHOICE_ALLOWLIST) {
    const hits = scanSource(file, `<input type="checkbox" />`).filter(
      (h) => h.metric === "nativeChoice",
    );
    assert.deepEqual(hits, [], file);
  }
  assert.deepEqual(onlyTsx(`// <input type="radio" />`, "nativeChoice"), []);
});

test("rawInput: голі input, textarea і select ловляться, примітиви й file/hidden ні", () => {
  const src = `
    <input type="text" value={v} />
    <textarea rows={3}></textarea>
    <select value={s}><option /></select>
    <input type="file" className="sr-only" />
    <input type='hidden' name="id" />
    <Input value={v} />
    <Select value={s} />
    <Textarea />
    <inputGroup />`;
  const hits = onlyTsx(src, "rawInput");
  assert.equal(hits.length, 3);
  assert.match(hits[0].detail, /Input \/ Textarea \/ Select/);
});

test("rawInput: allowlist (зокрема самі примітиви) не рахується, коментар теж", () => {
  assert.ok(
    RAW_INPUT_ALLOWLIST.includes("apps/web/src/shared/components/ui/Input.tsx"),
  );
  for (const file of RAW_INPUT_ALLOWLIST) {
    const hits = scanSource(file, `<input type="text" />`).filter(
      (h) => h.metric === "rawInput",
    );
    assert.deepEqual(hits, [], file);
  }
  assert.deepEqual(onlyTsx(`// <input type="text" />`, "rawInput"), []);
});

test("rawInput: інший файл у теці примітивів рахується", () => {
  const hits = scanSource(
    "apps/web/src/shared/components/ui/OtherWidget.tsx",
    `<input type="text" />`,
  ).filter((h) => h.metric === "rawInput");
  assert.equal(hits.length, 1);
});

test("rawInput: тег у рядковому літералі не рахується, апостроф у JSX-тексті не ховає поле", () => {
  const quoted = `
    const a = '<input type="text" />';
    const b = "<select>";
    const c = \`<textarea>\`;`;
  assert.deepEqual(onlyTsx(quoted, "rawInput"), []);
  const jsx = `
    <p>М'язи</p>
    <input type="text" />`;
  assert.equal(onlyTsx(jsx, "rawInput").length, 1);
});

test("nativeChoice: лише TSX, рядок у .ts не є розміткою", () => {
  const hits = scanSource(
    "apps/web/src/example.ts",
    `const sel = 'input[type="checkbox"]'; const t = 'type="radio"';`,
  ).filter((h) => h.metric === "nativeChoice");
  assert.deepEqual(hits, []);
});

test("textStateLabel: ключі каталогу й літерали ловляться", () => {
  const src = `
    <span>{messages.actions.collapse}</span>
    <span>{open ? coreMessages.actions.collapse : messages.finykRedesign.expand}</span>
    <span>{m.collapseDetails}</span>
    <span>{messages.finykRedesign.selected}</span>
    <button>{open ? "Згорнути" : "Розгорнути"}</button>
    <span>Обрано {n}</span>`;
  assert.equal(onlyTsx(src, "textStateLabel").length, 8);
});

test("textStateLabel: row.selected, похідні слова й aria-атрибути не рахуються", () => {
  const src = `
    <input checked={row.selected} />
    <p>{state.expand}</p>
    <p>Згорнутий блок, Розгорнутий список</p>
    <button aria-label="Згорнути звіт тижня" />
    <button aria-label={\`\${open ? messages.actions.collapse : messages.actions.expand} \${label}\`} />
    // «Згорнути» у коментарі
    <p>Показати всі</p>`;
  assert.deepEqual(onlyTsx(src, "textStateLabel"), []);
});

test("textStateLabel: STATE_LABEL_KEYS покриває всі ключі каталогу зі словами стану", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const i18n = resolve(here, "../../apps/web/src/shared/i18n");
  const words = STATE_LABEL_WORDS.join("|");
  const re = new RegExp(`(\\w+):\\s*"(?:${words})"`, "g");
  const found = new Set();
  for (const f of readdirSync(i18n)) {
    if (!/^uk.*\.ts$/.test(f)) continue;
    for (const x of readFileSync(join(i18n, f), "utf8").matchAll(re)) {
      found.add(x[1]);
    }
  }
  assert.ok(found.size > 0, "каталог має містити хоч один такий ключ");
  for (const key of found) {
    assert.ok(
      STATE_LABEL_KEYS.includes(key),
      `ключ ${key} не в STATE_LABEL_KEYS`,
    );
  }
});

test("capsFormLabel: uppercase і overline на <label> ловляться, через константу теж", () => {
  const src = `
    const labelCls = "px-1 block text-xs uppercase tracking-wider";
    <label className="block text-style-overline text-subtle">A</label>
    <label className={cn("block", caps && "uppercase")}>B</label>
    <label className={labelCls}>C</label>`;
  assert.equal(onlyTsx(src, "capsFormLabel").length, 3);
});

test("capsFormLabel: примітив <Label> з капсом у className теж ловиться", () => {
  const src = `
    <Label htmlFor="a" className="uppercase tracking-wide">A</Label>
    <Label className={cn("block", "text-style-overline")}>B</Label>
    <Label htmlFor="c">C</Label>`;
  assert.equal(onlyTsx(src, "capsFormLabel").length, 2);
});

test("capsFormLabel: звичайний підпис, капс на <span> і схожі теги не рахуються", () => {
  const src = `
    <label className="text-style-label normal-case text-muted">A</label>
    <label className="block"><span className="uppercase">B</span></label>
    <LabelList className="uppercase" />
    <labelled className="uppercase" />`;
  assert.deepEqual(onlyTsx(src, "capsFormLabel"), []);
});

test("ZERO_ONLY_METRICS: ненульовий бюджет для заборони ловиться", () => {
  assert.deepEqual(
    zeroOnlyViolations({
      nativeChoice: 1,
      textStateLabel: 0,
      capsFormLabel: 0,
      nativeSelect: 0,
      overlineOutsideHero: 0,
      hueOnButton: 2,
      rawInput: 0,
      addActionsPerRoute: 0,
      decorGradient: 0,
    }),
    ["nativeChoice", "hueOnButton"],
  );
  assert.deepEqual(
    zeroOnlyViolations({
      nativeChoice: 0,
      capsFormLabel: 0,
      nativeSelect: 0,
      overlineOutsideHero: 0,
      hueOnButton: 0,
      rawInput: 0,
      addActionsPerRoute: 0,
      decorGradient: 0,
    }),
    ["textStateLabel"],
    "відсутній ключ - теж не нуль",
  );
});

// ── 15-18: redesign v3.2 «один афорданс» ──

test("nativeSelect: сирий <select> ловиться, Select і коментар - ні", () => {
  const src = `
    <select value={a}><option /></select>
    <Select value={a} />
    // <select> у коментарі
    <selected />`;
  const hits = onlyTsx(src, "nativeSelect");
  assert.equal(hits.length, 1);
  assert.match(hits[0].detail, /Select/);
  for (const file of NATIVE_SELECT_ALLOWLIST) {
    assert.deepEqual(
      scanSource(file, "<select />").filter((h) => h.metric === "nativeSelect"),
      [],
      file,
    );
  }
});

test("overlineOutsideHero: оверлайн поза hero ловиться, у hero-файлі ні", () => {
  const plain = `<p className="text-style-overline text-subtle">Ярлик</p>`;
  assert.equal(onlyTsx(plain, "overlineOutsideHero").length, 1);
  for (const hero of [
    `<div className="bg-finyk-tint"><p className="text-style-overline">A</p></div>`,
    `<Card prominence="hero"><p className="text-style-overline">A</p></Card>`,
    `<p className="text-style-overline text-routine-tint-label">A</p>`,
  ]) {
    assert.deepEqual(onlyTsx(hero, "overlineOutsideHero"), [], hero);
  }
  assert.deepEqual(
    scanSource(`${OVERLINE_ALLOWLIST[0]}NutritionSlide.tsx`, plain).filter(
      (h) => h.metric === "overlineOutsideHero",
    ),
    [],
  );
  assert.deepEqual(
    onlyTsx(`// text-style-overline у коментарі`, "overlineOutsideHero"),
    [],
  );
});

test("hueOnButton: tone і заливка модуля на кнопці поза hero ловляться", () => {
  const src = `
    <Button variant="solid" tone="nutrition">Згенерувати</Button>
    <Button variant="soft" tone={"finyk"}>Тег</Button>
    <button className="bg-fizruk-strong text-white">Почати</button>
    <button className="bg-routine/15">Тинт-кнопка</button>
    <Button variant="solid">Зберегти</Button>
    <Badge tone="finyk">A</Badge>`;
  const hits = onlyTsx(src, "hueOnButton");
  assert.equal(hits.length, 3);
  assert.match(hits[0].detail, /чорнилом/);
  const hero = `<Card prominence="hero" tone="finyk"><Button variant="solid" tone="finyk">A</Button></Card>`;
  assert.deepEqual(onlyTsx(hero, "hueOnButton"), []);
});

test("collapsedSection: кожна згорнута секція - hit, імпорт і showcase - ні", () => {
  const src = `
    import { CollapsibleSection } from "@shared/components/ui/CollapsibleSection";
    // <CollapsibleSection> у коментарі
    <CollapsibleSection title="A">…</CollapsibleSection>
    <CollapsibleSection
      title="B"
    />`;
  assert.equal(onlyTsx(src, "collapsedSection").length, 2);
  assert.deepEqual(
    scanSource("apps/web/src/core/DesignShowcase/sections/A.tsx", src).filter(
      (h) => h.metric === "collapsedSection",
    ),
    [],
  );
});

test("decorGradient: декоративний градієнт - hit, службовий і рівна заливка - ні", () => {
  const src = `
    // bg-linear-to-r у коментарі
    <div className="bg-gradient-to-b from-brand/8 to-surface" />
    <div className="absolute bg-linear-to-br" />
    <div className="bg-[radial-gradient(ellipse_at_top,red,transparent)]" />
    <div className="bg-teal-900" />`;
  assert.equal(onlyTsx(src, "decorGradient").length, 3);
  const inline = `<div style={{ background: "linear-gradient(red, blue)" }} />`;
  assert.equal(onlyTsx(inline, "decorGradient").length, 1);
  const css = `
    /* linear-gradient( у коментарі */
    .a { @apply bg-linear-to-r from-finyk-900; }
    .b { background: radial-gradient(red, blue); }`;
  assert.equal(
    scanSource("apps/web/src/styles/x.css", css).filter(
      (h) => h.metric === "decorGradient",
    ).length,
    2,
  );
  for (const file of [
    ...GRADIENT_ALLOWLIST,
    "apps/web/src/core/DesignShowcase/sections/A.tsx",
  ]) {
    assert.deepEqual(
      scanSource(file, src).filter((h) => h.metric === "decorGradient"),
      [],
      file,
    );
  }
});

test("addActionsPerRoute: кожна кнопка «Додати» понад одну - hit", () => {
  const hits = addActionHits({
    "nutrition-log": 2,
    finyk: 1,
    hub: 0,
    assets: 3,
  });
  assert.equal(hits.length, 3);
  assert.ok(hits.every((h) => h.metric === "addActionsPerRoute"));
  assert.match(hits[0].detail, /nutrition-log/);
  assert.throws(() => addActionHits([1, 2]), /обʼєктом/);
});

test("addActionsPerRoute: збережений замір читається і має числа", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const perRoute = JSON.parse(
    readFileSync(
      resolve(here, "../../.tech-debt/add-actions-per-route.json"),
      "utf8",
    ),
  );
  assert.ok(Object.keys(perRoute).length > 0);
  for (const v of Object.values(perRoute)) assert.equal(typeof v, "number");
});

test("ZERO_ONLY_METRICS: чинний бюджет тримає всі девʼять заборон у нулі", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const budget = JSON.parse(
    readFileSync(
      resolve(here, "../../.tech-debt/ui-canon-budget.json"),
      "utf8",
    ),
  );
  assert.deepEqual(zeroOnlyViolations(budget.budgets), []);
  assert.deepEqual(ZERO_ONLY_METRICS, [
    "nativeChoice",
    "textStateLabel",
    "capsFormLabel",
    "nativeSelect",
    "overlineOutsideHero",
    "hueOnButton",
    "rawInput",
    "addActionsPerRoute",
    "decorGradient",
  ]);
});
