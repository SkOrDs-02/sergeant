import SiteLayout from "../components/SiteLayout";
import GuideHomeModule from "../components/GuideHomeModule";
import { ROUTE_META, usePageMeta } from "../lib/pageMeta";
import UpdatedOn from "../components/UpdatedOn";
import TelegramCta from "../components/TelegramCta";
import { AUTHOR_JSON_LD, AUTHOR_NAME } from "../content/author";

const SITUATIONS = [
  {
    when: "Магазинний товар з етикеткою",
    what: "Сканер штрихкоду: склад уже надрукований на упаковці.",
  },
  {
    when: "Локальний бренд, якого немає в базі",
    what: "Внести раз руками з етикетки, далі він шукається за назвою.",
  },
  {
    when: "Ваговий товар з ринку",
    what: "Брати базовий продукт («сир кисломолочний 9%») замість пошуку конкретної ферми.",
  },
  {
    when: "Домашня страва на кілька днів",
    what: "Зважити раз усю каструлю і зберегти як рецепт.",
  },
  {
    when: "Порція в кафе",
    what: "Оцінка на око. Це найбільша похибка дня.",
  },
];

const STEPS = [
  "Випиши 10–15 продуктів, які їси майже щодня, вони дають більшу частину калорій за тиждень. Заведи їх уважно, цей список працюватиме роками.",
  "Перший тиждень зважуй. Око занижує порцію крупи і завищує порцію овочів, і свій зсув краще дізнатися на старті.",
  "Домашні страви записуй збереженим рецептом. Борщ, який вариш кожні десять днів, має бути одним записом: перебирати буряк і квасолю щоразу швидко набридне.",
  "Дивись на середнє за тиждень. Сіль, вода і час зважування рухають вагу за день сильніше, ніж 200 ккал різниці в записах.",
];

const SHORT_ANSWER =
  "Підрахунок ламається на пошуку: багатьох українських продуктів у міжнародних базах немає. Майже все закривають три речі: сканер штрихкоду для всього з етикеткою, українська база для локальних брендів і збережений рецепт для кожної домашньої страви, яку готуєш регулярно. Точність до грама не потрібна: стабільна похибка все одно показує напрямок.";

export default function GuideKbzhvPage() {
  usePageMeta({
    ...ROUTE_META["/guides/kbzhv"],
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "HowTo",
      name: "Як рахувати КБЖВ, коли в базі немає українських продуктів",
      inLanguage: "uk",
      dateModified: ROUTE_META["/guides/kbzhv"].lastmod,
      author: AUTHOR_JSON_LD,
      publisher: { "@type": "Organization", name: "Sergeant" },
      step: STEPS.map((text, i) => ({
        "@type": "HowToStep",
        position: i + 1,
        text,
      })),
    },
  });

  const h2 =
    "font-display text-xl font-extrabold uppercase tracking-tight text-foreground-strong sm:text-2xl";

  return (
    <SiteLayout>
      <article className="mx-auto flex w-full max-w-3xl flex-col gap-10 px-5 pb-20 pt-12 sm:px-8 sm:pt-16">
        <div>
          <p className="font-display text-xs font-medium uppercase tracking-[0.12em] text-subtle">
            Гайди <span className="font-sans">·</span> Харчування
          </p>
          <h1 className="mt-4 text-3xl font-extrabold leading-[1.12] tracking-tight text-balance text-foreground-strong sm:text-4xl">
            Як рахувати КБЖВ, коли в базі немає українських продуктів
          </h1>
          <p className="mt-4 text-sm text-subtle">
            Оновлено <UpdatedOn iso={ROUTE_META["/guides/kbzhv"].lastmod} /> ·{" "}
            {AUTHOR_NAME}
          </p>
          <GuideHomeModule href="/yizha" label="Їжа" />
        </div>

        <div className="rounded-[var(--radius-card)] bg-ink px-7 py-6">
          <p className="font-display text-xs font-medium uppercase tracking-[0.12em] text-ink-muted">
            Коротка відповідь
          </p>
          <p className="mt-2.5 font-semibold leading-relaxed text-ink-text">
            {SHORT_ANSWER}
          </p>
        </div>

        <section>
          <h2 className={h2}>Де саме ламається підрахунок</h2>
          <div className="mt-5 grid grid-cols-1 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
            <span className="hidden border-b border-cardline-strong py-2.5 text-xs font-semibold uppercase tracking-wide text-subtle sm:block">
              Ситуація
            </span>
            <span className="hidden border-b border-cardline-strong py-2.5 text-xs font-semibold uppercase tracking-wide text-subtle sm:block">
              Що з нею робити
            </span>
            {SITUATIONS.map((row) => (
              <div key={row.when} className="contents">
                <span className="pt-3.5 text-sm font-bold text-foreground sm:border-b sm:border-cardline sm:py-3.5 sm:pr-6 sm:font-semibold">
                  {row.when}
                </span>
                <span className="border-b border-cardline pb-3.5 pt-1 text-[15px] leading-relaxed text-muted sm:py-3.5">
                  {row.what}
                </span>
              </div>
            ))}
          </div>
          <p className="mt-4 max-w-2xl leading-relaxed text-foreground">
            Досить акуратно завести те, що їси щотижня. Решту можна заповнювати
            приблизно.
          </p>
        </section>

        <section>
          <h2 className={h2}>З чого почати</h2>
          <ol className="mt-5 flex flex-col gap-3.5">
            {STEPS.map((step, i) => (
              <li
                key={i}
                className="flex gap-4 leading-relaxed text-foreground"
              >
                <span className="shrink-0 font-bold text-foreground-strong">
                  {i + 1}.
                </span>
                {step}
              </li>
            ))}
          </ol>
        </section>

        <section>
          <h2 className={h2}>Як порівнювати тижні</h2>
          <p className="mt-4 max-w-2xl leading-relaxed text-foreground">
            Окремого допустимого відсотка похибки немає. Для порівняння тижнів
            важливіше записувати ту саму страву щоразу однаково, тоді похибка
            однакова теж і не заважає бачити зміни. Чому фото не бачить олії й
            соусу, докладніше в{" "}
            <a
              href="/guides/foto-kalorii"
              className="font-semibold text-foreground underline decoration-cardline-strong underline-offset-4 transition hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
            >
              гайді про калорії з фото
            </a>
            .
          </p>
          <p className="mt-4 max-w-2xl leading-relaxed text-foreground">
            Якщо щодня заново набираєш склад того самого сніданку, збережи його
            як рецепт. У формі прийому він стоїть у «Моїх рецептах», і лишається
            вказати, скільки зʼїв.
          </p>
          <p className="mt-4 max-w-2xl leading-relaxed text-foreground">
            Перші кілька днів цифри виглядають хаотично, бо ти ще калібруєш і
            себе, і базу. За кілька тижнів проступає структура тижня: де сидять
            калорії, яких ти не помічав.
          </p>
        </section>

        <section>
          <p className="text-sm text-subtle">
            Як влаштована Їжа –{" "}
            <a
              href="/yizha"
              className="font-semibold text-foreground underline decoration-cardline-strong underline-offset-4 transition hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
            >
              на сторінці модуля
            </a>
            .
          </p>
          <div className="mt-6">
            <TelegramCta placement="footer" label="Стати в чергу" />
          </div>
        </section>
      </article>
    </SiteLayout>
  );
}
