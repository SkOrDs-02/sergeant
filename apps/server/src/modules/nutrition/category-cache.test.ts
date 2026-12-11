// Ендпоінти спільного кешу категорій (фаза Б): резолв і дзеркало. Шар БД і
// резолвер підмінені (2 vi.mock), модель недосяжна за побудовою.
import type { Request, Response } from "express";
import { PantryCategoryResolveResponseSchema } from "@sergeant/shared/schemas";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { lookupAndCount, readMirrorPage, schedule } = vi.hoisted(() => ({
  lookupAndCount: vi.fn(),
  readMirrorPage: vi.fn(),
  schedule: vi.fn(),
}));

vi.mock("./pantryCategoryCache.js", () => ({ lookupAndCount, readMirrorPage }));
vi.mock("./pantryCategoryResolver.js", () => ({
  getPantryCategoryResolver: () => ({ schedule }),
}));

import {
  mirrorCategoryCacheHandler,
  resolveCategoryCacheHandler,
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
    expect(lookupAndCount).toHaveBeenCalledWith(["нут", "горох"], 1);
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(schedule).toHaveBeenCalledWith("нут");
  });

  it("різний регістр і пробіли однієї назви: один ключ, одна постановка", async () => {
    const res = makeRes();
    await resolveCategoryCacheHandler(
      req({ body: { names: ["Нут", "  нут ", "НУТ"] } }),
      res,
    );
    expect(lookupAndCount).toHaveBeenCalledWith(["нут"], 1);
    expect(schedule).toHaveBeenCalledTimes(1);
    const parsed = PantryCategoryResolveResponseSchema.parse(res.body);
    expect(parsed.entries).toHaveLength(3);
    expect(parsed.entries.every((e) => e.status === "pending")).toBe(true);
  });

  it("версія каталогу йде і в запит до БД, і у відповідь", async () => {
    const res = makeRes();
    await resolveCategoryCacheHandler(req({ body: { names: ["Нут"] } }), res);
    expect(lookupAndCount).toHaveBeenCalledWith(["нут"], 1);
    expect((res.body as { catalogVersion: number }).catalogVersion).toBe(1);
  });

  it.each([
    ["порожній масив", { names: [] }],
    ["без names", {}],
    ["порожня назва", { names: ["   "] }],
    ["31 назва", { names: Array.from({ length: 31 }, (_, i) => `товар ${i}`) }],
    ["задовга назва", { names: ["я".repeat(121)] }],
    ["не рядок", { names: [42] }],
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
    expect(lookupAndCount.mock.calls[0]).toEqual([["нут"], 1]);
  });
});

describe("GET дзеркало", () => {
  it("дефолти курсора, форма сторінки й nextCursor", async () => {
    readMirrorPage.mockResolvedValue({
      entries: [entry("горох", "legumes")],
      nextCursor: { afterMs: 1_700_000_000_000, afterName: "горох" },
    });
    const res = makeRes();
    await mirrorCategoryCacheHandler(req({ query: {} }), res);
    expect(readMirrorPage).toHaveBeenCalledWith(
      1,
      { afterMs: 0, afterName: "" },
      200,
    );
    expect(res.body).toEqual({
      catalogVersion: 1,
      entries: [entry("горох", "legumes")],
      nextCursor: { afterMs: 1_700_000_000_000, afterName: "горох" },
    });
  });

  it("курсор і ліміт беруться з query-рядків", async () => {
    readMirrorPage.mockResolvedValue({ entries: [], nextCursor: null });
    const res = makeRes();
    await mirrorCategoryCacheHandler(
      req({
        query: { afterMs: "1700000000000", afterName: "нут", limit: "50" },
      }),
      res,
    );
    expect(readMirrorPage).toHaveBeenCalledWith(
      1,
      { afterMs: 1_700_000_000_000, afterName: "нут" },
      50,
    );
    expect((res.body as { nextCursor: unknown }).nextCursor).toBeNull();
  });

  it.each([
    ["limit 0", { limit: "0" }],
    ["limit 501", { limit: "501" }],
    ["від'ємний курсор", { afterMs: "-1" }],
    ["не число", { afterMs: "abc" }],
  ])("400: %s", async (_label, query) => {
    await expect(
      mirrorCategoryCacheHandler(req({ query }), makeRes()),
    ).rejects.toMatchObject({ status: 400 });
    expect(readMirrorPage).not.toHaveBeenCalled();
  });
});
