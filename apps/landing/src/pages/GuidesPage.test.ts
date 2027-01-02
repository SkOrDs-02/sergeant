// Status: Active.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { takeSsgJsonLd } from "../lib/ssgJsonLd";
import GuidesPage from "./GuidesPage";

vi.mock("../lib/guideCatalog", async (importOriginal) => {
  const catalog = await importOriginal<typeof import("../lib/guideCatalog")>();
  return {
    ...catalog,
    GUIDES: catalog.GUIDES.filter((guide) => guide.groupHref !== "/data"),
  };
});

it("пропускає порожню групу в HTML і перелічує лише наявні гайди в JSON-LD", () => {
  const html = renderToStaticMarkup(createElement(GuidesPage));

  expect(html).toMatch(/<h2\b[^>]*><a href="\/hroshi"/);
  expect(html).not.toMatch(/<h2\b[^>]*><a href="\/data"/);
  expect(html).toContain('href="/guides/monobank"');
  expect(html).not.toContain('href="/guides/bank-bezpeka"');
  const visibleGuideLinks = [...html.matchAll(/href="(\/guides\/[^"]+)"/g)];
  const metadata = takeSsgJsonLd();
  expect(metadata).toMatchObject({
    "@type": "ItemList",
    numberOfItems: visibleGuideLinks.length,
    itemListElement: expect.arrayContaining(
      visibleGuideLinks.map(([, url]) => expect.objectContaining({ url })),
    ),
  });
  expect(JSON.stringify(metadata)).not.toContain("/guides/bank-bezpeka");
});
