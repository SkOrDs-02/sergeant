/**
 * Інтеграційні тести шару БД спільного кешу категорій комори (фаза Б спеки
 * `docs/work/specs/pantry-categorization-ai.md`, міграція 184). Потрібен
 * Postgres (Testcontainers); без Docker локально скіпається, як решта
 * `*.integration.test.ts`.
 *
 * Що доводить:
 *  - ключ `(name_norm, catalog_version)`: інша версія каталогу не бачить чужих
 *    рішень, рішення не перезаписується (`ON CONFLICT DO NOTHING`);
 *  - лічильник зустрічей росте на читанні, а `resolved_at` при цьому не рухається
 *    (інакше дельта-читання дзеркала перетягувало б усе щоразу);
 *  - курсор дзеркала не губить і не дублює рядки, зокрема з однаковим
 *    `resolved_at` (мілісекундна точність колонки);
 *  - у таблиці немає колонок про користувача (§3 спеки);
 *  - Гейт 3 наскрізно: п'ять паралельних запитів однієї назви дають один виклик
 *    моделі й один рядок у кеші.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type pg from "pg";
import {
  applyIntegrationEnv,
  bootIntegrationHarness,
  shutdownIntegrationHarness,
  INTEGRATION_TIMEOUT_MS,
} from "../../test/createIntegrationApp.js";

let cache: typeof import("./pantryCategoryCache.js");
let resolverMod: typeof import("./pantryCategoryResolver.js");
let pool: pg.Pool | undefined;
let dockerAvailable = false;

function isDockerUnavailableError(e: unknown): boolean {
  const message = e instanceof Error ? e.message : String(e);
  return (
    /could not find a working container runtime strategy/i.test(message) ||
    /cannot connect to the docker daemon/i.test(message) ||
    /is the docker daemon running/i.test(message) ||
    /docker\.sock/i.test(message) ||
    (/ENOENT/.test(message) && /docker/i.test(message))
  );
}

beforeAll(async () => {
  try {
    applyIntegrationEnv();
    const harness = await bootIntegrationHarness({ app: false });
    pool = harness.pool;
    dockerAvailable = true;
    cache = await import("./pantryCategoryCache.js");
    resolverMod = await import("./pantryCategoryResolver.js");
  } catch (e) {
    if (process.env["CI"] || !isDockerUnavailableError(e)) throw e;
    console.warn(
      `[pantry-category-cache integration] Skipping: testcontainers unavailable - ${
        e instanceof Error ? e.message : String(e)
      }`,
    );
  }
}, INTEGRATION_TIMEOUT_MS);

afterAll(async () => {
  await shutdownIntegrationHarness();
}, INTEGRATION_TIMEOUT_MS);

async function reset(p: pg.Pool): Promise<void> {
  await p.query("TRUNCATE pantry_category_cache");
}

async function row(
  p: pg.Pool,
  nameNorm: string,
  version = 1,
): Promise<Record<string, unknown> | undefined> {
  const { rows } = await p.query(
    `SELECT * FROM pantry_category_cache WHERE name_norm = $1 AND catalog_version = $2`,
    [nameNorm, version],
  );
  return rows[0];
}

describe("pantry_category_cache (integration)", () => {
  it("у таблиці немає колонок про користувача, чек чи кількість", async (ctx) => {
    if (!dockerAvailable || !pool) return ctx.skip();
    const { rows } = await pool.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_name = 'pantry_category_cache' ORDER BY ordinal_position`,
    );
    expect(rows.map((r) => r.column_name)).toEqual([
      "name_norm",
      "catalog_version",
      "category_id",
      "source",
      "encounters",
      "model_response",
      "resolved_at",
    ]);
  });

  it("storeAiResolution пише рядок source=ai і не перезаписує наявний", async (ctx) => {
    if (!dockerAvailable || !pool) return ctx.skip();
    await reset(pool);
    const first = await cache.storeAiResolution({
      nameNorm: "пампушка часникова",
      catalogVersion: 1,
      categoryId: "ready_meals",
      modelResponse: { model: "m", reason: "Випічка." },
    });
    const second = await cache.storeAiResolution({
      nameNorm: "пампушка часникова",
      catalogVersion: 1,
      categoryId: "vegetables",
      modelResponse: { model: "m2" },
    });
    expect(first).toBe(true);
    expect(second).toBe(false);
    const r = await row(pool, "пампушка часникова");
    expect(r?.["category_id"]).toBe("ready_meals");
    expect(r?.["source"]).toBe("ai");
    expect(r?.["encounters"]).toBe(1);
    expect(r?.["model_response"]).toEqual({ model: "m", reason: "Випічка." });
  });

  it("lookupAndCount: хіт додає зустріч, resolved_at не рухається, міс відсутній", async (ctx) => {
    if (!dockerAvailable || !pool) return ctx.skip();
    await reset(pool);
    await cache.storeAiResolution({
      nameNorm: "нут",
      catalogVersion: 1,
      categoryId: "legumes",
      modelResponse: {},
    });
    const before = (await row(pool, "нут"))?.["resolved_at"];

    const got = await cache.lookupAndCount(["нут", "невідомий товар"], 1);
    expect([...got.keys()]).toEqual(["нут"]);
    expect(got.get("нут")).toMatchObject({
      categoryId: "legumes",
      source: "ai",
    });
    expect(typeof got.get("нут")?.resolvedAtMs).toBe("number");

    await cache.lookupAndCount(["нут"], 1);
    const after = await row(pool, "нут");
    expect(after?.["encounters"]).toBe(3);
    expect(after?.["resolved_at"]).toEqual(before);
  });

  it("версія каталогу ключує кеш: інша версія не бачить чужих рішень", async (ctx) => {
    if (!dockerAvailable || !pool) return ctx.skip();
    await reset(pool);
    await cache.storeAiResolution({
      nameNorm: "нут",
      catalogVersion: 1,
      categoryId: "legumes",
      modelResponse: {},
    });
    expect((await cache.lookupAndCount(["нут"], 2)).size).toBe(0);
    // Рядок версії 1 не зачеплено читанням версії 2.
    expect((await row(pool, "нут", 1))?.["encounters"]).toBe(1);
    expect(
      await cache.storeAiResolution({
        nameNorm: "нут",
        catalogVersion: 2,
        categoryId: "other",
        modelResponse: {},
      }),
    ).toBe(true);
  });

  it("readMirrorPage: сторінки без втрат і дублів, зокрема за рівного resolved_at", async (ctx) => {
    if (!dockerAvailable || !pool) return ctx.skip();
    await reset(pool);
    const names = Array.from({ length: 7 }, (_, i) => `товар ${i}`);
    // Усі сім рядків з ОДНАКОВИМ resolved_at: порядок і курсор тримає name_norm.
    for (const n of names) {
      await pool.query(
        `INSERT INTO pantry_category_cache
                (name_norm, catalog_version, category_id, source, resolved_at)
         VALUES ($1, 1, 'other', 'ai', '2026-12-01T10:00:00.123Z')`,
        [n],
      );
    }
    // Чужа версія в дзеркало не потрапляє.
    await pool.query(
      `INSERT INTO pantry_category_cache
              (name_norm, catalog_version, category_id, source)
       VALUES ('чужа версія', 2, 'other', 'ai')`,
    );

    const seen: string[] = [];
    let cursor = { afterMs: 0, afterName: "" };
    let pages = 0;
    for (;;) {
      const page = await cache.readMirrorPage(1, cursor, 3);
      seen.push(...page.entries.map((e) => e.nameNorm));
      pages += 1;
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
      expect(pages).toBeLessThan(10);
    }
    expect(pages).toBe(3);
    expect(seen).toEqual([...names].sort());
    expect(new Set(seen).size).toBe(7);
  });

  it("readMirrorPage: дельта після курсора віддає лише новіше", async (ctx) => {
    if (!dockerAvailable || !pool) return ctx.skip();
    await reset(pool);
    await pool.query(
      `INSERT INTO pantry_category_cache (name_norm, catalog_version, category_id, source, resolved_at)
       VALUES ('старий', 1, 'other', 'ai', '2026-12-01T10:00:00.000Z'),
              ('новий', 1, 'meat', 'human', '2026-12-02T10:00:00.456Z')`,
    );
    const since = Date.parse("2026-12-01T10:00:00.000Z");
    const page = await cache.readMirrorPage(
      1,
      { afterMs: since, afterName: "старий" },
      10,
    );
    expect(page.entries.map((e) => e.nameNorm)).toEqual(["новий"]);
    expect(page.entries[0]).toMatchObject({
      categoryId: "meat",
      source: "human",
      resolvedAtMs: Date.parse("2026-12-02T10:00:00.456Z"),
    });
    expect(page.nextCursor).toBeNull();
  });

  it("CHECK-и відсікають чужий source, порожню назву й нульовий лічильник", async (ctx) => {
    if (!dockerAvailable || !pool) return ctx.skip();
    const bad = (sql: string) => pool!.query(sql);
    await expect(
      bad(`INSERT INTO pantry_category_cache (name_norm, catalog_version, category_id, source)
           VALUES ('х', 1, 'meat', 'robot')`),
    ).rejects.toThrow(/source_check/);
    await expect(
      bad(`INSERT INTO pantry_category_cache (name_norm, catalog_version, category_id, source)
           VALUES ('   ', 1, 'meat', 'ai')`),
    ).rejects.toThrow(/name_check/);
    await expect(
      bad(`INSERT INTO pantry_category_cache (name_norm, catalog_version, category_id, source, encounters)
           VALUES ('х', 1, 'meat', 'ai', 0)`),
    ).rejects.toThrow(/encounters_check/);
    await expect(
      bad(`INSERT INTO pantry_category_cache (name_norm, catalog_version, category_id, source)
           VALUES ('х', 1, 'Meat!', 'ai')`),
    ).rejects.toThrow(/category_check/);
  });

  it("гейт 3: п'ять паралельних запитів однієї назви дають один виклик моделі й один рядок", async (ctx) => {
    if (!dockerAvailable || !pool) return ctx.skip();
    await reset(pool);
    const ask = vi.fn(async () => ({
      ok: true as const,
      categoryId: "ready_meals" as const,
      audit: { model: "m" },
    }));
    const resolver = resolverMod.createPantryCategoryResolver({
      ask,
      store: cache.storeAiResolution,
      budgetBreached: () => false,
      now: Date.now,
      catalogVersion: 1,
      limits: resolverMod.DEFAULT_RESOLVER_LIMITS,
    });
    const outcomes = Array.from({ length: 5 }, () =>
      resolver.schedule("слойка з індичкою"),
    );
    expect(outcomes.filter((o) => o === "scheduled")).toHaveLength(1);
    await resolver.idle();
    expect(ask).toHaveBeenCalledTimes(1);

    const { rows } = await pool.query(
      `SELECT category_id, source FROM pantry_category_cache`,
    );
    expect(rows).toEqual([{ category_id: "ready_meals", source: "ai" }]);

    // Друге читання бере кеш: та сама категорія, нового виклику моделі нема.
    const hit = await cache.lookupAndCount(["слойка з індичкою"], 1);
    expect(hit.get("слойка з індичкою")?.categoryId).toBe("ready_meals");
    expect(ask).toHaveBeenCalledTimes(1);
  });
});
