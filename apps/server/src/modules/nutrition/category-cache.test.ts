// Ендпоінт спільного кешу категорій (фаза Б): резолв. Шар БД і
// резолвер підмінені (2 vi.mock), модель недосяжна за побудовою.
import type { Request, Response } from "express";
import { PantryCategoryResolveResponseSchema } from "@sergeant/shared/schemas";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { lookupAndCount, schedule } = vi.hoisted(() => ({
  lookupAndCount: vi.fn(),
  schedule: vi.fn(),
}));

vi.mock("./pantryCategoryCache.js", () => ({ lookupAndCount }));
vi.mock("./pantryCategoryResolver.js", () => ({
  getPantryCategoryResolver: () => ({ schedule }),
}));

import {
  resolveCategoryCacheHandler,
  resolveNamesCost,
} from "./category-cache.js";

interface TestRes {
  statusCode: number;
  body: unknown;
  status(code: number): TestRes;
  json(payload: unknown): TestRes;
}

function makeRes(): TestRes & Response {
  const res: TestRes = {
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res as TestRes & Response;
}

const req = (over: Partial<Request>) => over as unknown as Request;

function entry(nameNorm: string, categoryId: string, source = "ai") {
  return { nameNorm, categoryId, source, resolvedAtMs: 1_700_000_000_000 };
}

beforeEach(() => {
  vi.clearAllMocks();
  lookupAndCount.mockResolvedValue(new Map());
});

describe("POST resolve", () => {
  it("кеш-хіт: resolved з категорією й джерелом, модель не кличеться", async () => {
    lookupAndCount.mockResolvedValue(
      new Map([
        ["пампушка часникова", entry("пампушка часникова", "ready_meals")],
      ]),
    );
    const res = makeRes();
    await resolveCategoryCacheHandler(
      req({ body: { names: ["Пампушка часникова"] } }),
      res,
    );
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      catalogVersion: 1,
      entries: [
        {
          status: "resolved",
          name: "Пампушка часникова",
          nameNorm: "пампушка часникова",
          categoryId: "ready_meals",
          source: "ai",
        },
      ],
    });
    expect(schedule).not.toHaveBeenCalled();
  });

  it("кеш-міс: pending і рівно одна постановка в чергу моделі", async () => {
    const res = makeRes();
    await resolveCategoryCacheHandler(req({ body: { names: ["Нут"] } }), res);
    expect(res.body).toEqual({
      catalogVersion: 1,
      entries: [{ status: "pending", name: "Нут", nameNorm: "нут" }],
    });
    expect(schedule).toHaveBeenCalledExactlyOnceWith("нут");
  });

  it("відповідь тримає порядок запиту і змішує resolved, pending, skipped", async () => {
    lookupAndCount.mockResolvedValue(
      new Map([["горох", entry("горох", "legumes", "human")]]),
    );
    const res = makeRes();
    await resolveCategoryCacheHandler(
      req({ body: { names: ["Нут", "Горох", "12345"] } }),
      res,
    );
    const parsed = PantryCategoryResolveResponseSchema.parse(res.body);
    expect(parsed.entries.map((e) => e.status)).toEqual([
      "pending",
      "resolved",
      "skipped",
    ]);
    expect(parsed.entries.map((e) => e.name)).toEqual([
      "Нут",
      "Горох",
      "12345",
    ]);
    // Назва без літер у модель не йде й у кеш не питається.
    expect(lookupAndCount).toHaveBeenCalledWith(["нут", "горох"], 1, {
      countEncounter: true,
    });
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(schedule).toHaveBeenCalledWith("нут");
  });

  it("різний регістр і пробіли однієї назви: один ключ, одна постановка", async () => {
    const res = makeRes();
    await resolveCategoryCacheHandler(
      req({ body: { names: ["Нут", "  нут ", "НУТ"] } }),
      res,
    );
    expect(lookupAndCount).toHaveBeenCalledWith(["нут"], 1, {
      countEncounter: true,
    });
    expect(schedule).toHaveBeenCalledTimes(1);
    const parsed = PantryCategoryResolveResponseSchema.parse(res.body);
    expect(parsed.entries).toHaveLength(3);
    expect(parsed.entries.every((e) => e.status === "pending")).toBe(true);
  });

  it("poll: true не рахує зустріч, але хіти й черга працюють як завжди", async () => {
    lookupAndCount.mockResolvedValue(
      new Map([["горох", entry("горох", "legumes", "human")]]),
    );
    const res = makeRes();
    await resolveCategoryCacheHandler(
      req({ body: { names: ["Горох", "Нут"], poll: true } }),
      res,
    );
    expect(lookupAndCount).toHaveBeenCalledWith(["горох", "нут"], 1, {
      countEncounter: false,
    });
    const parsed = PantryCategoryResolveResponseSchema.parse(res.body);
    expect(parsed.entries.map((e) => e.status)).toEqual([
      "resolved",
      "pending",
    ]);
    expect(schedule).toHaveBeenCalledExactlyOnceWith("нут");
  });

  it("poll: false і відсутній poll рахують зустріч", async () => {
    await resolveCategoryCacheHandler(
      req({ body: { names: ["Нут"], poll: false } }),
      makeRes(),
    );
    expect(lookupAndCount).toHaveBeenLastCalledWith(["нут"], 1, {
      countEncounter: true,
    });
  });

  it("версія каталогу йде і в запит до БД, і у відповідь", async () => {
    const res = makeRes();
    await resolveCategoryCacheHandler(req({ body: { names: ["Нут"] } }), res);
    expect(lookupAndCount).toHaveBeenCalledWith(["нут"], 1, {
      countEncounter: true,
    });
    expect((res.body as { catalogVersion: number }).catalogVersion).toBe(1);
  });

  it.each([
    ["порожній масив", { names: [] }],
    ["без names", {}],
    ["порожня назва", { names: ["   "] }],
    ["31 назва", { names: Array.from({ length: 31 }, (_, i) => `товар ${i}`) }],
    ["задовга назва", { names: ["я".repeat(121)] }],
    ["не рядок", { names: [42] }],
    ["poll не булеве", { names: ["Нут"], poll: "yes" }],
  ])("400: %s", async (_label, body) => {
    await expect(
      resolveCategoryCacheHandler(req({ body }), makeRes()),
    ).rejects.toMatchObject({ status: 400 });
    expect(lookupAndCount).not.toHaveBeenCalled();
    expect(schedule).not.toHaveBeenCalled();
  });

  it("відповідь не містить жодного поля про користувача чи кількість", async () => {
    lookupAndCount.mockResolvedValue(
      new Map([["нут", entry("нут", "legumes")]]),
    );
    const res = makeRes();
    await resolveCategoryCacheHandler(
      req({
        body: { names: ["Нут"] },
        user: { id: "user_secret_42" },
      } as Partial<Request>),
      res,
    );
    expect(JSON.stringify(res.body)).not.toContain("user_secret_42");
    // Шар БД не отримує нічого, крім назв і версії.
    expect(lookupAndCount.mock.calls[0]).toEqual([
      ["нут"],
      1,
      { countEncounter: true },
    ]);
  });
});

describe("resolveNamesCost", () => {
  const req = (body: unknown) => ({ body }) as Request;

  it("валідне тіло коштує стільки, скільки в ньому назв", () => {
    expect(resolveNamesCost(req({ names: ["Нут", "Горох", "Сіль"] }))).toBe(3);
  });

  it("невалідне тіло коштує 1, а не кількість сирих рядків", () => {
    const tooMany = Array.from({ length: 31 }, (_, i) => `Назва ${i}`);
    expect(resolveNamesCost(req({ names: tooMany }))).toBe(1);
    expect(resolveNamesCost(req({ names: ["Нут", "   "] }))).toBe(1);
    expect(resolveNamesCost(req(undefined))).toBe(1);
  });
});
