/**
 * Стрес-тести SQL-шару каталогу: ввід користувача лише параметрами, межі
 * значень при записі. Postgres мокається.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import type { BarcodeProduct } from "@sergeant/shared/schemas";

const queryMock = vi.hoisted(() => vi.fn());
vi.mock("../../db.js", () => ({ query: queryMock }));
vi.mock("../../obs/logger.js", () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { searchCatalog, upsertIntoCatalog } =
  await import("./productCatalog.js");

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [] });
});

describe("productCatalog stress: searchCatalog", () => {
  it("властивість: ввід ніколи не потрапляє в текст SQL, а LIKE-символи екрановані", async () => {
    let sqlText: string | undefined;
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.fullUnicodeString({ maxLength: 200 }),
          fc.constantFrom("%%", "_%_", "\\", "'; DROP TABLE x;--"),
        ),
        async (q) => {
          queryMock.mockClear();
          await searchCatalog(q, 8);
          const call = queryMock.mock.calls[0];
          if (!call) return;
          const [sql, params] = call as [string, unknown[]];
          sqlText ??= sql;
          expect(sql).toBe(sqlText);
          const like = String(params[4]);
          expect(like.startsWith("%") && like.endsWith("%")).toBe(true);
          // Кожен `%`, `_`, `\` усередині шаблону має передуючий `\`.
          expect(like.slice(1, -1).replace(/\\[\\%_]/g, "")).not.toMatch(
            /[\\%_]/,
          );
        },
      ),
      { seed: 31337, numRuns: 300 },
    );
  });

  it("запит із 1 символу або самих пробілів не ходить у БД", async () => {
    for (const q of ["", " ", "м", "\t\n  "]) await searchCatalog(q, 8);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("мегабайтний ввід нормалізується швидко", async () => {
    const t = performance.now();
    await searchCatalog("а ".repeat(500_000), 8);
    expect(performance.now() - t).toBeLessThan(1000);
  });
});

describe("productCatalog stress: upsertIntoCatalog", () => {
  const base: BarcodeProduct = {
    name: "Молоко",
    brand: "Яготинське",
    kcal_100g: 60,
    protein_100g: 3,
    fat_100g: 3,
    carbs_100g: 5,
    servingSize: null,
    servingGrams: null,
    source: "off",
  };

  it.each([
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["відʼємне", -5],
    ["понад межу", 1e9],
  ])("%s у ккал пишеться як NULL, а не в БД як є", async (_n, bad) => {
    await upsertIntoCatalog("5901234123457", { ...base, kcal_100g: bad });
    const params = queryMock.mock.calls[0]![1] as unknown[];
    expect(params[5]).toBeNull();
  });

  it("назва й бренд зрізаються до меж колонок", async () => {
    await upsertIntoCatalog("5901234123457", {
      ...base,
      name: "я".repeat(100_000),
      brand: "б".repeat(100_000),
    });
    const params = queryMock.mock.calls[0]![1] as unknown[];
    expect(String(params[2]).length).toBeLessThanOrEqual(400);
    expect(String(params[4]).length).toBeLessThanOrEqual(200);
  });

  it.each([
    "2000000000008",
    "123",
    "12345678901234567",
    "abcdefgh",
    "１２３４５６７８",
  ])("код %s у спільний довідник не пишеться", async (code) => {
    await upsertIntoCatalog(code, base);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("помилка БД не піднімається до викликача", async () => {
    queryMock.mockRejectedValue(new Error("db down"));
    await expect(
      upsertIntoCatalog("5901234123457", base),
    ).resolves.toBeUndefined();
  });
});
