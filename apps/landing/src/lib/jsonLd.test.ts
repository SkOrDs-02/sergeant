// Status: Active.
import { expect, it } from "vitest";
import { absolutizeJsonLd, enrichJsonLd, withBreadcrumb } from "./jsonLd";

it("додає резервну картинку до статті й зберігає сторонній елемент графа", () => {
  const graph = { "@graph": [{ "@type": "Article" }, null] };
  expect(
    absolutizeJsonLd(
      enrichJsonLd(graph, "/custom-article"),
      "https://example.test/",
    ),
  ).toEqual({
    "@graph": [
      {
        "@type": "Article",
        url: "https://example.test/custom-article",
        mainEntityOfPage: "https://example.test/custom-article",
        image: "https://example.test/og.png",
      },
      null,
    ],
  });
  expect(graph).toEqual({ "@graph": [{ "@type": "Article" }, null] });
});

it("не вигадує крихти для шляху гайда, якого немає в реєстрі метаданих", () => {
  const entry = { "@type": "Article" };
  expect(withBreadcrumb(entry, "/guides/unknown")).toBe(entry);
});
