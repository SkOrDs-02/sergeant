// @vitest-environment jsdom
// Status: Active.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createRoot, hydrateRoot, loadPage, render, initAnalytics } = vi.hoisted(
  () => {
    const render = vi.fn();
    return {
      render,
      createRoot: vi.fn(() => ({ render })),
      hydrateRoot: vi.fn(),
      loadPage: vi.fn(),
      initAnalytics: vi.fn(),
    };
  },
);
vi.mock("react-dom/client", () => ({ createRoot, hydrateRoot }));
vi.mock("./routing/loadPage", () => ({ loadPage }));
vi.mock("./lib/analytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/analytics")>()),
  initAnalytics,
}));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
});

describe("вхідний модуль лендингу", () => {
  it("чекає на сторінку і гідрує наявний HTML замість повторного рендера", async () => {
    document.body.innerHTML = '<div id="root"><main>Пререндер</main></div>';
    history.replaceState(null, "", "/guides/monobank/");
    let resolvePage!: (page: () => null) => void;
    loadPage.mockReturnValueOnce(
      new Promise<() => null>((resolve) => {
        resolvePage = resolve;
      }),
    );
    await import("./main");
    expect(initAnalytics).toHaveBeenCalledOnce();
    expect(loadPage).toHaveBeenCalledExactlyOnceWith("/guides/monobank");
    expect(hydrateRoot).not.toHaveBeenCalled();
    expect(document.querySelector("main")?.textContent).toBe("Пререндер");

    resolvePage(() => null);
    await vi.dynamicImportSettled();
    expect(hydrateRoot).toHaveBeenCalledExactlyOnceWith(
      document.getElementById("root"),
      expect.any(Object),
    );
    expect(createRoot).not.toHaveBeenCalled();
  });

  it("рендерить порожній корінь dev-сервера звичайним способом", async () => {
    document.body.innerHTML = '<div id="root"></div>';
    history.replaceState(null, "", "/");
    loadPage.mockResolvedValueOnce(() => null);
    await import("./main");
    await vi.dynamicImportSettled();
    expect(loadPage).toHaveBeenCalledExactlyOnceWith("/");
    expect(createRoot).toHaveBeenCalledExactlyOnceWith(
      document.getElementById("root"),
    );
    expect(render).toHaveBeenCalledOnce();
    expect(hydrateRoot).not.toHaveBeenCalled();
  });
});
