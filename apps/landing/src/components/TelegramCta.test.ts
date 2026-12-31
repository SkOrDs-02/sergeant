// @vitest-environment jsdom
/** @status Active */
import { parseLandingStartPayload } from "@sergeant/shared/lib/landingAttribution";
import { act, createElement } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANALYTICS_EVENTS, track } from "../lib/analytics";
import TelegramCta from "./TelegramCta";

vi.mock("../lib/analytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/analytics")>()),
  track: vi.fn(),
}));

function startPayload(link: HTMLAnchorElement) {
  return new URL(link.href).searchParams.get("start");
}

async function activate(
  link: HTMLAnchorElement,
  event: "click" | "auxclick",
  button: number,
) {
  document.addEventListener(event, (e) => e.preventDefault(), { once: true });
  await act(() => {
    link.dispatchEvent(
      new MouseEvent(event, { button, bubbles: true, cancelable: true }),
    );
  });
}

describe("перехід із лендінгу до Telegram", () => {
  let container: HTMLDivElement;
  let root: Root | undefined;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    window.history.replaceState(null, "", "/beta");
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.mocked(track).mockClear();
  });

  afterEach(async () => {
    await act(() => root?.unmount());
    root = undefined;
    container.remove();
    window.history.replaceState(null, "", "/");
    vi.unstubAllGlobals();
  });

  it.each(["hero", "footer", "beta"] as const)(
    "зберігає посилання з пререндеру до кліку для %s",
    async (placement) => {
      const cta = createElement(TelegramCta, { placement });
      container.innerHTML = renderToString(cta);
      const link = container.querySelector("a")!;
      expect(new URL(link.href).origin).toBe("https://t.me");
      expect(startPayload(link)).toBe(placement);
      expect(link.target).toBe("_blank");
      expect(link.relList.contains("noreferrer")).toBe(true);

      await act(() => {
        root = hydrateRoot(container, cta);
      });
      expect(container.querySelector("a")).toBe(link);
      expect(startPayload(link)).toBe(placement);
      expect(track).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["click", 0],
    ["auxclick", 1],
  ] as const)(
    "використовує однаковий ref у посиланні та події для %s",
    async (event, button) => {
      root = createRoot(container);
      await act(() =>
        root?.render(
          createElement(TelegramCta, {
            placement: "beta",
            label: "Відкрити Telegram",
            variant: "inverse",
          }),
        ),
      );
      const link = container.querySelector("a")!;
      expect(link.textContent).toBe("Відкрити Telegram");
      await activate(link, event, button);

      const parsed = parseLandingStartPayload(startPayload(link));
      expect(parsed).toMatchObject({
        placement: "beta",
        ref: expect.any(String),
      });
      expect(track).toHaveBeenCalledExactlyOnceWith(
        ANALYTICS_EVENTS.LANDING_TELEGRAM_CLICKED,
        {
          source: "beta",
          locale: "uk",
          path: "/beta",
          ref: parsed?.ref,
        },
      );
    },
  );

  it("залишає посилання без ref під час кліку правою кнопкою", async () => {
    root = createRoot(container);
    await act(() =>
      root?.render(createElement(TelegramCta, { placement: "footer" })),
    );
    const link = container.querySelector("a")!;
    await activate(link, "auxclick", 2);

    expect(startPayload(link)).toBe("footer");
    expect(track).not.toHaveBeenCalled();
  });
});
