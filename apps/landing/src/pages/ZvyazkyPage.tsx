import SiteLayout from "../components/SiteLayout";
import { ROUTE_META, usePageMeta } from "../lib/pageMeta";
import { ConnectionExamples } from "../components/HomeSections";
import TelegramCta from "../components/TelegramCta";
import { AUTHOR_JSON_LD } from "../content/author";

/**
 * Головний диференціатор продукту. Числа тут – з коду
 * (`digestCorrelations.ts`: MIN_N = 10, WINDOW_DAYS = 60) і з
 * `crossModuleLinkTiers.ts` (три рівні). Порогів кореляції сторінка
 * навмисно не називає: вони рухаються, і сайт не має ставати їхнім реєстром.
 */
const TIERS = [
  {
    name: "Поки що збіг",
    text: "Звʼязок помітний, але даних мало або він ще не повторився.",
  },
  {
    name: "Повторюється",
    text: "Кореляція сильніша, і звʼязок втримався дві тижневі перевірки поспіль.",
  },
  {
    name: "Тримається стабільно",
    text: "Сильна кореляція, спільних днів щонайменше половина вікна спостереження, і звʼязок втримався дві перевірки поспіль.",
  },
];

export default function ZvyazkyPage() {
  usePageMeta({
    ...ROUTE_META["/zvyazky"],
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "Article",
      headline: "Звʼязки між грошима, тілом, звичками і їжею",
      inLanguage: "uk",
      dateModified: ROUTE_META["/zvyazky"].lastmod,
      author: AUTHOR_JSON_LD,
      publisher: { "@type": "Organization", name: "Sergeant" },
    },
  });

  const h2 =
    "text-2xl font-bold tracking-tight text-foreground-strong sm:text-3xl";
  const body = "mt-3 max-w-2xl leading-relaxed text-muted";
  const link =
    "font-semibold text-foreground underline decoration-cardline-strong underline-offset-4 transition hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";

  return (
    <SiteLayout mainClassName="mx-auto w-full max-w-6xl px-5 pb-24 pt-12 sm:px-8 sm:pt-16">
      <h1 className="text-4xl font-bold leading-[1.06] tracking-tight text-foreground-strong sm:text-5xl">
        Звʼязки між сферами
      </h1>
      <p className="mt-5 max-w-2xl text-lg leading-relaxed text-pretty text-muted">
        Витрати, тренування, звички і їжа зазвичай живуть у чотирьох
        застосунках, і жоден не бачить решти.
      </p>
      <p className="mt-4 max-w-2xl leading-relaxed text-muted">
        Застосунок тримає всі чотири сфери разом і показує звʼязки між ними,
        коли даних вистачає.
      </p>

      <section className="mt-14">
        <h2 className={h2}>Три картки, три різні стани</h2>
        <p className={body}>Дані ілюстративні, застосунок рахує на твоїх.</p>
        <div className="mt-8">
          <ConnectionExamples />
        </div>
        <p className="mt-7 max-w-2xl text-sm leading-relaxed text-subtle">
          Третя картка порожня, бо даних замало.
        </p>
      </section>

      <section className="mt-14 border-t border-cardline pt-8">
        <h2 className={h2}>Кожен звʼязок підписаний рівнем впевненості</h2>
        <p className={body}>
          Рівень залежить від сили кореляції, кількості спільних днів і того, чи
          звʼязок повторюється від тижня до тижня.
        </p>
        <dl className="mt-6 flex flex-col gap-5">
          {TIERS.map((tier) => (
            <div key={tier.name} className="border-t border-cardline pt-4">
              <dt className="font-bold text-foreground-strong">{tier.name}</dt>
              <dd className="mt-1.5 max-w-2xl text-[15px] leading-relaxed text-muted">
                {tier.text}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-6 max-w-2xl text-sm leading-relaxed text-subtle">
          Рівень може й знизитись, якщо звʼязок перестав триматись. Навіть
          найвищий рівень ще не називає причину. Якщо у дні тренувань звички
          тримаються краще, можливо, і те, і те припадає на легші тижні.
        </p>
      </section>

      <section className="mt-14 border-t border-cardline pt-8">
        <h2 className={h2}>Коли можна порівнювати</h2>
        <p className={body}>
          Перші порівняння зʼявляються після двох тижнів записів у двох сферах,
          найчастіше після місяця. Рахувати застосунок починає з десяти спільних
          днів, але що їх менше, то сильнішим має бути збіг.
        </p>
        <p className={body}>
          Для частини величин «немає запису» означає нуль. День без тренування
          дає нуль тоннажу, і такий день рахується. Вага чи самопочуття без
          запису лишаються невідомими, і день не рахується.
        </p>
        <p className={body}>
          Застосунок дивиться на останні 60 днів. Рахує веб-версія, на даних,
          які вже є на пристрої.
        </p>
      </section>

      <section className="mt-14 border-t border-cardline pt-8">
        <h2 className={h2}>Нижче порогу застосунок мовчить</h2>
        <p className={body}>
          Нижче порогу картка порожня, без «схоже, що…» і відсотків. Для
          рідкісних величин вона може лишатись такою місяцями. Трьох спільних
          днів замало, щоб відрізнити звʼязок від випадковості.
        </p>
      </section>

      <section className="mt-14 border-t border-cardline pt-8">
        <h2 className={h2}>Кожен звʼязок розкривається в дні</h2>
        <p className={body}>
          Під карткою можна відкрити таблицю спільних днів із датою і значеннями
          обох величин. Видно, чи не тягне висновок один незвичний день.
        </p>
      </section>

      <section className="mt-14 border-t border-cardline pt-8">
        <h2 className={h2}>Що з чим порівнюється</h2>
        <p className={body}>
          Пари підібрані наперед: витрати ↔ обʼєм тренувань, алкоголь ↔
          самопочуття, калорії ↔ вага, виконання звичок ↔ калорії, самопочуття
          чи витрати. Всього пар близько двадцяти.
        </p>
        <p className={body}>
          Усе з усім застосунок не порівнює. Чим більше пар перебираєш, тим
          імовірніше знайти «звʼязок», якого немає.
        </p>
        <p className={body}>
          Звʼязки мають окрему вкладку в хабі: три найпомітніші, перший
          розгорнутою карткою, решта рядками. У{" "}
          <a href="/guides/tyzhnevyi-pidsumok" className={link}>
            звіті тижня
          </a>{" "}
          їх немає. Звʼязки безкоштовні, їх рахує сам застосунок без ШІ.
        </p>
      </section>

      <section className="mt-14 border-t border-cardline pt-8">
        <h2 className={h2}>Як це виглядає</h2>
        <figure className="mt-6 max-w-[320px] sm:max-w-[390px]">
          <img
            src="/screens/zvyazky.webp"
            alt="Вкладка «Звʼязки»: витрати й звички за 23 дні із 60. Коли звичок виконано більше, витрачено менше: у середньому 985 ₴ і 2 457 ₴ в решту днів. Підпис «Поки що збіг, не причина», нижче найстабільніший місяць за звичками, 85 %, і звіт за тиждень"
            width={390}
            height={844}
            loading="lazy"
            className="paper-shadow w-full rounded-[var(--radius-card)] border border-cardline-strong bg-card"
          />
          <figcaption className="mt-2.5 text-xs text-subtle">
            Вкладка «Звʼязки»: звʼязок між витратами і звичками та звіт за
            тиждень. Екран бети з демо-даними.
          </figcaption>
        </figure>
      </section>

      <section className="mt-14 border-t border-cardline pt-8">
        <p className="text-sm text-subtle">
          Що з цього вже працює, видно на сторінці про{" "}
          <a href="/stan" className={link}>
            стан розробки
          </a>
          .
        </p>
        <div className="mt-6">
          <TelegramCta placement="footer" label="Стати в чергу" />
        </div>
      </section>
    </SiteLayout>
  );
}
