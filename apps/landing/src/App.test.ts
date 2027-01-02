// @vitest-environment jsdom
// Status: Active.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import SiteHeader from "./components/SiteHeader";
import TelegramCta from "./components/TelegramCta";
import Wordmark from "./components/Wordmark";
import { ANALYTICS_EVENTS, track } from "./lib/analytics";
import { usePageMeta } from "./lib/pageMeta";
import PytannyaPage from "./pages/PytannyaPage";

vi.mock("./lib/analytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/analytics")>()),
  track: vi.fn(),
}));

const path = "/guides/monobank";
const meta = {
  title: "Тестовий гайд",
  description: "Метаопис з компонента",
  jsonLd: { "@type": "Article", url: path },
};
const scroll = vi.fn();

function Page() {
  usePageMeta(meta);
  return createElement("main", {
    id: "details",
    ref: (element: HTMLElement | null) => {
      if (element) element.scrollIntoView = scroll;
    },
  });
}

let root: Root;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  document.head.innerHTML = "";
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});

afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("клієнтський запуск лендингу", () => {
  it("компактний знак у підвалі зберігає посилання на головну", () => {
    act(() => root.render(createElement(Wordmark, { small: true })));
    const link = document.querySelector("a")!;
    expect(link.getAttribute("href")).toBe("/");
    expect(link.querySelector("svg")?.getAttribute("width")).toBe("18");
    expect(link.textContent).toBe("Sergeant");
  });

  it("позначає поточну сторінку й закриває мобільне меню клавішею Escape або натисканням поза шапкою", () => {
    history.replaceState(null, "", "/guides");
    act(() =>
      root.render(
        createElement(App, { pathname: "/guides", Page: SiteHeader }),
      ),
    );
    const details =
      document.querySelector<HTMLDetailsElement>("header details")!;
    const summary = details.querySelector("summary")!;
    const nav = details.querySelector('nav[aria-label="Мобільна навігація"]')!;
    const activeLink = nav.querySelector<HTMLAnchorElement>(
      'a[aria-current="page"]',
    )!;
    expect(activeLink.getAttribute("href")).toBe("/guides");
    const open = () => {
      act(() => {
        details.open = true;
        details.dispatchEvent(new Event("toggle"));
      });
      expect(summary.getAttribute("aria-label")).toBe("Закрити меню");
    };
    open();
    act(() =>
      nav.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })),
    );
    expect(details.open).toBe(true);
    activeLink.focus();
    act(() =>
      activeLink.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true }),
      ),
    );
    expect(details.open).toBe(true);
    expect(document.activeElement).toBe(activeLink);
    act(() =>
      activeLink.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      ),
    );
    expect(details.open).toBe(false);
    expect(summary.getAttribute("aria-label")).toBe("Відкрити меню");
    expect(document.activeElement).toBe(summary);
    open();
    const wordmark = document.querySelector<HTMLAnchorElement>('a[href="/"]')!;
    wordmark.focus();
    act(() =>
      wordmark.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      ),
    );
    expect(details.open).toBe(false);
    expect(document.activeElement).toBe(wordmark);
    open();
    act(() =>
      document.body.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true }),
      ),
    );
    expect(details.open).toBe(false);
    open();
    activeLink.addEventListener("click", (event) => event.preventDefault());
    act(() =>
      activeLink.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      ),
    );
    expect(details.open).toBe(false);
  });

  it("відкидає невалідний реферер і передає той самий ref у подію та посилання Telegram", () => {
    history.replaceState(null, "", "/beta");
    vi.spyOn(document, "referrer", "get").mockReturnValue("relative-url");
    const CtaPage = () =>
      createElement(TelegramCta, { placement: "beta", variant: "inverse" });
    act(() =>
      root.render(createElement(App, { pathname: "/beta", Page: CtaPage })),
    );
    expect(track).toHaveBeenCalledExactlyOnceWith(
      ANALYTICS_EVENTS.LANDING_VIEWED,
      { path: "/beta", locale: "uk" },
    );
    const link = document.querySelector<HTMLAnchorElement>("a")!;
    expect(new URL(link.href).searchParams.get("start")).toBe("beta");
    link.addEventListener("click", (event) => event.preventDefault());
    act(() =>
      link.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      ),
    );
    const start = new URL(link.href).searchParams.get("start");
    expect(start).toMatch(/^beta_[a-z0-9]{16}$/);
    expect(track).toHaveBeenLastCalledWith(
      ANALYTICS_EVENTS.LANDING_TELEGRAM_CLICKED,
      {
        path: "/beta",
        locale: "uk",
        source: "beta",
        ref: start?.slice(5),
      },
    );
  });

  it("фіксує відкриття питання й не створює подію при закритті", () => {
    history.replaceState(null, "", "/pytannya");
    act(() =>
      root.render(
        createElement(App, { pathname: "/pytannya", Page: PytannyaPage }),
      ),
    );
    vi.mocked(track).mockClear();
    const details = document.querySelector<HTMLDetailsElement>(
      'details[name="faq"]',
    )!;
    const question = details.querySelector("summary h2")!.textContent;
    act(() => {
      details.open = true;
      details.dispatchEvent(new Event("toggle"));
      details.open = false;
      details.dispatchEvent(new Event("toggle"));
    });
    expect(track).toHaveBeenCalledExactlyOnceWith(
      ANALYTICS_EVENTS.LANDING_FAQ_OPENED,
      { locale: "uk", question },
    );
  });

  it("зберігає пререндерені JSON-LD і метатег, прокручує до якоря", () => {
    history.replaceState(null, "", path + "#details");
    document.head.innerHTML =
      '<meta name="description" content="До гідрації"><script type="application/ld+json">{"@type":"Article"}</script>';
    const script = document.head.querySelector("script");
    const description = document.head.querySelector("meta");
    vi.spyOn(document, "referrer", "get").mockReturnValue(
      location.origin + "/guides",
    );
    act(() => root.render(createElement(App, { pathname: path, Page })));
    expect(document.title).toBe(meta.title);
    expect(
      document.head.querySelectorAll('meta[name="description"]'),
    ).toHaveLength(1);
    expect(description?.getAttribute("content")).toBe(meta.description);
    expect(
      document.head.querySelectorAll('script[type="application/ld+json"]'),
    ).toHaveLength(1);
    expect(document.head.querySelector("script")).toBe(script);
    expect(scroll).toHaveBeenCalledOnce();
    expect(track).toHaveBeenCalledExactlyOnceWith(
      ANALYTICS_EVENTS.LANDING_VIEWED,
      { path, locale: "uk" },
    );
  });

  it("у dev додає абсолютні JSON-LD і крихти, без якоря скрол не змінює", () => {
    history.replaceState(null, "", path);
    const referrer = "https://example.test/guide";
    vi.spyOn(document, "referrer", "get").mockReturnValue(referrer);
    act(() => root.render(createElement(App, { pathname: path, Page })));
    const script = document.head.querySelector(
      'script[type="application/ld+json"]',
    );
    expect(JSON.parse(script?.textContent ?? "null")).toMatchObject({
      "@graph": [
        { "@type": "Article", url: location.origin + path },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { item: location.origin + "/" },
            { item: location.origin + "/guides" },
            { item: location.origin + path },
          ],
        },
      ],
    });
    expect(scroll).not.toHaveBeenCalled();
    expect(track).toHaveBeenCalledExactlyOnceWith(
      ANALYTICS_EVENTS.LANDING_VIEWED,
      { path, locale: "uk", referrer },
    );
    act(() => root.render(null));
    expect(
      document.head.querySelector('script[type="application/ld+json"]'),
    ).toBeNull();
  });

  it("позначає сторінку noindex у браузері, коли пререндеру немає", () => {
    history.replaceState(null, "", "/beta");
    function BetaPage() {
      usePageMeta({ title: "Бета", description: "Вхід", noindex: true });
      return null;
    }
    act(() =>
      root.render(createElement(App, { pathname: "/beta", Page: BetaPage })),
    );
    expect(
      document.head
        .querySelector('meta[name="robots"]')
        ?.getAttribute("content"),
    ).toBe("noindex");
  });
});
