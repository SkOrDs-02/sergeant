/**
 * Tests for the mobile NetInfo → SyncEngineEventTarget bridge.
 *
 * Asserts the offline → online edge semantics consumed by
 * `createSyncEngineFlushOnReconnect`:
 *   - Subscription happens lazily on first `addEventListener('online', …)`.
 *   - Listeners fire only on the offline → online edge, not on
 *     every NetInfo callback (NetInfo fires on every state change,
 *     including identical-state heartbeats on some platforms).
 *   - `removeEventListener` releases NetInfo when no listeners remain.
 *   - `dispose()` is idempotent.
 *   - Non-`online` event types are ignored without throwing.
 */
import {
  createSyncEngineFlushOnReconnect,
  createSyncEnginePushScheduler,
} from "@sergeant/api-client";

import {
  createNetInfoEventTarget,
  type NetInfoLike,
} from "./netInfoEventTarget";

interface TestNetworkState {
  readonly isConnected?: boolean | null;
  readonly isInternetReachable?: boolean | null;
}

interface FakeNetInfo extends NetInfoLike {
  fire(state: TestNetworkState): void;
  readonly subscriberCount: number;
}

function makeFakeNetInfo(): FakeNetInfo {
  const subscribers = new Set<(state: TestNetworkState) => void>();
  return {
    addEventListener(listener) {
      subscribers.add(listener);
      return () => {
        subscribers.delete(listener);
      };
    },
    fire(state) {
      for (const cb of [...subscribers]) cb(state);
    },
    get subscriberCount() {
      return subscribers.size;
    },
  };
}

describe("createNetInfoEventTarget", () => {
  it("does not subscribe to NetInfo until the first online listener is added", () => {
    const netInfo = makeFakeNetInfo();
    const target = createNetInfoEventTarget(netInfo);

    expect(netInfo.subscriberCount).toBe(0);

    expect(target.isOnline()).toBe(true);
    target.addEventListener("online", () => {});
    expect(netInfo.subscriberCount).toBe(1);
  });

  it("fires the online listener only on the offline → online edge", () => {
    const netInfo = makeFakeNetInfo();
    const target = createNetInfoEventTarget(netInfo, { initialOnline: false });
    const listener = jest.fn();
    target.addEventListener("online", listener);

    netInfo.fire({ isConnected: false });
    expect(listener).not.toHaveBeenCalled();

    netInfo.fire({ isConnected: true });
    expect(listener).toHaveBeenCalledTimes(1);
    const call = listener.mock.calls[0];
    expect(call?.[0]).toMatchObject({ type: "online" });

    // Subsequent online-stays-online heartbeats must not fire again.
    netInfo.fire({ isConnected: true });
    expect(listener).toHaveBeenCalledTimes(1);

    // After going offline and back, the edge fires once more.
    netInfo.fire({ isConnected: false });
    netInfo.fire({ isConnected: true });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("treats nullish or false isConnected as offline", () => {
    const netInfo = makeFakeNetInfo();
    const target = createNetInfoEventTarget(netInfo, { initialOnline: true });
    const listener = jest.fn();
    target.addEventListener("online", listener);

    // Drop to offline (nullish counts as offline).
    netInfo.fire({ isConnected: null });
    netInfo.fire({ isConnected: undefined });
    netInfo.fire({ isConnected: false });
    expect(listener).not.toHaveBeenCalled();

    netInfo.fire({ isConnected: true });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("чекає на доступ до інтернету поверх уже під’єднаного Wi-Fi", () => {
    const netInfo = makeFakeNetInfo();
    const target = createNetInfoEventTarget(netInfo, { initialOnline: false });
    const listener = jest.fn();
    target.addEventListener("online", listener);

    netInfo.fire({ isConnected: true, isInternetReachable: false });
    expect(target.isOnline()).toBe(false);
    expect(listener).not.toHaveBeenCalled();

    netInfo.fire({ isConnected: true, isInternetReachable: true });
    netInfo.fire({ isConnected: true, isInternetReachable: true });
    expect(target.isOnline()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("запускає відправлення на першому сигналі відновлення мережі", async () => {
    const netInfo = makeFakeNetInfo();
    const target = createNetInfoEventTarget(netInfo);
    const drain = jest.fn().mockResolvedValue([
      {
        id: 1,
        table: "routine_habits",
        op: "insert",
        row: { id: "habit-1", user_id: "u1" },
        clientTs: "2026-07-10T08:00:00.000Z",
        idempotencyKey: "queued",
        attempts: 0,
        nextRetryAt: null,
        lastError: null,
        createdAt: "2026-07-10T08:00:00.000Z",
      },
    ]);
    const push = jest.fn().mockResolvedValue({
      accepted: 1,
      last_op_id: 1,
      results: [{ idempotency_key: "queued", status: "applied" }],
    });
    const markSuccess = jest.fn();
    const markRetry = jest.fn();
    const scheduler = createSyncEnginePushScheduler(
      {
        push: {
          drain,
          push,
          markSuccess,
          markRetry,
          markRejected: jest.fn(),
          planRetry: jest.fn(),
          now: () => new Date("2026-07-10T08:00:00.000Z"),
          isOnline: () => target.isOnline(),
        },
        setInterval: jest.fn(),
        clearInterval: jest.fn(),
      },
      { intervalMs: 30_000, limit: 100 },
    );
    const reconnect = createSyncEngineFlushOnReconnect({ target, scheduler });
    try {
      netInfo.fire({ isConnected: false });
      await expect(scheduler.flushNow()).resolves.toMatchObject({ drained: 0 });
      expect(drain).not.toHaveBeenCalled();

      netInfo.fire({ isConnected: true, isInternetReachable: null });
      expect(drain).toHaveBeenCalledTimes(1);
      // Приєднуємося до тіку, який уже запустив сигнал повернення мережі.
      await expect(scheduler.flushNow()).resolves.toMatchObject({ pushed: 1 });
      expect(push).toHaveBeenCalledTimes(1);
      expect(markSuccess).toHaveBeenCalledWith(1);
      expect(markRetry).not.toHaveBeenCalled();
    } finally {
      reconnect.dispose();
    }
  });

  it("releases the NetInfo subscription once the last listener is removed", () => {
    const netInfo = makeFakeNetInfo();
    const target = createNetInfoEventTarget(netInfo);

    const listenerA = () => {};
    const listenerB = () => {};
    target.addEventListener("online", listenerA);
    target.addEventListener("online", listenerB);
    expect(netInfo.subscriberCount).toBe(1);

    target.removeEventListener("online", listenerA);
    expect(netInfo.subscriberCount).toBe(1);

    target.removeEventListener("online", listenerB);
    expect(netInfo.subscriberCount).toBe(0);
  });

  it("ignores listeners for non-online event types", () => {
    const netInfo = makeFakeNetInfo();
    const target = createNetInfoEventTarget(netInfo);
    const listener = jest.fn();

    target.addEventListener("visibilitychange", listener);
    expect(netInfo.subscriberCount).toBe(0);

    netInfo.fire({ isConnected: true });
    expect(listener).not.toHaveBeenCalled();
    target.removeEventListener("visibilitychange", listener);
  });

  it("dispose() clears listeners and underlying NetInfo subscription idempotently", () => {
    const netInfo = makeFakeNetInfo();
    const target = createNetInfoEventTarget(netInfo, { initialOnline: false });
    const listener = jest.fn();
    target.addEventListener("online", listener);
    expect(netInfo.subscriberCount).toBe(1);

    target.dispose();
    expect(netInfo.subscriberCount).toBe(0);

    netInfo.fire({ isConnected: true });
    expect(listener).not.toHaveBeenCalled();

    // Idempotent — calling dispose again does not throw or
    // re-touch NetInfo.
    target.dispose();
    expect(netInfo.subscriberCount).toBe(0);
  });

  it("swallows listener exceptions so siblings still fire", () => {
    const netInfo = makeFakeNetInfo();
    const target = createNetInfoEventTarget(netInfo, { initialOnline: false });
    const bad = jest.fn(() => {
      throw new Error("listener exploded");
    });
    const good = jest.fn();
    target.addEventListener("online", bad);
    target.addEventListener("online", good);

    expect(() => netInfo.fire({ isConnected: true })).not.toThrow();
    expect(bad).toHaveBeenCalledTimes(1);
    expect(good).toHaveBeenCalledTimes(1);
  });

  it("сповіщає про відновлення мережі без глобального конструктора Event", () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "Event");
    Object.defineProperty(globalThis, "Event", {
      configurable: true,
      value: undefined,
    });
    const netInfo = makeFakeNetInfo();
    const target = createNetInfoEventTarget(netInfo, { initialOnline: false });
    const listener = jest.fn();
    try {
      target.addEventListener("online", listener);
      netInfo.fire({ isConnected: true, isInternetReachable: true });
      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({ type: "online" }),
      );
    } finally {
      target.dispose();
      if (descriptor) Object.defineProperty(globalThis, "Event", descriptor);
      else Reflect.deleteProperty(globalThis, "Event");
    }
  });
});
