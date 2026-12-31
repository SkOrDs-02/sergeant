// @vitest-environment jsdom
/** @status Active */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANALYTICS_EVENTS, track } from "../lib/analytics";
import PytannyaPage from "./PytannyaPage";

vi.mock("../lib/analytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/analytics")>()),
  track: vi.fn(),
}));

describe("сторінка запитань лендінгу", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.mocked(track).mockClear();
    window.history.replaceState(null, "", "/pytannya");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(() => root.render(createElement(PytannyaPage)));
  });

  afterEach(async () => {
    await act(() => root.unmount());
    container.remove();
    window.history.replaceState(null, "", "/");
    vi.unstubAllGlobals();
  });

  function questions() {
    return [...container.querySelectorAll<HTMLDetailsElement>("main details")];
  }

  async function toggle(question: HTMLDetailsElement) {
    const summary = question.querySelector("summary")!;
    const finished = new Promise<void>((resolve) => {
      question.addEventListener("toggle", () => resolve(), { once: true });
    });
    await act(async () => {
      summary.click();
      await finished;
    });
  }

  it("відправляє окрему подію за кожне відкриття і нічого не надсилає при закритті", async () => {
    const question = questions()[0]!;
    expect(question.open).toBe(false);
    expect(track).not.toHaveBeenCalled();

    await toggle(question);
    expect(question.open).toBe(true);
    await toggle(question);
    expect(question.open).toBe(false);
    expect(track).toHaveBeenCalledTimes(1);
    await toggle(question);

    const event = [
      ANALYTICS_EVENTS.LANDING_FAQ_OPENED,
      { question: question.querySelector("h2")?.textContent, locale: "uk" },
    ];
    expect(vi.mocked(track).mock.calls).toEqual([event, event]);
  });

  it("публікує ті самі запитання й відповіді в FAQPage та в DOM", () => {
    const script = document.head.querySelector(
      'script[type="application/ld+json"]',
    );
    const data = JSON.parse(script?.textContent ?? "");
    const rendered = questions().map((question) => ({
      "@type": "Question",
      name: question.querySelector("summary h2")?.textContent,
      acceptedAnswer: {
        "@type": "Answer",
        text: question.querySelector("p")?.textContent,
      },
    }));

    expect(rendered.length).toBeGreaterThan(1);
    expect(data).toMatchObject({ "@type": "FAQPage", mainEntity: rendered });
  });
});
