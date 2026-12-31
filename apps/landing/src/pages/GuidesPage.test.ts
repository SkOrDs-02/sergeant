/** @status Active */
import { expect, it, vi } from "vitest";
import { render } from "../entry-server";

vi.mock("./guideCatalog", async (importOriginal) => {
  const { GUIDES } = await importOriginal<typeof import("./guideCatalog")>();
  return { GUIDES: GUIDES.filter((guide) => guide.module.href !== "/data") };
});

it("ховає порожню групу й лишає доступними інші гайди в HTML та JSON-LD", () => {
  const origin = "https://sergeant.example";
  const { html, jsonLd } = render("/guides", origin);

  expect(html).not.toMatch(/<h2[^>]*><a href="\/data"/);
  expect(html).not.toContain('href="/guides/bank-bezpeka"');
  expect(html).toMatch(/<h2[^>]*><a href="\/hroshi"/);
  expect(html).toContain('href="/guides/monobank"');

  expect(jsonLd).toMatchObject({
    "@type": "ItemList",
    itemListElement: expect.arrayContaining([
      expect.objectContaining({ url: origin + "/guides/monobank" }),
    ]),
  });
  expect(JSON.stringify(jsonLd)).not.toContain(origin + "/guides/bank-bezpeka");
});
