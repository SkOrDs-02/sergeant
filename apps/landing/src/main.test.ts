// @vitest-environment jsdom
/** @status Active */
import { act, createElement } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initAnalytics } from "./lib/analytics";
import { loadPage } from "./routing/loadPage";

vi.mock("react-dom/client", async (importOriginal) => {
  const client = await importOriginal<typeof import("react-dom/client")>();
  return {
    ...client,
    createRoot: vi.fn(client.createRoot),
    hydrateRoot: vi.fn(client.hydrateRoot),
  };
});
vi.mock("./lib/analytics", () => ({
  ANALYTICS_EVENTS: { LANDING_VIEWED: "landing_viewed" },
  LANDING_LOCALE: "uk",
  initAnalytics: vi.fn(),
  track: vi.fn(),
}));
vi.mock("./routing/loadPage", () => ({ loadPage: vi.fn() }));

function Page() {
  return createElement("h1", null, "Питання про Sergeant");
}

async function start() {
  await act(async () => {
    await import("./main");
    await vi.dynamicImportSettled();
  });
}

describe("запуск лендінгу", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.mocked(loadPage).mockResolvedValue(Page);
    window.history.replaceState(null, "", "/pytannya/");
    container = document.createElement("div");
    container.id = "root";
    document.body.append(container);
  });

  afterEach(async () => {
    const root =
      vi.mocked(hydrateRoot).mock.results[0]?.value ??
      vi.mocked(createRoot).mock.results[0]?.value;
    await act(() => root?.unmount());
    container.remove();
    window.history.replaceState(null, "", "/");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("гідрує наявний HTML без заміни елементів після завантаження чанка", async () => {
    container.innerHTML = "<h1>Питання про Sergeant</h1>";
    const originalHeading = container.firstElementChild;

    await start();

    expect(initAnalytics).toHaveBeenCalledTimes(1);
    expect(loadPage).toHaveBeenCalledExactlyOnceWith("/pytannya");
    expect(hydrateRoot).toHaveBeenCalledTimes(1);
    expect(createRoot).not.toHaveBeenCalled();
    expect(container.firstElementChild).toBe(originalHeading);
  });

  it("рендерить сторінку з нуля, коли контейнер порожній", async () => {
    await start();

    expect(hydrateRoot).not.toHaveBeenCalled();
    expect(createRoot).toHaveBeenCalledExactlyOnceWith(container);
    expect(container.querySelector("h1")?.textContent).toBe(
      "Питання про Sergeant",
    );
  });

  it("зберігає статичний HTML, якщо чанк сторінки недоступний", async () => {
    container.innerHTML =
      '<h1>Питання про Sergeant</h1><a href="/guides">Гайди</a>';
    const originalMarkup = container.innerHTML;
    const error = new Error("Page chunk unavailable");
    vi.mocked(loadPage).mockRejectedValueOnce(error);
    const report = vi.spyOn(console, "error").mockImplementation(() => {});

    await start();

    expect(report).toHaveBeenCalledExactlyOnceWith(
      "Не вдалося запустити сторінку лендінгу",
      error,
    );
    expect(createRoot).not.toHaveBeenCalled();
    expect(hydrateRoot).not.toHaveBeenCalled();
    expect(container.innerHTML).toBe(originalMarkup);
  });
});
