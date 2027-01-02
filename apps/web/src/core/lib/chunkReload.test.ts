/** @vitest-environment jsdom */
import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";

import {
  ChunkPersistentError,
  MAX_RELOADS,
  RESET_AFTER_MS,
  isChunkLoadError,
  reloadOnceForChunkError,
  installChunkLoadRecover,
  __resetChunkReloadInstalledForTests,
} from "./chunkReload";
import {
  installTypedInputTracker,
  registerDirtyState,
  resetDirtyStateForTests,
} from "@shared/lib/ui/dirtyState";
import { setMutationProbe } from "../app/updateGate";
import {
  PWA_RELOAD_DEFERRED_EVENT,
  type ReloadDeferredDetail,
} from "../app/swReload";

describe("isChunkLoadError", () => {
  it("matches Vite dynamic import error message", () => {
    const err = new TypeError(
      "Failed to fetch dynamically imported module: https://x/assets/Page-a.js",
    );
    expect(isChunkLoadError(err)).toBe(true);
  });

  it("matches Webpack-style ChunkLoadError name", () => {
    const err = Object.assign(new Error("boom"), { name: "ChunkLoadError" });
    expect(isChunkLoadError(err)).toBe(true);
  });

  it("matches Safari 'module script failed' wording", () => {
    expect(
      isChunkLoadError(new Error("Importing a module script failed.")),
    ).toBe(true);
  });

  it("matches MIME-type rejection from SPA-fallback HTML", () => {
    expect(
      isChunkLoadError(
        new Error(
          "Refused to apply style: 'text/html' is not a valid JavaScript MIME type.",
        ),
      ),
    ).toBe(true);
  });

  it("matches Loading chunk N failed", () => {
    expect(isChunkLoadError(new Error("Loading chunk 42 failed."))).toBe(true);
  });

  it("returns false for unrelated errors", () => {
    expect(isChunkLoadError(new Error("network down"))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
    expect(isChunkLoadError("just a string")).toBe(false);
  });

  it("treats raw string with chunk pattern as match", () => {
    expect(
      isChunkLoadError("Failed to fetch dynamically imported module: x.js"),
    ).toBe(true);
  });

  it("matches a chunk error supplied by an object's string representation", () => {
    const reason = {
      toString: () => "Failed to fetch dynamically imported module: x.js",
    };
    expect(isChunkLoadError(reason)).toBe(true);
  });

  it("ignores a rejection object with no readable message", () => {
    expect(isChunkLoadError(Object.create(null))).toBe(false);
    expect(
      isChunkLoadError({
        toString() {
          throw new Error("unreadable error");
        },
      }),
    ).toBe(false);
  });

  it.each(["name", "message", "toString"])(
    "ignores an error payload whose %s getter throws",
    (property) => {
      const reason = Object.defineProperty({}, property, {
        get() {
          throw new Error("unreadable property");
        },
      });
      expect(isChunkLoadError(reason)).toBe(false);
    },
  );

  it("ignores primitive rejections and non-string results from toString", () => {
    expect(isChunkLoadError(42)).toBe(false);
    expect(isChunkLoadError({ toString: () => Symbol("chunk") })).toBe(false);
  });

  // Аудит телеметрії 2026-08-16: 18 користувачів на SERGEANT-API-M /
  // SERGEANT-WEB-R. `sqlite3.wasm` тягне власний `fetch()` у emscripten-glue,
  // тому старі патерни (усі про JS-модулі) цей стейл-асет не бачили.
  it("matches emscripten wasm fetch abort from a stale deploy", () => {
    expect(
      isChunkLoadError(
        new Error(
          "Aborted(both async and sync fetching of the wasm failed). Build with -sASSERTIONS for more info.",
        ),
      ),
    ).toBe(true);
  });

  it("matches the async wasm prepare failure wording", () => {
    expect(
      isChunkLoadError(
        new Error("failed to asynchronously prepare wasm: TypeError"),
      ),
    ).toBe(true);
  });
});

it("does not install recovery or reload when there is no browser window", () => {
  __resetChunkReloadInstalledForTests();
  vi.stubGlobal("window", undefined);
  try {
    expect(() => installChunkLoadRecover()).not.toThrow();
    expect(reloadOnceForChunkError(1_000)).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("reloadOnceForChunkError", () => {
  let reloadSpy: ReturnType<typeof vi.fn>;
  let originalLocation: Location;

  beforeEach(() => {
    sessionStorage.clear();
    originalLocation = window.location;
    reloadSpy = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, reload: reloadSpy },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  it("reloads once and stamps sessionStorage", () => {
    expect(reloadOnceForChunkError(1_000)).toBe(true);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem("__sergeant_chunk_reload_at")).toBe("1000");
  });

  it("keeps the page when the browser denies access to sessionStorage", () => {
    const denied = vi
      .spyOn(window, "sessionStorage", "get")
      .mockImplementation(() => {
        throw new DOMException("Storage unavailable", "SecurityError");
      });
    try {
      expect(reloadOnceForChunkError(1_000)).toBe(false);
      expect(reloadSpy).not.toHaveBeenCalled();
    } finally {
      denied.mockRestore();
    }
    expect(reloadOnceForChunkError(1_000)).toBe(true);
  });

  it("keeps the page when the reload budget cannot be persisted", () => {
    const denied = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("Storage full", "QuotaExceededError");
      });
    try {
      expect(reloadOnceForChunkError(1_000)).toBe(false);
      expect(reloadSpy).not.toHaveBeenCalled();
    } finally {
      denied.mockRestore();
    }
    expect(reloadOnceForChunkError(1_000)).toBe(true);
  });

  // Офлайн reload міняє живий застосунок на порожню сторінку і нічого не
  // лікує. Перевіряємо і що релоаду немає, і що спроба не зʼїла бюджет
  // `MAX_RELOADS` — він потрібен реальному stale-деплою, а не тунелю метро.
  describe("offline guard", () => {
    function setOnLine(value: boolean) {
      Object.defineProperty(navigator, "onLine", {
        configurable: true,
        value,
      });
    }

    afterEach(() => {
      setOnLine(true);
    });

    it("refuses to reload while offline", () => {
      setOnLine(false);
      expect(reloadOnceForChunkError(1_000)).toBe(false);
      expect(reloadSpy).not.toHaveBeenCalled();
    });

    it("does not consume the reload budget while offline", () => {
      setOnLine(false);
      reloadOnceForChunkError(1_000);
      expect(sessionStorage.getItem("__sergeant_chunk_reload_at")).toBeNull();
      expect(
        sessionStorage.getItem("__sergeant_chunk_reload_count"),
      ).toBeNull();

      // Мережа повернулась — перший же реальний збій має пройти нормально.
      setOnLine(true);
      expect(reloadOnceForChunkError(2_000)).toBe(true);
      expect(reloadSpy).toHaveBeenCalledTimes(1);
    });
  });

  // data-45: stale-чанк у вкладці, яку SW-оновлення вже не перезавантажило
  // (інша вкладка прийняла оновлення), не має тихо стирати незбережений ввід.
  // Тести ганяють справжні `dirtyState` / `updateGate` / `swReload`.
  describe("незбережений ввід (data-45)", () => {
    const deferred: ReloadDeferredDetail[] = [];
    const onDeferred = (event: Event) => {
      deferred.push((event as CustomEvent<ReloadDeferredDetail>).detail);
    };

    beforeEach(() => {
      deferred.length = 0;
      resetDirtyStateForTests();
      setMutationProbe(null);
      window.addEventListener(PWA_RELOAD_DEFERRED_EVENT, onDeferred);
    });

    afterEach(() => {
      window.removeEventListener(PWA_RELOAD_DEFERRED_EVENT, onDeferred);
      resetDirtyStateForTests();
      setMutationProbe(null);
      document.body.innerHTML = "";
    });

    it("відкрита форма (реєстр непорожній): reload немає, тост-подія stale-chunk", async () => {
      const release = registerDirtyState();

      expect(reloadOnceForChunkError(1_000)).toBe(false);
      expect(reloadSpy).not.toHaveBeenCalled();

      await Promise.resolve();
      expect(deferred).toEqual([{ reason: "stale-chunk" }]);

      // Людина зберегла/закрила форму: наступний збій лікується reload-ом.
      release();
      expect(reloadOnceForChunkError(2_000)).toBe(true);
      expect(reloadSpy).toHaveBeenCalledTimes(1);
    });

    it("guardUnsavedInput: false (boundary сам розмонтував форму): reload є, подія відкладення не шлеться", async () => {
      registerDirtyState();

      expect(reloadOnceForChunkError(1_000, { guardUnsavedInput: false })).toBe(
        true,
      );
      expect(reloadSpy).toHaveBeenCalledTimes(1);

      await Promise.resolve();
      expect(deferred).toEqual([]);
    });

    it("відмова не зʼїдає бюджет cooldown/MAX_RELOADS", () => {
      const release = registerDirtyState();
      for (let i = 0; i < MAX_RELOADS + 2; i += 1) {
        expect(reloadOnceForChunkError(1_000 + i)).toBe(false);
      }
      expect(sessionStorage.getItem("__sergeant_chunk_reload_at")).toBeNull();
      expect(
        sessionStorage.getItem("__sergeant_chunk_reload_count"),
      ).toBeNull();
      release();
      expect(reloadOnceForChunkError(5_000)).toBe(true);
    });

    it("непорожнє інлайн-поле (трекер вводу) блокує reload", () => {
      const untrack = installTypedInputTracker(document);
      const input = document.createElement("input");
      input.type = "text";
      document.body.appendChild(input);
      input.value = "82,5";
      input.dispatchEvent(new Event("input", { bubbles: true }));

      expect(reloadOnceForChunkError(1_000)).toBe(false);
      expect(reloadSpy).not.toHaveBeenCalled();

      input.remove();
      expect(reloadOnceForChunkError(2_000)).toBe(true);
      untrack();
    });

    it("мутація в польоті (проба з main.tsx) блокує reload", () => {
      setMutationProbe(() => true);
      expect(reloadOnceForChunkError(1_000)).toBe(false);
      expect(reloadSpy).not.toHaveBeenCalled();

      setMutationProbe(() => false);
      expect(reloadOnceForChunkError(2_000)).toBe(true);
    });

    it("installChunkLoadRecover: vite:preloadError при відкритій формі не перезавантажує", async () => {
      __resetChunkReloadInstalledForTests();
      installChunkLoadRecover();
      const release = registerDirtyState();

      const event = new Event("vite:preloadError", { cancelable: true });
      window.dispatchEvent(event);

      expect(reloadSpy).not.toHaveBeenCalled();
      // Не preventDefault: помилка доходить до ErrorBoundary з ручним reload.
      expect(event.defaultPrevented).toBe(false);
      release();
      __resetChunkReloadInstalledForTests();
    });
  });

  it("blocks reload within cooldown window (10s)", () => {
    expect(reloadOnceForChunkError(1_000)).toBe(true);
    expect(reloadOnceForChunkError(5_000)).toBe(false);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it("allows reload after cooldown window passes", () => {
    expect(reloadOnceForChunkError(1_000)).toBe(true);
    expect(reloadOnceForChunkError(11_001)).toBe(true);
    expect(reloadSpy).toHaveBeenCalledTimes(2);
  });

  describe("MAX_RELOADS counter-window guard (PR-36 / L9)", () => {
    let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
    let persistentEventSpy: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      persistentEventSpy = vi.fn();
      window.addEventListener(
        "sergeant:chunk-persistent-error",
        persistentEventSpy as EventListener,
      );
    });

    afterEach(() => {
      consoleErrorSpy.mockRestore();
      window.removeEventListener(
        "sergeant:chunk-persistent-error",
        persistentEventSpy as EventListener,
      );
    });

    it(`refuses reload after MAX_RELOADS (${MAX_RELOADS}) within window`, () => {
      // 4 reload-events spaced 11s apart so each clears the 10s cooldown.
      // First MAX_RELOADS succeed (counter incremented each time); the
      // (MAX_RELOADS+1)-th must be blocked.
      const base = 100_000;
      for (let i = 0; i < MAX_RELOADS; i++) {
        expect(reloadOnceForChunkError(base + i * 11_000)).toBe(true);
      }
      expect(reloadSpy).toHaveBeenCalledTimes(MAX_RELOADS);

      // (MAX_RELOADS + 1)-th attempt — refused.
      expect(reloadOnceForChunkError(base + MAX_RELOADS * 11_000)).toBe(false);
      expect(reloadSpy).toHaveBeenCalledTimes(MAX_RELOADS);

      // Side-channels: console.error + custom event for the UI/Sentry.
      expect(consoleErrorSpy).toHaveBeenCalled();
      expect(persistentEventSpy).toHaveBeenCalledTimes(1);
      const dispatchedEvent = persistentEventSpy.mock
        .calls[0]![0] as CustomEvent<{
        reloadCount: number;
        error: ChunkPersistentError;
      }>;
      expect(dispatchedEvent.detail.reloadCount).toBe(MAX_RELOADS);
      expect(dispatchedEvent.detail.error).toBeInstanceOf(ChunkPersistentError);
      expect(dispatchedEvent.detail.error.name).toBe("ChunkPersistentError");
    });

    it(`resets counter after RESET_AFTER_MS (${RESET_AFTER_MS / 60_000}min) of quiet`, () => {
      // Burn through MAX_RELOADS.
      const base = 100_000;
      for (let i = 0; i < MAX_RELOADS; i++) {
        expect(reloadOnceForChunkError(base + i * 11_000)).toBe(true);
      }
      // Refused immediately after — verifies the limit is in force.
      expect(reloadOnceForChunkError(base + MAX_RELOADS * 11_000)).toBe(false);

      // Silence > RESET_AFTER_MS — counter must reset on next attempt.
      const afterReset = base + RESET_AFTER_MS + 60_000;
      expect(reloadOnceForChunkError(afterReset)).toBe(true);
      // Still allowed for further (MAX_RELOADS - 1) attempts in new window.
      for (let i = 1; i < MAX_RELOADS; i++) {
        expect(reloadOnceForChunkError(afterReset + i * 11_000)).toBe(true);
      }
      expect(reloadSpy).toHaveBeenCalledTimes(MAX_RELOADS * 2);
    });

    it("counter and time-cooldown coexist — cooldown blocks first, counter caps later", () => {
      // First reload succeeds.
      expect(reloadOnceForChunkError(1_000)).toBe(true);
      // Within 10s cooldown — blocked by Layer 1, counter NOT bumped.
      expect(reloadOnceForChunkError(5_000)).toBe(false);
      expect(reloadOnceForChunkError(9_000)).toBe(false);
      // After cooldown — second reload bumps counter.
      expect(reloadOnceForChunkError(12_000)).toBe(true);
      expect(reloadSpy).toHaveBeenCalledTimes(2);
    });

    it.each(["NaN", "-10"])(
      "restores the limit after a corrupt counter (%s)",
      (value) => {
        const base = 100_000;
        sessionStorage.setItem(
          "__sergeant_chunk_reload_first_at",
          String(base),
        );
        sessionStorage.setItem("__sergeant_chunk_reload_count", value);
        for (let i = 0; i < MAX_RELOADS; i++) {
          expect(reloadOnceForChunkError(base + i * 11_000)).toBe(true);
        }
        expect(reloadOnceForChunkError(base + MAX_RELOADS * 11_000)).toBe(
          false,
        );
        expect(reloadSpy).toHaveBeenCalledTimes(MAX_RELOADS);
        expect(persistentEventSpy).toHaveBeenCalledOnce();
      },
    );
  });
});

describe("installChunkLoadRecover", () => {
  let originalLocation: Location;
  let reloadSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    __resetChunkReloadInstalledForTests();
    sessionStorage.clear();
    originalLocation = window.location;
    reloadSpy = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, reload: reloadSpy },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  it("не перериває вихід зі сторінки через скасований імпорт", () => {
    installChunkLoadRecover();
    window.dispatchEvent(new Event("beforeunload"));
    window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
    expect(reloadSpy).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);

    window.dispatchEvent(new Event("pageshow"));
    window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it("відновлює обробку помилок після скасованої навігації", () => {
    vi.useFakeTimers();
    try {
      installChunkLoadRecover();
      window.dispatchEvent(new Event("beforeunload"));
      vi.advanceTimersByTime(3000);
      window.dispatchEvent(
        new Event("vite:preloadError", { cancelable: true }),
      );
      expect(reloadSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reloads on vite:preloadError and prevents default", () => {
    installChunkLoadRecover();
    const event = new Event("vite:preloadError", { cancelable: true });
    window.dispatchEvent(event);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it("reloads on unhandledrejection with chunk-load reason", () => {
    installChunkLoadRecover();
    const reason = new TypeError(
      "Failed to fetch dynamically imported module: x.js",
    );
    // Build event manually — happy-dom doesn't ship PromiseRejectionEvent.
    const event = new Event("unhandledrejection", {
      cancelable: true,
    }) as Event & { reason: unknown };
    Object.defineProperty(event, "reason", { value: reason });
    window.dispatchEvent(event);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it("ignores unrelated unhandledrejection", () => {
    installChunkLoadRecover();
    const event = new Event("unhandledrejection", {
      cancelable: true,
    }) as Event & { reason: unknown };
    Object.defineProperty(event, "reason", { value: new Error("network") });
    window.dispatchEvent(event);
    expect(reloadSpy).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("reloads on a script error with a known chunk failure", () => {
    installChunkLoadRecover();
    const event = new ErrorEvent("error", {
      cancelable: true,
      error: new TypeError("Failed to fetch dynamically imported module: x.js"),
    });
    window.dispatchEvent(event);
    expect(reloadSpy).toHaveBeenCalledOnce();
    expect(event.defaultPrevented).toBe(true);
  });

  it("lets Vite surface the original error when the reload budget cannot be saved", () => {
    installChunkLoadRecover();
    const denied = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("Storage full", "QuotaExceededError");
      });
    try {
      const event = new Event("vite:preloadError", { cancelable: true });
      window.dispatchEvent(event);
      expect(reloadSpy).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    } finally {
      denied.mockRestore();
    }
  });

  it("is idempotent across multiple installs", () => {
    installChunkLoadRecover();
    installChunkLoadRecover();
    installChunkLoadRecover();
    const event = new Event("vite:preloadError", { cancelable: true });
    window.dispatchEvent(event);
    // Якби listeners додались тричі — reload позвався б тричі (один з них
    // зашпорить cooldown, але вже після першого виклику; зараз — рівно 1).
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });
});
