// Status: Active

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearAppCaches, setActiveUserKey } from "./cache";
import { buildSwSnapshot, setDebugEnabled } from "./debug";
import { fetchDiag } from "./fetchDiag";
import { handleSwMessage } from "./messages";
import { __resetNotifiedKeysForTests, notifiedKeys } from "./notifiedKeys";
import { SW_VERSION } from "./version";

vi.mock("./cache", () => ({
  clearAppCaches: vi.fn(),
  setActiveUserKey: vi.fn(),
}));

vi.mock("./debug", () => ({
  buildSwSnapshot: vi.fn(),
  setDebugEnabled: vi.fn(),
}));

vi.mock("./fetchDiag", () => ({
  fetchDiag: { mark: vi.fn(), snapshot: vi.fn() },
}));

const debugSnapshot = {
  ok: true,
  version: SW_VERSION,
  debugEnabled: false,
  caches: { names: [], counts: {} },
  reminders: { notifiedKeys: 2 },
} as const;
const fetchSnapshot = {
  v: 1,
  now: 500,
  startedAt: 200,
  total: 0,
  pending: 0,
  marks: [],
  fetches: [],
} as const;
const clearResult = { ok: true, deleted: ["api-cache-test"] } as const;

const openPorts: MessagePort[] = [];

function replyTarget() {
  const { port1, port2 } = new MessageChannel();
  openPorts.push(port1, port2);
  const postMessage = vi
    .spyOn(port1, "postMessage")
    .mockImplementation(() => {});
  return { port: port1, postMessage };
}

function dispatch(
  data: unknown,
  {
    source = replyTarget(),
    ports = [],
  }: {
    source?: ReturnType<typeof replyTarget> | null;
    ports?: MessagePort[];
  } = {},
) {
  const waitUntil = vi.fn<(work: Promise<unknown>) => void>();
  const event = Object.assign(new Event("message"), {
    data,
    source: source?.port ?? null,
    ports,
    origin: "",
    lastEventId: "",
    waitUntil,
  });
  handleSwMessage(event);
  return {
    waitUntil,
    postMessage: source?.postMessage,
    drain: () => Promise.all(waitUntil.mock.calls.map(([work]) => work)),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  __resetNotifiedKeysForTests();
  vi.mocked(clearAppCaches).mockResolvedValue({
    ...clearResult,
    deleted: [...clearResult.deleted],
  });
  vi.mocked(setActiveUserKey).mockResolvedValue(undefined);
  vi.mocked(buildSwSnapshot).mockResolvedValue({
    ...debugSnapshot,
    caches: { names: [], counts: {} },
  });
  vi.mocked(fetchDiag.snapshot).mockReturnValue({
    ...fetchSnapshot,
    marks: [],
    fetches: [],
  });
});

afterEach(() => {
  for (const port of openPorts.splice(0)) port.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  __resetNotifiedKeysForTests();
});

describe("CLEAR_SW_CACHES", () => {
  it.each([
    { data: undefined, expectedScope: "user", requestId: null },
    {
      data: { scope: "old", requestId: "legacy" },
      expectedScope: "user",
      requestId: "legacy",
    },
    {
      data: { scope: "all", requestId: "reset" },
      expectedScope: "all",
      requestId: "reset",
    },
  ])(
    "очищає кеші в режимі $expectedScope та повертає ідентифікатор запиту",
    async ({ data, expectedScope, requestId }) => {
      const message = dispatch({ type: "CLEAR_SW_CACHES", data });

      expect(clearAppCaches).toHaveBeenCalledExactlyOnceWith(expectedScope);
      expect(message.waitUntil).toHaveBeenCalledTimes(1);
      expect(vi.mocked(fetchDiag.mark).mock.calls).toEqual([["clear_caches"]]);
      expect(message.postMessage).not.toHaveBeenCalled();
      await message.drain();

      expect(vi.mocked(fetchDiag.mark).mock.calls).toEqual([
        ["clear_caches"],
        ["clear_caches_done"],
      ]);
      expect(message.postMessage).toHaveBeenCalledExactlyOnceWith({
        type: "CLEAR_SW_CACHES_RESULT",
        requestId,
        result: clearResult,
      });
    },
  );

  it("повертає помилку кешу з ідентифікатором запиту", async () => {
    vi.mocked(clearAppCaches).mockRejectedValueOnce(
      new Error("storage unavailable"),
    );
    const message = dispatch({
      type: "CLEAR_SW_CACHES",
      data: { scope: "all", requestId: "failed-clear" },
    });
    await message.drain();

    expect(fetchDiag.mark).toHaveBeenLastCalledWith("clear_caches_done");
    expect(message.postMessage).toHaveBeenCalledExactlyOnceWith({
      type: "CLEAR_SW_CACHES_RESULT",
      requestId: "failed-clear",
      result: { ok: false, error: "Error: storage unavailable" },
    });
  });
});

describe("SW_SET_USER", () => {
  it("продовжує життя події до завершення оновлення ключа", async () => {
    let finish = () => {};
    vi.mocked(setActiveUserKey).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const message = dispatch({
      type: "SW_SET_USER",
      data: { userKey: "user-test-key" },
    });

    expect(setActiveUserKey).toHaveBeenCalledExactlyOnceWith("user-test-key");
    expect(message.waitUntil).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetchDiag.mark).mock.calls).toEqual([["set_user"]]);
    finish();
    await message.drain();

    expect(vi.mocked(fetchDiag.mark).mock.calls).toEqual([
      ["set_user"],
      ["set_user_done"],
    ]);
    expect(message.postMessage).not.toHaveBeenCalled();
  });

  it.each([undefined, { userKey: null }])(
    "скидає активний ключ за відсутності значення (%s)",
    async (data) => {
      const message = dispatch({ type: "SW_SET_USER", data });
      await message.drain();

      expect(setActiveUserKey).toHaveBeenCalledExactlyOnceWith(null);
      expect(message.waitUntil).toHaveBeenCalledTimes(1);
    },
  );
});

describe("SW_DEBUG", () => {
  it("повертає діагностику клієнту після завершення асинхронного збирання", async () => {
    const message = dispatch({
      type: "SW_DEBUG",
      data: { requestId: "debug-1" },
    });

    expect(message.waitUntil).toHaveBeenCalledTimes(1);
    expect(message.postMessage).not.toHaveBeenCalled();
    await message.drain();

    expect(message.postMessage).toHaveBeenCalledExactlyOnceWith({
      type: "SW_DEBUG_RESULT",
      requestId: "debug-1",
      snapshot: debugSnapshot,
    });
  });

  it("повертає помилку та версію, навіть якщо ідентифікатор запиту не передали", async () => {
    vi.mocked(buildSwSnapshot).mockRejectedValueOnce(
      new Error("debug unavailable"),
    );
    const message = dispatch({ type: "SW_DEBUG" });
    await message.drain();

    expect(message.postMessage).toHaveBeenCalledExactlyOnceWith({
      type: "SW_DEBUG_RESULT",
      requestId: null,
      snapshot: {
        ok: false,
        version: SW_VERSION,
        error: "Error: debug unavailable",
      },
    });
  });

  it("ігнорує помилку доставки відповіді закритому клієнту", async () => {
    const source = replyTarget();
    source.postMessage.mockImplementation(() => {
      throw new Error("client gone");
    });

    const message = dispatch({ type: "SW_DEBUG" }, { source });
    await expect(message.drain()).resolves.toEqual([undefined]);
    expect(source.postMessage).toHaveBeenCalledTimes(1);
  });
});

describe("SW_FETCH_DIAG", () => {
  it("надсилає знімок у переданий порт", () => {
    const target = replyTarget();
    const message = dispatch(
      { type: "SW_FETCH_DIAG" },
      { ports: [target.port] },
    );

    expect(target.postMessage).toHaveBeenCalledExactlyOnceWith({
      type: "SW_FETCH_DIAG_RESULT",
      snapshot: fetchSnapshot,
    });
    expect(message.postMessage).not.toHaveBeenCalled();
    expect(message.waitUntil).not.toHaveBeenCalled();
  });

  it("надсилає знімок клієнту, коли порту немає", () => {
    const message = dispatch({ type: "SW_FETCH_DIAG" });

    expect(message.postMessage).toHaveBeenCalledExactlyOnceWith({
      type: "SW_FETCH_DIAG_RESULT",
      snapshot: fetchSnapshot,
    });
  });

  it("ігнорує помилку діагностики та не надсилає неповний знімок", () => {
    vi.mocked(fetchDiag.snapshot).mockImplementationOnce(() => {
      throw new Error("snapshot unavailable");
    });

    const message = dispatch({ type: "SW_FETCH_DIAG" });
    expect(message.postMessage).not.toHaveBeenCalled();
  });
});

describe("інші повідомлення", () => {
  it("активує воркер у відповідь на SKIP_WAITING", () => {
    const skipWaiting = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("self", { skipWaiting });

    const message = dispatch({ type: "SKIP_WAITING" });
    expect(skipWaiting).toHaveBeenCalledTimes(1);
    expect(message.postMessage).not.toHaveBeenCalled();
  });

  it.each([
    { data: { enabled: true }, expected: true },
    { data: { enabled: false }, expected: false },
    { data: undefined, expected: false },
  ])("перемикає діагностику в стан $expected", ({ data, expected }) => {
    const message = dispatch({ type: "SW_SET_DEBUG", data });
    expect(setDebugEnabled).toHaveBeenCalledExactlyOnceWith(expected);
    expect(message.postMessage).not.toHaveBeenCalled();
  });

  it("записує ключ надісланого нагадування й пропускає повідомлення без ключа", () => {
    const key = "routine_notify_h1_08:00_2026-06-14";
    dispatch({
      type: "ROUTINE_NOTIFICATION_SENT",
      data: { storageKey: key },
    });
    dispatch({ type: "ROUTINE_NOTIFICATION_SENT" });

    expect([...notifiedKeys]).toEqual([key]);
  });

  it.each([undefined, null, {}, { type: "UNKNOWN" }])(
    "ігнорує непідтримуване повідомлення %s",
    (data) => {
      const message = dispatch(data);
      expect(message.waitUntil).not.toHaveBeenCalled();
      expect(message.postMessage).not.toHaveBeenCalled();
      expect(clearAppCaches).not.toHaveBeenCalled();
      expect(setActiveUserKey).not.toHaveBeenCalled();
      expect(buildSwSnapshot).not.toHaveBeenCalled();
    },
  );
});
