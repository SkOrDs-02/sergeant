/** @status Active */
import { describe, expect, it } from "vitest";
import { render } from "../entry-server";
import { loadPage } from "./loadPage";
import { ROUTES } from "./serverRoutes";
import type { RoutePath } from "./routes";

describe("маршрути лендінгу", () => {
  it.each(Object.keys(ROUTES) as RoutePath[])(
    "завантажує той самий компонент у браузері та пререндері для %s",
    async (path) => {
      expect(await loadPage(path)).toBe(ROUTES[path]);
    },
  );

  it.each(["/nevidoma-storinka", "constructor", "__proto__"])(
    "показує сторінку 404 для невідомої адреси %s",
    async (path) => {
      expect(await loadPage(path)).toBe(ROUTES["/404"]);
    },
  );

  it("пререндерить FAQ зі структурованими даними та не переносить їх у наступну сторінку", () => {
    const origin = "https://sergeant.example";
    const faq = render("/pytannya", origin);
    const notFound = render("/404", origin);

    expect(faq.html).toContain("<h1");
    expect(faq.jsonLd).toMatchObject({
      "@type": "FAQPage",
      mainEntity: expect.arrayContaining([
        expect.objectContaining({
          "@type": "Question",
          acceptedAnswer: expect.objectContaining({ "@type": "Answer" }),
        }),
      ]),
    });
    expect(notFound.html).toContain("Такої сторінки немає");
    expect(JSON.stringify(notFound.jsonLd)).not.toContain("FAQPage");
  });
});
