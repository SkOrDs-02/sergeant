// Status: Active

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __resetActiveUserKeyForTests } from "./activeUserKey";
import { setupCacheRoutes } from "./cache";
import { CACHE_NAMES } from "./version";

type PrecacheEntry = string | { url: string; revision: string | null };
type RequestContext = { request: Request; url: URL };
type RuntimeMatcher = (context: RequestContext) => boolean;
type NavigationHandler = (context: RequestContext) => Promise<Response>;
type NavigationRoute = { handle: NavigationHandler };
type CatchHandler = (context: {
  request: Pick<Request, "mode">;
}) => Promise<Response>;
type CachePlugin = {
  cacheKeyWillBeUsed?: (context: {
    request: Request;
    mode: string;
  }) => Promise<Request>;
  cacheWillUpdate?: (context: {
    request: Request;
    response: Response;
  }) => Promise<Response | null>;
  cachedResponseWillBeUsed?: (context: {
    request: Request;
    cachedResponse: Response;
  }) => Promise<Response | null | undefined>;
};
type StrategyOptions = {
  cacheName: string;
  networkTimeoutSeconds?: number;
  plugins: CachePlugin[];
};
type Strategy = {
  kind: "network-first" | "cache-first";
  options: StrategyOptions;
};

const workbox = vi.hoisted(() => ({
  precacheAndRoute: vi.fn<(manifest: PrecacheEntry[]) => void>(),
  cleanupOutdatedCaches: vi.fn(),
  matchPrecache: vi.fn<(url: string) => Promise<Response | undefined>>(),
  addPlugins: vi.fn(),
  registerRoute:
    vi.fn<
      (
        match: RuntimeMatcher | NavigationRoute,
        strategy?: Strategy,
        method?: string,
      ) => void
    >(),
  navigationRoute: vi.fn(function (
    handle: NavigationHandler,
    _options: { denylist: RegExp[] },
  ): NavigationRoute {
    return { handle };
  }),
  setCatchHandler: vi.fn<(handler: CatchHandler) => void>(),
  networkHandle: vi.fn<NavigationHandler>(),
}));

vi.mock("workbox-precaching", () => ({
  precacheAndRoute: workbox.precacheAndRoute,
  cleanupOutdatedCaches: workbox.cleanupOutdatedCaches,
  matchPrecache: workbox.matchPrecache,
  addPlugins: workbox.addPlugins,
}));
vi.mock("workbox-routing", () => ({
  registerRoute: workbox.registerRoute,
  NavigationRoute: workbox.navigationRoute,
  setCatchHandler: workbox.setCatchHandler,
}));
vi.mock("workbox-strategies", () => ({
  NetworkFirst: class {
    readonly kind = "network-first";
    readonly handle = workbox.networkHandle;

    constructor(readonly options: StrategyOptions) {}
  },
  CacheFirst: class {
    readonly kind = "cache-first";

    constructor(readonly options: StrategyOptions) {}
  },
}));
vi.mock("workbox-expiration", () => ({ ExpirationPlugin: class {} }));
vi.mock("workbox-cacheable-response", () => ({
  CacheableResponsePlugin: class {},
}));

const STORED_PARTITION = "0123456789abcdef0123456789abcdef";

function startRoutes({
  manifest = [],
  storedPartition,
}: { manifest?: PrecacheEntry[]; storedPartition?: string } = {}) {
  vi.stubGlobal("self", { __WB_MANIFEST: manifest, addEventListener: vi.fn() });
  vi.stubGlobal("caches", {
    has: async () => storedPartition !== undefined,
    open: async () => ({ match: async () => new Response(storedPartition) }),
  });
  setupCacheRoutes();
}

function runtimeRoute(cacheName: string) {
  const route = workbox.registerRoute.mock.calls.find(
    ([, strategy]) => strategy?.options.cacheName === cacheName,
  );
  if (!route || typeof route[0] !== "function" || !route[1]) {
    throw new Error("Missing runtime cache route");
  }
  const [matches, strategy, method] = route;
  return { matches, strategy, method };
}

function navigationHandler() {
  const handle = workbox.navigationRoute.mock.lastCall?.[0];
  if (!handle) throw new Error("Missing navigation route");
  return handle;
}

function catchHandler() {
  const handle = workbox.setCatchHandler.mock.lastCall?.[0];
  if (!handle) throw new Error("Missing navigation fallback");
  return handle;
}

function context(path: string, init?: RequestInit): RequestContext {
  const url = new URL(path, "https://example.test");
  return { request: new Request(url, init), url };
}

beforeEach(() => {
  __resetActiveUserKeyForTests();
  vi.resetAllMocks();
  workbox.matchPrecache.mockResolvedValue(undefined);
});

afterEach(() => {
  __resetActiveUserKeyForTests();
  vi.unstubAllGlobals();
});

describe("precache та навігація", () => {
  it("додає офлайн-варіант URL воркера SQLite й зберігає початкові записи", () => {
    const worker = {
      url: "/assets/sqliteWorker-A_1.js",
      revision: "sqlite-rev",
    };
    const unversionedEntry = "assets/sqliteWorker-legacy.js";
    const html = { url: "/index.html", revision: "html-rev" };

    startRoutes({
      manifest: [html, worker, unversionedEntry, "/assets/app.js"],
    });

    expect(workbox.precacheAndRoute).toHaveBeenCalledExactlyOnceWith([
      html,
      worker,
      { ...worker, url: worker.url + "?opfs-disable=1" },
      unversionedEntry,
      unversionedEntry + "?opfs-disable=1",
      "/assets/app.js",
    ]);
    expect(workbox.cleanupOutdatedCaches).toHaveBeenCalledTimes(1);
  });

  it("використовує HTML із прекешу без мережевої навігації", async () => {
    const shell = new Response("current shell");
    workbox.matchPrecache.mockResolvedValueOnce(shell);
    startRoutes();

    await expect(navigationHandler()(context("/finyk"))).resolves.toBe(shell);
    expect(workbox.matchPrecache).toHaveBeenCalledExactlyOnceWith(
      "/index.html",
    );
    expect(workbox.networkHandle).not.toHaveBeenCalled();
  });

  it("за відсутності HTML у прекеші передає той самий запит мережевій стратегії", async () => {
    const network = new Response("network shell");
    workbox.networkHandle.mockResolvedValueOnce(network);
    startRoutes();
    const request = context("/finyk");

    await expect(navigationHandler()(request)).resolves.toBe(network);
    expect(workbox.networkHandle).toHaveBeenCalledExactlyOnceWith(request);
  });

  it("для невдалої навігації повертає збережений HTML, якщо він доступний", async () => {
    const shell = new Response("offline shell");
    workbox.matchPrecache.mockResolvedValueOnce(shell);
    startRoutes();

    await expect(
      catchHandler()({ request: { mode: "navigate" } }),
    ).resolves.toBe(shell);
  });

  it("повертає мережеву помилку, коли немає HTML або запит не навігаційний", async () => {
    startRoutes();

    const navigation = await catchHandler()({ request: { mode: "navigate" } });
    expect(navigation.type).toBe("error");
    const checkedEntries = workbox.matchPrecache.mock.calls.length;

    const asset = await catchHandler()({ request: { mode: "cors" } });
    expect(asset.type).toBe("error");
    expect(workbox.matchPrecache).toHaveBeenCalledTimes(checkedEntries);
  });
});

describe("runtime-маршрути", () => {
  it("підключає NetworkFirst лише для дозволених GET API-запитів", () => {
    startRoutes();
    const { matches, strategy, method } = runtimeRoute(CACHE_NAMES.api);

    expect(method).toBe("GET");
    expect(strategy.kind).toBe("network-first");
    expect(strategy.options.networkTimeoutSeconds).toBe(5);
    expect(matches(context("/api/finyk/categories"))).toBe(true);
    expect(matches(context("/api/finyk/categories", { method: "POST" }))).toBe(
      false,
    );
    expect(matches(context("/finyk"))).toBe(false);
  });

  it("підключає окремий CacheFirst для ілюстрацій вправ", () => {
    startRoutes();
    const { matches, strategy } = runtimeRoute(CACHE_NAMES.exerciseImages);

    expect(strategy.kind).toBe("cache-first");
    expect(matches(context("/exercises/example.webp"))).toBe(true);
    expect(matches(context("/assets/example.webp"))).toBe(false);
  });

  it.each([
    { name: "анонімна", storedPartition: undefined, expected: false },
    { name: "активна", storedPartition: STORED_PARTITION, expected: true },
  ])(
    "партиція $name визначає використання API-кешу",
    async ({ storedPartition, expected }) => {
      startRoutes({ storedPartition });
      const { strategy } = runtimeRoute(CACHE_NAMES.api);
      const guard = strategy.options.plugins.find(
        (plugin) => plugin.cacheWillUpdate && plugin.cachedResponseWillBeUsed,
      );
      if (!guard?.cacheWillUpdate || !guard.cachedResponseWillBeUsed) {
        throw new Error("Missing API cache guard");
      }
      const { request } = context("/api/finyk/categories");
      const response = new Response("categories");

      await expect(guard.cacheWillUpdate({ request, response })).resolves.toBe(
        expected ? response : null,
      );
      await expect(
        guard.cachedResponseWillBeUsed({ request, cachedResponse: response }),
      ).resolves.toBe(expected ? response : null);
    },
  );

  it("додає ключ активної партиції до копії кеш-ключа й повторно її не замінює", async () => {
    startRoutes({ storedPartition: STORED_PARTITION });
    const { strategy } = runtimeRoute(CACHE_NAMES.api);
    const plugin = strategy.options.plugins.find(
      (entry) => entry.cacheKeyWillBeUsed,
    );
    if (!plugin?.cacheKeyWillBeUsed)
      throw new Error("Missing cache key plugin");
    const { request } = context("/api/finyk/categories?limit=10", {
      headers: { accept: "application/json" },
    });

    const cacheKey = await plugin.cacheKeyWillBeUsed({ request, mode: "read" });
    const url = new URL(cacheKey.url);
    expect(url.searchParams.get("__u")).toBe(STORED_PARTITION);
    expect(url.searchParams.get("limit")).toBe("10");
    expect(cacheKey.headers.get("accept")).toBe("application/json");
    expect(new URL(request.url).searchParams.has("__u")).toBe(false);
    await expect(
      plugin.cacheKeyWillBeUsed({ request: cacheKey, mode: "read" }),
    ).resolves.toBe(cacheKey);
  });
});
