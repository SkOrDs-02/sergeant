/** @status Active */
import { describe, expect, it } from "vitest";
import { render } from "../entry-server";
import { ROUTE_META } from "./pageMeta";
import { absolutizeJsonLd, enrichJsonLd, withBreadcrumb } from "./jsonLd";

const origin = "https://sergeant.example";

describe("структуровані дані лендінгу", () => {
  it("зберігає розмітку невідомого гайда без вигаданих хлібних крихт", () => {
    const article = { "@type": "Article", headline: "Чернетка" };
    expect(withBreadcrumb(article, "/guides/not-registered/")).toBe(article);
  });

  it("використовує резервне зображення, якщо для статті немає окремого превʼю", () => {
    const route = "/new-article";
    const enriched = enrichJsonLd({ "@type": "Article" }, route);
    expect(absolutizeJsonLd(enriched, origin)).toEqual({
      "@type": "Article",
      url: origin + route,
      mainEntityOfPage: origin + route,
      image: origin + "/og.png",
    });
  });

  it("доповнює авторів і видавців у графі, зберігаючи власні поля", () => {
    const article = {
      "@type": "Article",
      url: "https://example.com/article",
      image: "/custom.png",
      publisher: { "@type": "Organization" },
      author: { "@type": "Person", name: "Автор" },
    };
    const graph = { "@graph": [article, null] };
    const original = structuredClone(graph);

    expect(
      absolutizeJsonLd(enrichJsonLd(graph, "/guides/kbzhv"), origin),
    ).toEqual({
      "@graph": [
        {
          ...article,
          image: origin + "/custom.png",
          mainEntityOfPage: origin + "/guides/kbzhv",
          publisher: {
            "@type": "Organization",
            "@id": origin + "/#organization",
            name: "Sergeant",
            url: origin + "/",
            logo: origin + "/apple-touch-icon.png",
          },
          author: { ...article.author, url: origin + "/about" },
        },
        null,
      ],
    });
    expect(graph).toEqual(original);
  });

  it("публікує в каталозі й ItemList той самий набір гайдів із реєстру", () => {
    const catalog = render("/guides", origin);
    const guides = Object.entries(ROUTE_META).filter(([route]) =>
      route.startsWith("/guides/"),
    );
    const renderedLinks = [
      ...catalog.html.matchAll(/href="(\/guides\/[^"]+)"/g),
    ].map((match) => match[1]);
    expect(renderedLinks.sort()).toEqual(guides.map(([route]) => route).sort());

    expect(catalog.jsonLd).toMatchObject({
      "@type": "ItemList",
      numberOfItems: guides.length,
      itemListElement: expect.arrayContaining(
        guides.map(([route, meta]) =>
          expect.objectContaining({ name: meta.title, url: origin + route }),
        ),
      ),
    });
  });
});
