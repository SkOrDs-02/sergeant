// Status: Active

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { __resetNotifiedKeysForTests, notifiedKeys } from "./notifiedKeys";

const cacheBoundary = vi.hoisted(() => ({
  setupCacheRoutes: vi.fn(),
  listStaleCaches: vi.fn<() => Promise<string[]>>(),
  cacheEntryCount: vi.fn(),
  clearAppCaches: vi.fn(),
  setActiveUserKey: vi.fn(),
}));
vi.mock("./cache", () => cacheBoundary);

interface WindowClientFixture {
  url: string;
  focus: ReturnType<typeof vi.fn>;
  postMessage: ReturnType<typeof vi.fn>;
  navigate?: ReturnType<typeof vi.fn>;
}

const scope = "https://sergeant.test/";
const clients = {
  matchAll: vi.fn<() => Promise<WindowClientFixture[]>>(),
  openWindow: vi.fn(async (_url: string) => null),
  claim: vi.fn(async () => {}),
};
const registration = {
  scope,
  showNotification: vi.fn(async (_title: string, _options: object) => {}),
};
const skipWaiting = vi.fn(async () => {});
const cacheStorage = { delete: vi.fn(async (_name: string) => true) };
const worker = Object.assign(new EventTarget(), {
  clients,
  registration,
  skipWaiting,
});

function dispatchWorkerEvent(type: string, fields: object = {}) {
  const pending: Promise<unknown>[] = [];
  const event = Object.assign(new Event(type), fields, {
    waitUntil(promise: Promise<unknown>) {
      pending.push(promise);
    },
  });
  worker.dispatchEvent(event);
  return Promise.all(pending);
}

function client(path: string): WindowClientFixture {
  return {
    url: new URL(path, scope).href,
    focus: vi.fn(async () => {}),
    postMessage: vi.fn(),
  };
}

function notification(
  data: { module?: string; url?: string } | null,
  tag = "",
) {
  return { data, tag, close: vi.fn() };
}

const streakDay = "2026-12-29";
const streakTag = "routine_notify_streak_risk_" + streakDay;
const streakShown = {
  type: "ROUTINE_STREAK_RISK_SHOWN",
  data: { dayKey: streakDay },
};

beforeAll(async () => {
  vi.stubGlobal("self", worker);
  vi.stubGlobal("caches", cacheStorage);
  await import("../sw");
});

beforeEach(() => {
  registration.scope = scope;
  clients.matchAll.mockReset().mockResolvedValue([]);
  clients.claim.mockClear();
  clients.openWindow.mockClear();
  skipWaiting.mockClear();
  registration.showNotification.mockClear();
  cacheBoundary.listStaleCaches.mockReset().mockResolvedValue([]);
  cacheStorage.delete.mockReset().mockResolvedValue(true);
  __resetNotifiedKeysForTests();
});

afterAll(() => {
  __resetNotifiedKeysForTests();
  vi.unstubAllGlobals();
});

describe("service worker lifecycle", () => {
  it("registers cache routes and waits for the update request before skipping", async () => {
    expect(cacheBoundary.setupCacheRoutes).toHaveBeenCalledTimes(1);
    await dispatchWorkerEvent("install");
    expect(skipWaiting).not.toHaveBeenCalled();

    await dispatchWorkerEvent("message", { data: { type: "SKIP_WAITING" } });
    expect(skipWaiting).toHaveBeenCalledTimes(1);
  });

  it("waits for stale-cache cleanup before claiming clients even if one deletion fails", async () => {
    let finishDeletion: (deleted: boolean) => void = () => {
      throw new Error("No deletion is pending");
    };
    const pendingDeletion = new Promise<boolean>((resolve) => {
      finishDeletion = resolve;
    });
    cacheBoundary.listStaleCaches.mockResolvedValue([
      "navigations-vold",
      "api-cache-vold",
    ]);
    cacheStorage.delete
      .mockReturnValueOnce(pendingDeletion)
      .mockRejectedValueOnce(new Error("cache unavailable"));
    const activated = dispatchWorkerEvent("activate");

    await vi.waitFor(() =>
      expect(cacheStorage.delete).toHaveBeenCalledTimes(2),
    );
    expect(cacheStorage.delete).toHaveBeenCalledWith("navigations-vold");
    expect(cacheStorage.delete).toHaveBeenCalledWith("api-cache-vold");
    expect(clients.claim).not.toHaveBeenCalled();

    finishDeletion(true);
    await activated;
    expect(clients.claim).toHaveBeenCalledTimes(1);
  });

  it("remembers a notification tag when it closes, with no key for an empty tag", async () => {
    await dispatchWorkerEvent("notificationclose", {
      notification: notification(null, streakTag),
    });
    await dispatchWorkerEvent("notificationclose", {
      notification: notification(null),
    });
    expect([...notifiedKeys]).toEqual([streakTag]);
  });
});

describe("service worker notification clicks", () => {
  it("focuses the existing window and navigates to the exact screen with the streak day", async () => {
    const existing = client("/");
    existing.navigate = vi.fn(async () => null);
    clients.matchAll.mockResolvedValue([existing]);
    const shown = notification(
      { module: "routine", url: "/routine?day=today" },
      streakTag,
    );

    await dispatchWorkerEvent("notificationclick", { notification: shown });
    expect(shown.close).toHaveBeenCalledTimes(1);
    expect(existing.focus).toHaveBeenCalledTimes(1);
    expect(existing.navigate).toHaveBeenCalledWith(
      "/routine?day=today&streakRiskShown=2026-12-29",
    );
    expect(existing.postMessage).not.toHaveBeenCalled();
    expect(clients.openWindow).not.toHaveBeenCalled();
  });

  it("falls back to opening the module in the existing window when navigation fails", async () => {
    const existing = client("/");
    existing.navigate = vi.fn().mockRejectedValue(new Error("tab not ready"));
    clients.matchAll.mockResolvedValue([existing]);

    await dispatchWorkerEvent("notificationclick", {
      notification: notification({ module: "finyk", url: "/finyk/budgets" }),
    });
    await vi.waitFor(() =>
      expect(existing.postMessage).toHaveBeenCalledWith({
        type: "OPEN_MODULE",
        module: "finyk",
      }),
    );
    expect(clients.openWindow).not.toHaveBeenCalled();
  });

  it("focuses the window after a failed deep-link navigation without a module fallback", async () => {
    const existing = client("/");
    existing.navigate = vi.fn().mockRejectedValue(new Error("tab not ready"));
    clients.matchAll.mockResolvedValue([existing]);

    await dispatchWorkerEvent("notificationclick", {
      notification: notification({ url: "/routine" }),
    });
    expect(existing.focus).toHaveBeenCalledTimes(1);
    expect(existing.navigate).toHaveBeenCalledExactlyOnceWith("/routine");
    expect(existing.postMessage).not.toHaveBeenCalled();
    expect(clients.openWindow).not.toHaveBeenCalled();
  });

  it("chooses a window within the registration scope and sends an ordinary module action", async () => {
    registration.scope = scope + "app/";
    const outside = client("/welcome");
    const inside = client("/app/");
    clients.matchAll.mockResolvedValue([outside, inside]);

    await dispatchWorkerEvent("notificationclick", {
      notification: notification({ module: "routine" }),
    });
    expect(outside.focus).not.toHaveBeenCalled();
    expect(inside.focus).toHaveBeenCalledTimes(1);
    expect(inside.postMessage).toHaveBeenCalledExactlyOnceWith({
      type: "OPEN_MODULE",
      module: "routine",
    });
  });

  it("only focuses an existing window for a general notification", async () => {
    const existing = client("/");
    clients.matchAll.mockResolvedValue([existing]);

    await dispatchWorkerEvent("notificationclick", {
      notification: notification(null),
    });
    expect(existing.focus).toHaveBeenCalledTimes(1);
    expect(existing.postMessage).not.toHaveBeenCalled();
    expect(clients.openWindow).not.toHaveBeenCalled();
  });

  it("tells an existing window the module and the streak day when there is no deep link", async () => {
    const existing = client("/");
    clients.matchAll.mockResolvedValue([existing]);

    await dispatchWorkerEvent("notificationclick", {
      notification: notification({ module: "routine" }, streakTag),
    });
    expect(existing.focus).toHaveBeenCalledTimes(1);
    expect(existing.postMessage).toHaveBeenNthCalledWith(1, {
      type: "OPEN_MODULE",
      module: "routine",
    });
    expect(existing.postMessage).toHaveBeenNthCalledWith(2, streakShown);
  });

  it.each([
    [{ module: "fizruk", url: "/fizruk/workouts" }, "/fizruk/workouts"],
    [{ module: "nutrition" }, "/?module=nutrition"],
    [null, "/"],
  ])(
    "opens a new window at the appropriate route when no window is available",
    async (data, path) => {
      await dispatchWorkerEvent("notificationclick", {
        notification: notification(data),
      });
      expect(clients.openWindow).toHaveBeenCalledExactlyOnceWith(path);
    },
  );
});

describe("service worker push delivery", () => {
  it("shows the notification with the nested route and shares the streak day with open clients", async () => {
    const first = client("/");
    const second = client("/routine");
    clients.matchAll.mockResolvedValue([first, second]);
    await dispatchWorkerEvent("push", {
      data: {
        json: () => ({
          title: "Звичка на сьогодні",
          body: "Час відмітити прогулянку",
          tag: streakTag,
          data: { module: "routine", url: "/routine" },
        }),
      },
    });

    expect(registration.showNotification).toHaveBeenCalledWith(
      "Звичка на сьогодні",
      expect.objectContaining({
        body: "Час відмітити прогулянку",
        tag: streakTag,
        data: { module: "routine", url: "/routine" },
      }),
    );
    expect(first.postMessage).toHaveBeenCalledExactlyOnceWith(streakShown);
    expect(second.postMessage).toHaveBeenCalledExactlyOnceWith(streakShown);
  });

  it("uses the text title when an older push contains plain text", async () => {
    await dispatchWorkerEvent("push", {
      data: {
        json: () => {
          throw new SyntaxError("not JSON");
        },
        text: () => "Нагадування",
      },
    });
    expect(registration.showNotification).toHaveBeenCalledExactlyOnceWith(
      "Нагадування",
      expect.objectContaining({
        tag: expect.stringMatching(/^push_\d+$/),
        data: { module: null, url: null },
      }),
    );
    expect(clients.matchAll).not.toHaveBeenCalled();
  });

  it("does not lose a delivered notification when open windows cannot be enumerated", async () => {
    clients.matchAll.mockRejectedValue(new Error("clients unavailable"));
    await expect(
      dispatchWorkerEvent("push", {
        data: { json: () => ({ title: "Звичка", tag: streakTag }) },
      }),
    ).resolves.toEqual([undefined]);

    expect(registration.showNotification).toHaveBeenCalledTimes(1);
  });

  it("does not show a notification for an empty push", async () => {
    await dispatchWorkerEvent("push", { data: null });
    expect(registration.showNotification).not.toHaveBeenCalled();
  });
});
