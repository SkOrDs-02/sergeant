import SiteLayout from "../components/SiteLayout";
import TelegramCta from "../components/TelegramCta";
import { ROUTE_META, usePageMeta } from "../lib/pageMeta";

const GIVE = [
  // До 2026-10-08 тут стояло «на час бети відкрито й те, що потім увійде в
  // Premium», хоча тижневі ліміти Free діють і в беті. Рішення власника:
  // коротко, без обіцянки Premium (аудит сайту 2026-10-08, T5).
  "Повний доступ до всіх чотирьох модулів. Ядро безкоштовне назавжди.",
  "Прямий канал до автора: на питання відповідаю сам.",
];

const ASK =
  "Користуйся хоча б одним модулем щодня і раз на тиждень пиши кілька речень про те, що заважало. Недоробки будуть: це бета.";

const MINI_FAQ = [
  {
    q: "Коли відкриється?",
    a: "Хвилями, без публічної дати. Першими заходять ті, хто став у чергу раніше, а коли відкриється твоя хвиля, бот напише.",
  },
  {
    q: "Що зараз зламано?",
    a: null, // відповідь із лінком рендериться окремо
  },
  {
    q: "Що з моїми даними, якщо бета закриється?",
    a: (
      <>
        Попереджу щонайменше за 30 днів, і весь цей час експорт працюватиме.{" "}
        <a
          href="/vyhid"
          className="font-semibold text-foreground underline decoration-cardline-strong underline-offset-4 transition hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        >
          Як забрати свої дані
        </a>
        .
      </>
    ),
  },
];

export default function BetaPage() {
  // Гейт бети не має конкурувати в індексі з головною до відкриття CTA-фази
  // (noindex живе в routeMeta.json).
  usePageMeta({
    ...ROUTE_META["/beta"],
    // Сторінка noindex, тож розмітка тут не для ранжування, а для
    // краулерів із виконанням JS і ШІ-агентів (`llms.txt` веде і сюди):
    // вони читають тип і дату незалежно від robots.
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: ROUTE_META["/beta"].title,
      description: ROUTE_META["/beta"].description,
      inLanguage: "uk",
      dateModified: ROUTE_META["/beta"].lastmod,
      publisher: { "@type": "Organization", name: "Sergeant" },
    },
  });

  return (
    <SiteLayout>
      <section className="mx-auto w-full max-w-6xl px-5 pb-14 pt-12 sm:px-8 sm:pt-16">
        <p className="font-display text-xs font-medium uppercase tracking-[0.12em] text-subtle">
          Закрита бета
        </p>
        <h1 className="mt-4 max-w-3xl font-display text-3xl font-extrabold uppercase leading-[1.08] tracking-tight text-balance text-foreground-strong sm:text-5xl">
          Бета відкривається хвилями
        </h1>
        <p className="mt-6 max-w-xl text-lg leading-relaxed text-pretty text-muted">
          Відкриваю доступ частинами, щоб встигати говорити з кожним, хто
          зайшов.
        </p>
        {/* Сюди веде кожна кнопка «У чергу», тож дія має бути на першому
            екрані: до 2026-10-08 вона стояла нижче згину і на телефоні, і на
            десктопі (аудит сайту 2026-10-08, V2). */}
        <div className="mt-8">
          <TelegramCta placement="beta" label="Стати в чергу" />
        </div>
      </section>

      <section className="mx-auto grid w-full max-w-6xl gap-10 px-5 pb-16 sm:grid-cols-2 sm:gap-14 sm:px-8">
        <div>
          <h2 className="border-b-2 border-foreground-strong pb-2.5 font-display text-xs font-bold uppercase tracking-[0.08em] text-foreground-strong">
            Що отримуєш
          </h2>
          <ul className="mt-4 flex flex-col gap-4">
            {GIVE.map((item) => (
              <li
                key={item}
                className="flex items-baseline gap-2.5 text-sm font-semibold leading-relaxed text-foreground-strong"
              >
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 translate-y-px bg-foreground-strong"
                />
                {item}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h2 className="border-b-2 border-cardline-strong pb-2.5 font-display text-xs font-bold uppercase tracking-[0.08em] text-subtle">
            Що прошу натомість
          </h2>
          <p className="mt-4 max-w-md text-[15px] leading-relaxed text-muted">
            {ASK}
          </p>
        </div>
      </section>

      <section className="bg-ink py-16 sm:py-20">
        <div className="mx-auto w-full max-w-6xl px-5 sm:px-8">
          <h2 className="font-display text-2xl font-extrabold uppercase tracking-tight text-ink-text sm:text-3xl">
            Черга в бету
          </h2>
          <p className="mt-4 max-w-lg leading-relaxed text-ink-muted">
            Черга в Telegram: бот запамʼятає тебе і напише, коли відкриється
            твоя хвиля. Пошта не потрібна.
          </p>
          <div className="mt-7">
            <TelegramCta
              placement="beta"
              label="Стати в чергу"
              variant="inverse"
            />
          </div>
        </div>
      </section>

      <section className="mx-auto grid w-full max-w-6xl gap-8 px-5 py-16 sm:px-8 sm:py-20 lg:grid-cols-[320px_minmax(0,1fr)] lg:gap-16">
        <h2 className="font-display text-2xl font-extrabold uppercase tracking-tight text-foreground-strong sm:text-3xl">
          Коротко про бету
        </h2>
        <div className="border-b border-cardline">
          {MINI_FAQ.map((item) => (
            <div key={item.q} className="border-t border-cardline py-5">
              <h3 className="font-bold text-foreground-strong">{item.q}</h3>
              <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-muted">
                {item.a ?? (
                  <>
                    Список відомих проблем із датою оновлення – у розділі{" "}
                    <a
                      href="/stan#vidomi-problemy"
                      className="text-foreground underline decoration-cardline-strong underline-offset-4 transition hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                    >
                      «Доповідь про стан»
                    </a>
                    .
                  </>
                )}
              </p>
            </div>
          ))}
        </div>
      </section>
    </SiteLayout>
  );
}
