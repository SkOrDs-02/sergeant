import { THREADS_URL } from "../lib/links";
import SiteLayout from "../components/SiteLayout";
import TelegramCta from "../components/TelegramCta";
import { telegramStartLink } from "../lib/links";
import { ROUTE_META, usePageMeta } from "../lib/pageMeta";
import { AUTHOR_NAME } from "../content/author";
import { MOBILE_CLAIM_SHORT } from "../content/mobileClaim";

export default function AboutPage() {
  usePageMeta({
    ...ROUTE_META["/about"],
    // `SoftwareApplication` поїхав на головну, де він жанрово на місці:
    // два описи одного продукту конкурували б за той самий субʼєкт.
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "AboutPage",
      name: "Що таке Sergeant",
      inLanguage: "uk",
      description:
        "Навіщо існує Sergeant, хто його робить і чому продукт влаштований саме так.",
    },
  });

  return (
    <SiteLayout>
      <section className="mx-auto w-full max-w-6xl px-5 pb-10 pt-12 sm:px-8 sm:pt-16">
        <p className="font-display text-xs font-medium uppercase tracking-[0.12em] text-subtle">
          Про проєкт
        </p>
        <h1 className="mt-4 font-display text-4xl font-extrabold uppercase leading-[1.06] tracking-tight text-foreground-strong sm:text-5xl">
          Що таке Sergeant
        </h1>
        <p className="mt-6 max-w-2xl text-lg leading-relaxed text-pretty text-foreground">
          Sergeant – український застосунок для грошей, тренувань, звичок і їжі.
          Він показує, що в цих сферах збігається в часі.
        </p>
      </section>

      <section className="mx-auto grid w-full max-w-6xl items-start gap-10 px-5 pb-16 sm:px-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-14">
        <div className="flex max-w-2xl flex-col gap-5">
          <p className="leading-relaxed text-foreground">
            Я роками вів облік у чотирьох застосунках: банк, тренування, звички,
            їжа. Кожен показував свої цифри, а звʼязувати їх доводилось у
            голові. Найцікавіше ховалось на стиках: чому в тижні без тренувань
            більшає доставки, чому в дні без сніданку частіше зривається й решта
            дня.
          </p>
          <p className="leading-relaxed text-foreground">
            Sergeant зводить ці чотири сфери в один застосунок. Користуюсь ним
            щодня і відкрито розповідаю про розробку.
          </p>
          <p className="text-subtle">– {AUTHOR_NAME}, автор Sergeant</p>
        </div>
        <figure className="paper-shadow rotate-[1.2deg] rounded-[var(--radius-card)] bg-note px-7 py-6">
          <blockquote className="text-lg font-medium leading-normal text-foreground sm:text-xl">
            «Мені був потрібен сержант: щоденний облік без нотацій і
            мотиваційних промов»
          </blockquote>
        </figure>
      </section>

      <section className="mx-auto w-full max-w-6xl px-5 pb-16 sm:px-8">
        <div className="flex max-w-2xl flex-col gap-10">
          <div>
            <h2 className="font-display text-xl font-extrabold uppercase tracking-tight text-foreground-strong sm:text-2xl">
              Чому чотири сфери
            </h2>
            <p className="mt-4 leading-relaxed text-foreground">
              Відстежувати можна й сон, настрій, читання, воду. У Sergeant
              чотири сфери, бо кожна щодня лишає слід майже без зусиль і
              перетинається з іншими: гроші записує банк, а їжа, тренування і
              звички записуються за секунди.
            </p>
          </div>

          <div>
            <h2 className="font-display text-xl font-extrabold uppercase tracking-tight text-foreground-strong sm:text-2xl">
              Як я його роблю
            </h2>
            <p className="mt-4 leading-relaxed text-foreground">
              Роблю його сам. Нова можливість зʼявляється, коли закриває
              незручність, на яку я натрапив у власному обліку. Команди немає,
              тож беру лише те, що встигаю довести до кінця.
            </p>
            <p className="mt-4 leading-relaxed text-foreground">
              {MOBILE_CLAIM_SHORT} Обіцяти дві повноцінні версії одночасно не
              буду.
            </p>
          </div>

          <div>
            <h2 className="font-display text-xl font-extrabold uppercase tracking-tight text-foreground-strong sm:text-2xl">
              Звідки назва
            </h2>
            <p className="mt-4 leading-relaxed text-foreground">
              Назва з цитати вище. Застосунок показує, що сталось за день, без
              похвал і докорів. Пару сфер можна порівняти, коли спільних днів
              набирається щонайменше десять, а звʼязок зʼявляється, лише якщо
              збіг помітний.
            </p>
          </div>
        </div>
      </section>

      <section className="mx-auto w-full max-w-6xl px-5 pb-16 sm:px-8">
        <p className="max-w-2xl leading-relaxed text-muted">
          Обіцянки продукту зібрані у{" "}
          <a
            href="/obitsyanky"
            className="font-semibold text-foreground underline decoration-cardline-strong underline-offset-4 transition hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            розділі «Що обіцяю»
          </a>
          . Що Sergeant бачить і де лежать твої дані: сторінка{" "}
          <a
            href="/data"
            className="font-semibold text-foreground underline decoration-cardline-strong underline-offset-4 transition hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            «Твої дані»
          </a>
          .
        </p>
      </section>

      <section className="bg-ink py-14 text-ink-text sm:py-16">
        <div className="mx-auto w-full max-w-6xl px-5 sm:px-8">
          <h2 className="font-display text-2xl font-extrabold uppercase tracking-tight sm:text-3xl">
            Стеж за розробкою
          </h2>
          <p className="mt-4 max-w-lg leading-relaxed text-ink-muted">
            Що змінилось у застосунку і чому, пишу в Threads і в боті бети.
          </p>
          <div className="mt-8 grid max-w-3xl gap-10 sm:grid-cols-2">
            <a
              href={THREADS_URL}
              target="_blank"
              rel="noreferrer"
              className="group border-t border-ink-line pt-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-text"
            >
              <span className="flex items-center gap-2.5">
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  aria-hidden="true"
                  className="stroke-ink-text"
                  strokeWidth="1.8"
                >
                  <path d="M12 21 C7 21 4.5 17.5 4.5 12 C4.5 6.5 7 3 12 3 C16 3 18.5 5 19 8.5 M12 21 C16.5 21 19.5 18.5 19.5 15 C19.5 11.5 16.5 10 13.5 10 C11 10 9.5 11.5 9.5 13.5 C9.5 15.5 11 16.5 12.5 16.5 C15 16.5 16.5 14.5 16.5 11.5 C16.5 8 15 6 12 6" />
                </svg>
                <span className="font-display text-base font-bold uppercase tracking-[0.06em] text-ink-text group-hover:underline">
                  Threads
                </span>
              </span>
              <span className="mt-2 block text-sm leading-relaxed text-ink-muted">
                Короткі нотатки з розробки. @sergeant.app
              </span>
            </a>
            <a
              href={telegramStartLink("footer")}
              target="_blank"
              rel="noreferrer"
              className="group border-t border-ink-line pt-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-text"
            >
              <span className="flex items-center gap-2.5">
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  aria-hidden="true"
                  className="stroke-ink-text"
                  strokeWidth="1.8"
                  strokeLinejoin="round"
                >
                  <path d="M21 4 3 11.5 9.5 14 12 20.5 15 15.5 21 4 Z M9.5 14 21 4" />
                </svg>
                <span className="font-display text-base font-bold uppercase tracking-[0.06em] text-ink-text group-hover:underline">
                  Telegram
                </span>
              </span>
              <span className="mt-2 block text-sm leading-relaxed text-ink-muted">
                Бот бети: черга й новини про хвилі.
              </span>
            </a>
          </div>
        </div>
      </section>

      <section className="mx-auto flex w-full max-w-6xl flex-col items-start justify-between gap-8 px-5 py-16 sm:px-8 lg:flex-row lg:items-center">
        <div className="flex flex-col gap-3">
          <h2 className="font-display text-2xl font-extrabold uppercase tracking-tight text-balance text-foreground-strong sm:text-3xl">
            Черга в бету
          </h2>
          <p className="max-w-lg leading-relaxed text-pretty text-muted">
            Бета відкривається хвилями. Стань у чергу, і я напишу, коли
            відкриється твоя.
          </p>
          <p className="text-sm text-subtle">
            Ядро безкоштовне назавжди · Твої дані лишаються твоїми
          </p>
        </div>
        <TelegramCta placement="beta" label="Стати в чергу" />
      </section>
    </SiteLayout>
  );
}
