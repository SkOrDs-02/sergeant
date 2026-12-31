import SiteLayout from "../components/SiteLayout";
import { ROUTE_META, usePageMeta } from "../lib/pageMeta";
import { TELEGRAM_BOT_URL, THREADS_URL } from "../lib/links";
import { GUIDES } from "./guideCatalog";

/**
 * Порядок груп той самий, що в шапці сайту: гайд шукають через модуль, з
 * якого прийшли. При девʼятьох гайдах плоский список читався як безлад –
 * фінансові стояли на позиціях 1, 3, 8 і 9 просто тому, що в такому
 * порядку дописувались.
 */
const GROUPS = [
  { href: "/hroshi", label: "Гроші" },
  { href: "/yizha", label: "Їжа" },
  { href: "/zvychky", label: "Звички" },
  { href: "/zvyazky", label: "Звʼязки" },
  { href: "/data", label: "Твої дані" },
];

export default function GuidesPage() {
  usePageMeta({
    ...ROUTE_META["/guides"],
    // Каталог – це перелік, а не наратив: ItemList віддає краулеру склад
    // хабу машинно, без переписування самих карток.
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: "Гайди Sergeant",
      inLanguage: "uk",
      numberOfItems: GUIDES.length,
      itemListElement: GUIDES.map((guide, index) => ({
        "@type": "ListItem",
        position: index + 1,
        name: ROUTE_META[guide.href].title,
        url: guide.href,
      })),
    },
  });

  return (
    <SiteLayout mainClassName="mx-auto w-full max-w-3xl px-5 pb-24 pt-12 sm:px-8 sm:pt-16">
      <h1 className="text-4xl font-bold tracking-tight text-foreground-strong sm:text-5xl">
        Гайди
      </h1>
      <p className="mt-5 max-w-xl leading-relaxed text-muted">
        Розбори про гроші, їжу, звички й дані. Коротка відповідь – на початку
        кожного.
      </p>

      {GROUPS.map((group) => {
        const inGroup = GUIDES.filter((g) => g.module.href === group.href);
        if (inGroup.length === 0) return null;
        return (
          <section key={group.href} className="mt-12">
            <h2 className="text-xs font-bold text-subtle">
              <a
                href={group.href}
                className="inline-flex min-h-11 items-center underline decoration-cardline-strong underline-offset-4 transition hover:text-foreground-strong hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              >
                {group.label}
              </a>
            </h2>
            <div className="mt-3 border-b border-cardline">
              {inGroup.map((guide) => (
                <a
                  key={guide.href}
                  href={guide.href}
                  className="group block border-t border-cardline py-6 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                >
                  <h3 className="max-w-2xl text-xl font-bold leading-snug text-balance text-foreground-strong group-hover:underline sm:text-2xl">
                    {ROUTE_META[guide.href].title}
                  </h3>
                  <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-muted">
                    {guide.teaser}
                  </p>
                </a>
              ))}
            </div>
          </section>
        );
      })}

      <p className="mt-8 text-sm text-subtle">
        Про нові гайди пишу в{" "}
        <a
          href={THREADS_URL}
          target="_blank"
          rel="noreferrer"
          className="underline decoration-cardline-strong underline-offset-4 transition hover:text-foreground-strong hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        >
          Threads
        </a>{" "}
        і{" "}
        <a
          href={TELEGRAM_BOT_URL}
          target="_blank"
          rel="noreferrer"
          className="underline decoration-cardline-strong underline-offset-4 transition hover:text-foreground-strong hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        >
          Telegram
        </a>
        .
      </p>
    </SiteLayout>
  );
}
