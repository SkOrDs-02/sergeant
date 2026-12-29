// Status: Active

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./cache", () => ({ setupCacheRoutes: vi.fn() }));

const stale = "routine_notify_h1_08:00_2026-06-14";
const recent = "routine_notify_h2_10:00_2026-06-15";

type WorkerEvent = "message" | "notificationclose";

async function startWorker() {
  vi.resetModules();
  const worker = new EventTarget();
  vi.stubGlobal("self", worker);
  const { notifiedKeys } = await import("./notifiedKeys");
  await import("../sw");
  return { worker, notifiedKeys };
}

function dispatch(worker: EventTarget, type: WorkerEvent, key: string) {
  const pending: Promise<unknown>[] = [];
  const payload =
    type === "message"
      ? {
          data: {
            type: "ROUTINE_NOTIFICATION_SENT",
            data: { storageKey: key },
          },
        }
      : { notification: { tag: key } };
  const event = Object.assign(new Event(type), payload, {
    waitUntil(work: Promise<unknown>) {
      pending.push(work);
    },
  });
  worker.dispatchEvent(event);
  return pending;
}

function stubStorage() {
  const stored = new Set([stale]);
  const commit: (() => Promise<void>)[] = [];
  vi.stubGlobal("indexedDB", {
    open() {
      const commands: (() => void)[] = [];
      const store = {
        put(_value: number, key: string) {
          commands.push(() => {
            stored.add(key);
          });
        },
        delete(key: string) {
          commands.push(() => {
            stored.delete(key);
          });
        },
      };
      const transaction = { objectStore: () => store, oncomplete: () => {} };
      const request = {
        result: { transaction: () => transaction, close: () => {} },
        onsuccess: () => {},
      };
      commit.push(async () => {
        request.onsuccess();
        // Реєстрація операцій відбувається після завершення відкриття бази.
        await Promise.resolve();
        for (const command of commands) command();
        transaction.oncomplete();
      });
      return request;
    },
  });
  return { stored, commit };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("час життя події нагадування", () => {
  it.each([
    { type: "message", first: "put" },
    { type: "notificationclose", first: "prune" },
  ] as const)(
    "$type чекає й запису нового ключа, й видалення старого",
    async ({ type, first }) => {
      const { worker, notifiedKeys } = await startWorker();
      const { stored, commit } = stubStorage();
      notifiedKeys.add(stale);

      const pending = dispatch(worker, type, recent);

      expect([...notifiedKeys]).toEqual([recent]);
      expect([...stored]).toEqual([stale]);
      expect(pending).toHaveLength(1);

      const [commitPut, commitPrune] = commit;
      if (!commitPut || !commitPrune)
        throw new Error("Missing IndexedDB writes");
      const done = Promise.all(pending).then(() => "done");
      if (first === "put") {
        await commitPut();
        expect([...stored]).toEqual([stale, recent]);
      } else {
        await commitPrune();
        expect([...stored]).toEqual([]);
      }

      // Даємо всім уже готовим промісам завершитися перед перевіркою події.
      const nextTurn = new Promise((resolve) => {
        setTimeout(() => resolve("pending"), 0);
      });
      await expect(Promise.race([done, nextTurn])).resolves.toBe("pending");

      if (first === "put") await commitPrune();
      else await commitPut();
      await expect(done).resolves.toBe("done");
      expect([...stored]).toEqual([recent]);
    },
  );

  it("завершує подію при недоступній IndexedDB і зберігає ключ у памʼяті", async () => {
    const { worker, notifiedKeys } = await startWorker();
    vi.stubGlobal("indexedDB", {
      open() {
        throw new Error("IndexedDB unavailable");
      },
    });
    notifiedKeys.add(stale);

    const pending = dispatch(worker, "message", recent);

    expect(pending).toHaveLength(1);
    await expect(Promise.all(pending)).resolves.toBeDefined();
    expect([...notifiedKeys]).toEqual([recent]);
  });

  it.each(["message", "notificationclose"] as const)(
    "%s з порожнім ключем не запускає операцій сховища",
    async (type) => {
      const { worker, notifiedKeys } = await startWorker();
      const { commit } = stubStorage();

      expect(dispatch(worker, type, "")).toEqual([]);
      expect(commit).toEqual([]);
      expect(notifiedKeys.size).toBe(0);
    },
  );
});
