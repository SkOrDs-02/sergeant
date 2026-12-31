// @vitest-environment jsdom
/** @status Active */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CurrentRouteContext } from "../lib/currentRoute";
import SiteHeader from "./SiteHeader";

describe("мобільне меню лендінгу", () => {
  let container: HTMLDivElement;
  let root: Root;
  let menu: HTMLDetailsElement;
  let trigger: HTMLElement;
  let guides: HTMLAnchorElement;
  let outside: HTMLButtonElement;

  beforeEach(async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    outside = document.createElement("button");
    document.body.append(container, outside);
    root = createRoot(container);
    await act(() =>
      root.render(
        createElement(
          CurrentRouteContext.Provider,
          { value: "/guides" },
          createElement(SiteHeader),
        ),
      ),
    );
    menu = container.querySelector("details")!;
    trigger = menu.querySelector("summary")!;
    guides = menu.querySelector('a[href="/guides"]')!;
  });

  afterEach(async () => {
    await act(() => root.unmount());
    container.remove();
    outside.remove();
    vi.unstubAllGlobals();
  });

  async function openMenu() {
    await act(() => {
      menu.open = true;
      menu.dispatchEvent(new Event("toggle"));
    });
  }

  it("позначає поточний маршрут та синхронізує назву кнопки з нативним меню", async () => {
    expect(trigger.getAttribute("aria-label")).toBe("Відкрити меню");
    expect(guides.getAttribute("aria-current")).toBe("page");
    expect(
      menu.querySelector('a[href="/hroshi"]')?.hasAttribute("aria-current"),
    ).toBe(false);
    await openMenu();
    expect(trigger.getAttribute("aria-label")).toBe("Закрити меню");
  });

  it("повертає фокус із посилання на кнопку меню після Escape", async () => {
    await openMenu();
    guides.focus();
    expect(document.activeElement).toBe(guides);

    await act(() => {
      guides.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });

    expect(menu.open).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it("залишає фокус зовні, якщо Escape натиснули поза меню", async () => {
    await openMenu();
    outside.focus();
    await act(() => {
      outside.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });

    expect(menu.open).toBe(false);
    expect(document.activeElement).toBe(outside);
  });

  it("ігнорує інші клавіші й закривається лише від кліку поза шапкою", async () => {
    await openMenu();
    await act(() => {
      guides.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true }),
      );
      guides.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(menu.open).toBe(true);

    await act(() => {
      outside.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(menu.open).toBe(false);
  });

  it("закривається при переході за посиланням", async () => {
    await openMenu();
    guides.addEventListener("click", (event) => event.preventDefault(), {
      once: true,
    });
    await act(() => guides.click());

    expect(menu.open).toBe(false);
  });
});
