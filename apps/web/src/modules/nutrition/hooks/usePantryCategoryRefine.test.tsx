// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ user: { id: "u1" } as unknown }));
const online = vi.hoisted(() => ({ value: true }));
const resolveMock = vi.hoisted(() => vi.fn());

vi.mock("../../../core/auth/AuthContext", () => ({
  useAuthOptional: () => (auth.user ? { user: auth.user } : null),
}));
vi.mock("@shared/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => online.value,
}));
vi.mock("@shared/api", () => ({
  nutritionApi: { resolveCategoryCache: resolveMock },
}));

import { FOOD_CATALOG_VERSION } from "@sergeant/nutrition-domain";
import {
  safeRemoveLS,
  safeWriteLS,
  webKVStore,
} from "@shared/lib/storage/storage";
import {
  PANTRY_CATEGORY_ASKED_KEY,
  PANTRY_CATEGORY_DECISIONS_KEY,
} from "../lib/pantryCategoryDecisions";
import {
  markStorageBooting,
  markStorageReady,
} from "../../../core/db/storageReady";
import { usePantryCategoryRefine } from "./usePantryCategoryRefine";

// Керований планувальник простою: тест сам вирішує, коли «браузер вільний»,
// замість фіксованої паузи, що не чекає на фонову роботу.
const idleQueue: Array<() => void> = [];

function runIdle() {
  const queued = idleQueue.splice(0);
  act(() => {
    for (const fn of queued) fn();
  });
}

beforeEach(() => {
  idleQueue.length = 0;
  vi.stubGlobal("requestIdleCallback", (fn: () => void) => idleQueue.push(fn));
  vi.stubGlobal("cancelIdleCallback", () => {});
  safeRemoveLS(PANTRY_CATEGORY_DECISIONS_KEY);
  safeRemoveLS(PANTRY_CATEGORY_ASKED_KEY);
  auth.user = { id: "u1" };
  online.value = true;
  resolveMock.mockReset();
  resolveMock.mockImplementation(async (body: { names: string[] }) => ({
    catalogVersion: FOOD_CATALOG_VERSION,
    entries: body.names.map((name) => ({
      status: "resolved",
      name,
      nameNorm: name.toLowerCase(),
      categoryId: "legumes",
      source: "ai",
    })),
  }));
});

afterEach(() => {
  // Розмонтувати до зняття заглушок: прибирання ефекту кличе cancelIdleCallback.
  cleanup();
  markStorageReady();
  vi.unstubAllGlobals();
});

describe("usePantryCategoryRefine", () => {
  it("перший рендер без запиту; після нього рішення стає синхронним пошуком", async () => {
    const { result } = renderHook(() => usePantryCategoryRefine(["Нут"]));
    expect(resolveMock).not.toHaveBeenCalled();
    expect(result.current).toBeUndefined();
    expect(idleQueue).toHaveLength(1);
    runIdle();
    await waitFor(() => expect(result.current?.("Нут")).toBe("legumes"));
    expect(resolveMock).toHaveBeenCalledTimes(1);
  });

  it("анонім не шле запитів", async () => {
    auth.user = null;
    renderHook(() => usePantryCategoryRefine(["Нут"]));
    // Ефект виходить ще до планування: фонової роботи немає зовсім.
    expect(idleQueue).toHaveLength(0);
    expect(resolveMock).not.toHaveBeenCalled();
  });

  it("офлайн не шле запитів", async () => {
    online.value = false;
    renderHook(() => usePantryCategoryRefine(["Нут"]));
    expect(idleQueue).toHaveLength(0);
    expect(resolveMock).not.toHaveBeenCalled();
  });

  it("до готовності сховища не планує запит, після неї планує", async () => {
    act(() => markStorageBooting());
    const { result } = renderHook(() => usePantryCategoryRefine(["Нут"]));
    expect(idleQueue).toHaveLength(0);
    act(() => markStorageReady());
    expect(idleQueue).toHaveLength(1);
    runIdle();
    await waitFor(() => expect(result.current?.("Нут")).toBe("legumes"));
    expect(resolveMock).toHaveBeenCalledTimes(1);
  });

  it("зовнішня зміна ключа рішень (onChange) оновлює пошук", () => {
    let listener: (() => void) | undefined;
    const spy = vi
      .spyOn(webKVStore, "onChange")
      .mockImplementation((key, l) => {
        if (key === PANTRY_CATEGORY_DECISIONS_KEY) {
          listener = () => l(null);
        }
        return () => {};
      });
    const { result } = renderHook(() => usePantryCategoryRefine([]));
    expect(result.current).toBeUndefined();
    safeWriteLS(PANTRY_CATEGORY_DECISIONS_KEY, {
      v: FOOD_CATALOG_VERSION,
      d: { нут: "legumes" },
    });
    act(() => listener?.());
    expect(result.current?.("Нут")).toBe("legumes");
    spy.mockRestore();
  });
});
