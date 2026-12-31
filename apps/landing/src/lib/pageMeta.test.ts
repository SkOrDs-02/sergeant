// @vitest-environment jsdom
/** @status Active */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ROUTE_META, usePageMeta } from "./pageMeta";

const JSON_LD_SELECTOR = 'script[type="application/ld+json"]';
const ARTICLE = { "@type": "Article", headline: "Кілька банків" };

function Metadata(props: Parameters<typeof usePageMeta>[0]) {
  usePageMeta(props);
  return null;
}

describe("метадані лендінгу після запуску React", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(() => root.unmount());
    container.remove();
    document.head.replaceChildren();
    window.history.replaceState(null, "", "/");
    vi.unstubAllGlobals();
  });

  it("оновлює метаопис і зберігає вже пререндерений JSON-LD без дублювання", async () => {
    const existingDescription = document.createElement("meta");
    existingDescription.name = "description";
    existingDescription.content = "Опис до запуску React";
    const prerendered = document.createElement("script");
    prerendered.type = "application/ld+json";
    prerendered.textContent = JSON.stringify({ "@type": "FAQPage" });
    document.head.append(existingDescription, prerendered);

    const meta = ROUTE_META["/pytannya"];
    await act(() =>
      root.render(createElement(Metadata, { ...meta, jsonLd: ARTICLE })),
    );

    expect(document.title).toBe(meta.title);
    expect(
      document.head.querySelectorAll('meta[name="description"]'),
    ).toHaveLength(1);
    expect(existingDescription.content).toBe(meta.description);
    expect([...document.head.querySelectorAll(JSON_LD_SELECTOR)]).toEqual([
      prerendered,
    ]);
    expect(prerendered.textContent).toBe('{"@type":"FAQPage"}');
  });

  it("додає абсолютні URL до JSON-LD без пререндеру й прибирає свій скрипт при демонтажі", async () => {
    const path = "/guides/kilka-bankiv";
    window.history.replaceState(null, "", path);
    const meta = ROUTE_META[path];

    await act(() =>
      root.render(createElement(Metadata, { ...meta, jsonLd: ARTICLE })),
    );

    const script = document.head.querySelector(JSON_LD_SELECTOR);
    expect(script).not.toBeNull();
    expect(JSON.parse(script?.textContent ?? "")).toMatchObject({
      "@graph": expect.arrayContaining([
        expect.objectContaining({
          "@type": "Article",
          url: new URL(path, window.location.origin).href,
          mainEntityOfPage: new URL(path, window.location.origin).href,
        }),
        expect.objectContaining({ "@type": "BreadcrumbList" }),
      ]),
    });
    await act(() => root.render(null));
    expect(document.head.querySelector(JSON_LD_SELECTOR)).toBeNull();
  });

  it("встановлює noindex для бета-сторінки й створює відсутній метаопис", async () => {
    const meta = ROUTE_META["/beta"];
    await act(() => root.render(createElement(Metadata, meta)));

    expect(
      document.head
        .querySelector('meta[name="robots"]')
        ?.getAttribute("content"),
    ).toBe("noindex");
    expect(
      document.head
        .querySelector('meta[name="description"]')
        ?.getAttribute("content"),
    ).toBe(meta.description);
    expect(document.head.querySelector(JSON_LD_SELECTOR)).toBeNull();
  });
});
