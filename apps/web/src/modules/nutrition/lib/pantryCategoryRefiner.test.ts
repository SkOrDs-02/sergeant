import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();
vi.mock("@shared/lib/storage/storage", () => ({
  safeReadLS: (k: string) => (store.has(k) ? store.get(k) : null),
  safeWriteLS: (k: string, v: unknown) => {
    store.set(k, JSON.parse(JSON.stringify(v)));
    return true;
  },
}));

import { FOOD_CATALOG_VERSION } from "@sergeant/nutrition-domain";
import {
  REFINER_BACKOFF_BASE_MS,
  REFINER_BATCH_SIZE,
  REFINER_MAX_POLLS_PER_SESSION,
  createPantryCategoryRefiner,
  type RefinerDeps,
} from "./pantryCategoryRefiner";
import { readAsked, readDecisions } from "./pantryCategoryDecisions";

type Body = { names: string[]; poll?: boolean };
type Entry = { status: "resolved" | "pending" | "skipped"; name: string };

function respond(entries: Entry[]) {
  return {
    catalogVersion: FOOD_CATALOG_VERSION,
    entries: entries.map((e) => ({
      ...e,
      nameNorm: e.name.toLowerCase(),
      ...(e.status === "resolved"
        ? { categoryId: "legumes", source: "ai" as const }
        : {}),
    })),
  } as never;
}

function setup(over: Partial<RefinerDeps> = {}) {
  const calls: Body[] = [];
  const resolve = vi.fn(async (body: Body) => {
    calls.push(body);
    return respond(body.names.map((name) => ({ status: "pending", name })));
  });
  const refiner = createPantryCategoryRefiner({
    resolve,
    isOnline: () => true,
    hasSession: () => true,
    ...over,
  });
  return { refiner, resolve, calls };
}

beforeEach(() => {
  store.clear();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe("фоновий планувальник категорій", () => {
  it("питає лише назви, яких не вирішив корпус", async () => {
    const { refiner, calls } = setup();
    refiner.enqueue(["Молоко", "Нут", "Слойка з індичкою"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls[0]?.names.sort()).toEqual(["Нут", "Слойка з індичкою"]);
    expect(calls[0]?.poll).toBeUndefined();
  });

  it("слабкий збіг корпусу (одне слово в багатослівній назві) питає модель", async () => {
    const { refiner, calls } = setup();
    refiner.enqueue(["Молоко", "Молоко 900 г", "Молоко Яготинське"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls[0]?.names).toEqual(["Молоко Яготинське"]);
  });

  it("не питає назви без літер і назви з локальним рішенням", async () => {
    store.set("nutrition_pantry_category_decisions_v1", {
      v: FOOD_CATALOG_VERSION,
      d: { нут: "legumes" },
    });
    const { refiner, resolve } = setup();
    refiner.enqueue(["Нут", "12345"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(resolve).not.toHaveBeenCalled();
  });

  it("пачки до 30 назв", async () => {
    const { refiner, calls } = setup();
    refiner.enqueue(
      Array.from({ length: 65 }, (_, i) => `Нут${"а".repeat(i)}`),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.map((c) => c.names.length)).toEqual([
      REFINER_BATCH_SIZE,
      REFINER_BATCH_SIZE,
      5,
    ]);
  });

  it("pending перепитується з poll:true і backoff, відповідь пишеться в стор", async () => {
    let n = 0;
    const calls: Body[] = [];
    const { refiner } = setup({
      resolve: async (body) => {
        calls.push(body);
        n += 1;
        return respond(
          body.names.map((name) => ({
            status: n >= 3 ? "resolved" : "pending",
            name,
          })),
        );
      },
    });
    refiner.enqueue(["Нут"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(REFINER_BACKOFF_BASE_MS - 1);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.poll).toBe(true);
    await vi.advanceTimersByTimeAsync(REFINER_BACKOFF_BASE_MS * 2);
    expect(calls).toHaveLength(3);
    expect(calls[2]?.poll).toBe(true);
    expect(readDecisions()["нут"]).toBe("legumes");
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls).toHaveLength(3);
  });

  it("стеля спроб за сесію", async () => {
    const { refiner, calls } = setup();
    refiner.enqueue(["Нут"]);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(calls).toHaveLength(1 + REFINER_MAX_POLLS_PER_SESSION);
    expect(calls.slice(1).every((c) => c.poll === true)).toBe(true);
  });

  it("наступна сесія питає вже опитану назву лише з poll:true", async () => {
    const first = setup();
    first.refiner.enqueue(["Нут"]);
    await vi.advanceTimersByTimeAsync(0);
    first.refiner.dispose();
    expect(readAsked()["нут"]).toBeDefined();
    const second = setup();
    second.refiner.enqueue(["Нут"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(second.calls).toHaveLength(1);
    expect(second.calls[0]?.poll).toBe(true);
  });

  it("офлайн і анонім нічого не шлють", async () => {
    const off = setup({ isOnline: () => false });
    off.refiner.enqueue(["Нут"]);
    const anon = setup({ hasSession: () => false });
    anon.refiner.enqueue(["Горох"]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(off.resolve).not.toHaveBeenCalled();
    expect(anon.resolve).not.toHaveBeenCalled();
  });

  it("429 мовчки відкладає до Retry-After, без циклу", async () => {
    let first = true;
    const calls: Body[] = [];
    const { refiner } = setup({
      resolve: async (body) => {
        calls.push(body);
        if (first) {
          first = false;
          throw Object.assign(new Error("429"), {
            status: 429,
            retryAfterMs: 30_000,
          });
        }
        return respond(
          body.names.map((name) => ({ status: "resolved", name })),
        );
      },
    });
    refiner.enqueue(["Нут"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls).toHaveLength(2);
    // перша спроба не завершилась успіхом, тож назву ще не вважали зустрічею
    expect(calls[1]?.poll).toBeUndefined();
    expect(readDecisions()["нут"]).toBe("legumes");
  });

  it("мережевий збій не кидає й не крутиться вічно", async () => {
    const resolve = vi.fn(async () => {
      throw new TypeError("network");
    });
    const { refiner } = setup({ resolve });
    refiner.enqueue(["Нут"]);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(resolve.mock.calls.length).toBeLessThanOrEqual(3);
    expect(readAsked()["нут"]).toBeUndefined();
  });

  it("відповідь з іншою версією каталогу відкидається", async () => {
    const { refiner } = setup({
      resolve: async (body) =>
        ({
          ...(respond(
            body.names.map((name) => ({ status: "resolved", name })),
          ) as object),
          catalogVersion: FOOD_CATALOG_VERSION + 1,
        }) as never,
    });
    refiner.enqueue(["Нут"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(readDecisions()).toEqual({});
  });
  it("назва довша за ліміт сервера не потрапляє в запит, решта пачки йде", async () => {
    const { refiner, calls } = setup();
    refiner.enqueue(["Нут", `Горох ${"а".repeat(121)}`, "Квасоля"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.names.sort()).toEqual(["Квасоля", "Нут"]);
    expect(calls[0]?.names.every((n) => n.trim().length <= 120)).toBe(true);
  });

  it("4xx (крім 429) остаточний: пачку не крутимо знову, наступні йдуть", async () => {
    const calls: Body[] = [];
    const { refiner } = setup({
      resolve: async (body) => {
        calls.push(body);
        if (calls.length === 1) {
          throw Object.assign(new Error("400"), { status: 400 });
        }
        return respond(
          body.names.map((name) => ({ status: "resolved", name })),
        );
      },
    });
    refiner.enqueue(["Нут"]);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(calls).toHaveLength(1);
    refiner.enqueue(["Нут", "Квасоля"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.names).toEqual(["Квасоля"]);
  });

  it("enqueue під час роботи не губить пробудження", async () => {
    let release: () => void = () => {};
    const calls: Body[] = [];
    const { refiner } = setup({
      resolve: (body) => {
        calls.push(body);
        if (calls.length === 1) {
          return new Promise((res) => {
            release = () =>
              res(
                respond(
                  body.names.map((name) => ({ status: "resolved", name })),
                ),
              );
          });
        }
        return Promise.resolve(
          respond(body.names.map((name) => ({ status: "resolved", name }))),
        );
      },
    });
    refiner.enqueue(["Нут"]);
    await vi.advanceTimersByTimeAsync(0);
    refiner.enqueue(["Квасоля"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.names).toEqual(["Квасоля"]);
  });

  it("відповідь після виходу з сесії нічого не пише", async () => {
    let session = true;
    const { refiner } = setup({
      hasSession: () => session,
      resolve: async (body) => {
        session = false;
        return respond(
          body.names.map((name) => ({ status: "resolved", name })),
        );
      },
    });
    refiner.enqueue(["Нут"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(readDecisions()).toEqual({});
    expect(readAsked()).toEqual({});
  });

  it("відповідь зіставляється з клієнтським ключем, а не з серверним nameNorm", async () => {
    const { refiner } = setup({
      resolve: async (body) =>
        ({
          catalogVersion: FOOD_CATALOG_VERSION,
          entries: body.names.map((name) => ({
            status: "resolved",
            name,
            nameNorm: "серверний-ключ",
            categoryId: "legumes",
            source: "ai",
          })),
        }) as never,
    });
    refiner.enqueue(["Нут"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(readDecisions()).toEqual({ нут: "legumes" });
  });

  it("назва, повторно поставлена під час її запиту, не йде вдруге", async () => {
    let release!: () => void;
    const calls: Body[] = [];
    const resolve = vi.fn(async (body: Body) => {
      calls.push(body);
      if (calls.length === 1) {
        await new Promise<void>((r) => {
          release = r;
        });
      }
      return respond(body.names.map((name) => ({ status: "resolved", name })));
    });
    const refiner = createPantryCategoryRefiner({
      resolve,
      isOnline: () => true,
      hasSession: () => true,
    });
    refiner.enqueue(["Нут"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1);
    refiner.enqueue(["Нут", "Сочевиця"]);
    release();
    await vi.advanceTimersByTimeAsync(0);
    const asked = calls.flatMap((c) => c.names);
    expect(asked.filter((n) => n === "Нут")).toHaveLength(1);
    expect(asked).toContain("Сочевиця");
  });

  it("вихід із сесії під час пачки зупиняє решту пачок і зберігає їх", async () => {
    let session = true;
    const calls: Body[] = [];
    const resolve = vi.fn(async (body: Body) => {
      calls.push(body);
      session = false;
      return respond(body.names.map((name) => ({ status: "pending", name })));
    });
    const refiner = createPantryCategoryRefiner({
      resolve,
      isOnline: () => true,
      hasSession: () => session,
    });
    const names = Array.from({ length: 31 }, (_, i) => `Нут${"а".repeat(i)}`);
    refiner.enqueue(names);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.names).toHaveLength(REFINER_BATCH_SIZE);
    // Сесія повернулась: невідіслана 31-ша назва йде першим питанням. Відповідь
    // на першу пачку після виходу відкинута, тож ті назви теж питаються знову.
    session = true;
    refiner.enqueue(names);
    await vi.advanceTimersByTimeAsync(0);
    const later = calls.slice(1);
    expect(later.flatMap((c) => c.names)).toContain(names[30]);
    expect(later.every((c) => c.poll === undefined)).toBe(true);
  });

  it("dispose під час пачки зупиняє решту пачок", async () => {
    const calls: Body[] = [];
    let refinerRef: { dispose: () => void } | null = null;
    const resolve = vi.fn(async (body: Body) => {
      calls.push(body);
      refinerRef?.dispose();
      return respond(body.names.map((name) => ({ status: "pending", name })));
    });
    const refiner = createPantryCategoryRefiner({
      resolve,
      isOnline: () => true,
      hasSession: () => true,
    });
    refinerRef = refiner;
    refiner.enqueue(
      Array.from({ length: 31 }, (_, i) => `Нут${"а".repeat(i)}`),
    );
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(1);
  });
});
