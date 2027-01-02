// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetDbOwnershipForTests,
  claimDbOwnership,
  onBeforeYield,
  onYieldRequested,
  readDbOwnership,
  subscribeDbOwnership,
  takeOverDbOwnership,
} from "../dbOwnership";

/**
 * Власність локальної бази. Перевіряється рівно те, від чого залежить
 * збереження даних: лідер рівно один, послідовник не отримує персистентного
 * сховища, а поступка спершу ЗАКРИВАЄ базу і лише потім віддає лок.
 */
type LockCallback = (lock: object | null) => void | Promise<void>;

function installLocks(): { held: Set<string>; requests: string[] } {
  const held = new Set<string>();
  const requests: string[] = [];
  const request = (
    name: string,
    optionsOrCb: { ifAvailable?: boolean } | LockCallback,
    maybeCb?: LockCallback,
  ): Promise<unknown> => {
    const options = typeof optionsOrCb === "function" ? {} : optionsOrCb;
    const cb = typeof optionsOrCb === "function" ? optionsOrCb : maybeCb!;
    requests.push(name);
    if (held.has(name)) {
      // Зайнятий лок: `ifAvailable` дає відмову одразу, блокувальний запит
      // лишається в черзі - рівно як у справжніх Web Locks.
      return options.ifAvailable
        ? Promise.resolve(cb(null))
        : new Promise<void>(() => {});
    }
    held.add(name);
    return Promise.resolve(cb({})).finally(() => held.delete(name));
  };
  Object.defineProperty(globalThis.navigator, "locks", {
    value: { request },
    configurable: true,
  });
  return { held, requests };
}

describe("власність локальної бази", () => {
  beforeEach(() => {
    __resetDbOwnershipForTests();
  });

  afterEach(() => {
    __resetDbOwnershipForTests();
    Object.defineProperty(globalThis.navigator, "locks", {
      value: undefined,
      configurable: true,
    });
    vi.restoreAllMocks();
  });

  it("перша вкладка стає лідером", async () => {
    installLocks();
    await expect(claimDbOwnership()).resolves.toBe("leader");
    expect(readDbOwnership()).toBe("leader");
  });

  it("друга вкладка стає послідовником, а не чекає", async () => {
    const locks = installLocks();
    locks.held.add("sergeant-sqlite-db");

    await expect(claimDbOwnership()).resolves.toBe("follower");
  });

  // Без `navigator.locks` (старий рушій) застосунок мусить поводитись рівно
  // як до цієї зміни - інакше ремонт обернувся б відмовою відкривати базу.
  it("без Web Locks лишається лідером", async () => {
    Object.defineProperty(globalThis.navigator, "locks", {
      value: undefined,
      configurable: true,
    });

    await expect(claimDbOwnership()).resolves.toBe("leader");
  });

  it("лідерство питається один раз на вкладку", async () => {
    const locks = installLocks();

    await claimDbOwnership();
    await claimDbOwnership();

    expect(locks.requests).toHaveLength(1);
  });

  it("сповіщає підписника навіть якщо браузер відхиляє перший запит лока", async () => {
    Object.defineProperty(globalThis.navigator, "locks", {
      value: {
        request: vi.fn().mockRejectedValue(new Error("Locks unavailable")),
      },
      configurable: true,
    });
    const listener = vi.fn();
    const unsubscribe = subscribeDbOwnership(listener);

    await expect(claimDbOwnership()).resolves.toBe("leader");
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
    // Навіть без фізичного лока ця вкладка віддає логічне лідерство.
    const channel = new BroadcastChannel("sergeant-db-ownership");
    try {
      channel.postMessage({ type: "claim" });
      await vi.waitFor(() => expect(readDbOwnership()).toBe("follower"));
      expect(listener).toHaveBeenCalledOnce();
    } finally {
      channel.close();
    }
  });

  it("після відхилення запиту в черзі дозволяє знову попросити базу", async () => {
    const request = vi
      .fn()
      .mockImplementationOnce((_name, _options, callback: LockCallback) =>
        Promise.resolve(callback(null)),
      )
      .mockRejectedValueOnce(new Error("Waiting interrupted"))
      .mockImplementation(() => new Promise<void>(() => {}));
    Object.defineProperty(globalThis.navigator, "locks", {
      value: { request },
      configurable: true,
    });
    await expect(claimDbOwnership()).resolves.toBe("follower");

    takeOverDbOwnership();

    expect(request).toHaveBeenCalledTimes(3);
  });

  it("поступка закриває базу перед тим, як віддати лок", async () => {
    installLocks();
    const closed = vi.fn(() => Promise.resolve());
    onYieldRequested(closed);
    await claimDbOwnership();

    const channel = new BroadcastChannel("sergeant-db-ownership");
    channel.postMessage({ type: "claim" });
    await vi.waitFor(() => expect(readDbOwnership()).toBe("follower"));
    channel.close();

    expect(closed).toHaveBeenCalledOnce();
  });

  it("під час закриття бази та після передачі повторний запит уже не повертає лідерство", async () => {
    const locks = installLocks();
    const duringClose = vi.fn();
    onYieldRequested(async () => {
      duringClose(await claimDbOwnership());
    });
    await expect(claimDbOwnership()).resolves.toBe("leader");
    const channel = new BroadcastChannel("sergeant-db-ownership");
    try {
      channel.postMessage({ type: "claim" });
      await vi.waitFor(() => expect(readDbOwnership()).toBe("follower"));
      expect(duringClose).toHaveBeenCalledWith("follower");
      await expect(claimDbOwnership()).resolves.toBe("follower");
      expect(locks.requests).toHaveLength(1);
    } finally {
      channel.close();
    }
  });

  it("два прохання про передачу чекають одного завершення SQLite", async () => {
    const { held } = installLocks();
    let finishClose = () => {};
    const closing = new Promise<void>((resolve) => {
      finishClose = resolve;
    });
    const close = vi
      .fn()
      .mockImplementationOnce(() => closing)
      .mockResolvedValue(undefined);
    const saveDrafts = vi.fn();
    onYieldRequested(close);
    const unsubscribe = onBeforeYield(saveDrafts);
    const channel = new BroadcastChannel("sergeant-db-ownership");

    try {
      await expect(claimDbOwnership()).resolves.toBe("leader");
      channel.postMessage({ type: "claim" });
      await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
      // Службове повідомлення йде за другим claim від того самого
      // відправника. Слухач створений після слухача застосунку.
      await new Promise<void>((resolve) => {
        const barrier = new BroadcastChannel("sergeant-db-ownership");
        barrier.onmessage = ({ data }) => {
          if (data.type !== "barrier") return;
          barrier.close();
          resolve();
        };
        channel.postMessage({ type: "claim" });
        channel.postMessage({ type: "barrier" });
      });
      expect(close).toHaveBeenCalledOnce();
      expect(saveDrafts).toHaveBeenCalledOnce();
      expect(readDbOwnership()).toBe("leader");
      expect(held.has("sergeant-sqlite-db")).toBe(true);
    } finally {
      finishClose();
      unsubscribe();
      channel.close();
    }
    await vi.waitFor(() => expect(readDbOwnership()).toBe("follower"));
    expect(held.has("sergeant-sqlite-db")).toBe(false);
  });

  it("збій чернетки чи закриття не лишає іншу вкладку заблокованою", async () => {
    const { held } = installLocks();
    onBeforeYield(() => {
      throw new Error("Draft unavailable");
    });
    const saveNextDraft = vi.fn();
    onBeforeYield(saveNextDraft);
    const close = vi.fn().mockRejectedValue(new Error("SQLite close failed"));
    onYieldRequested(close);

    await claimDbOwnership();
    const channel = new BroadcastChannel("sergeant-db-ownership");
    try {
      channel.postMessage({ type: "claim" });
      await vi.waitFor(() => expect(readDbOwnership()).toBe("follower"));
      expect(saveNextDraft).toHaveBeenCalledBefore(close);
      expect(held.has("sergeant-sqlite-db")).toBe(false);
    } finally {
      channel.close();
    }
  });
  // D4 аудиту живучості 2026-09-28: вкладка, що віддала базу, лишалась
  // заблокованою й після закриття сусідки. Тепер вона стає в чергу за локом,
  // коли людина до неї повертається, але не раніше.
  it("після поступки стає в чергу лише коли вкладку знову відкрили", async () => {
    const locks = installLocks();
    await claimDbOwnership();

    const channel = new BroadcastChannel("sergeant-db-ownership");
    channel.postMessage({ type: "claim" });
    await vi.waitFor(() => expect(readDbOwnership()).toBe("follower"));
    channel.close();
    const afterYield = locks.requests.length;

    window.dispatchEvent(new Event("blur"));
    expect(locks.requests).toHaveLength(afterYield);

    const visibility = vi.spyOn(document, "visibilityState", "get");
    visibility.mockReturnValue("hidden");
    window.dispatchEvent(new Event("focus"));
    expect(locks.requests).toHaveLength(afterYield);

    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(locks.requests).toHaveLength(afterYield + 1);

    // Повторний фокус не ставить у чергу вдруге.
    window.dispatchEvent(new Event("focus"));
    expect(locks.requests).toHaveLength(afterYield + 1);
  });
});
