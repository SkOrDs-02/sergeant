/**
 * Інтеграційні тести шару БД спільного кешу категорій комори (фаза Б спеки
 * `docs/work/specs/pantry-categorization-ai.md`, міграція 184). Потрібен
 * Postgres (Testcontainers); без Docker локально скіпається, як решта
 * `*.integration.test.ts`.
 *
 * Що доводить:
 *  - ключ `(name_norm, catalog_version)`: інша версія каталогу не бачить чужих
 *    рішень, рішення не перезаписується (`ON CONFLICT DO NOTHING`);
 *  - лічильник зустрічей росте на читанні, крім повторних опитувань (`poll`);
 *    `resolved_at` при цьому не рухається;
 *  - у таблиці немає колонок про користувача (§3 спеки);
 *  - Гейт 3 наскрізно: п'ять паралельних запитів однієї назви дають один виклик
 *    моделі й один рядок у кеші, а пізніший запит бачить рядок і не питає удруге.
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

  it("lookupAndCount з countEncounter:false (poll) читає, але не рахує зустріч", async (ctx) => {
    if (!dockerAvailable || !pool) return ctx.skip();
    await reset(pool);
    await cache.storeAiResolution({
      nameNorm: "нут",
      catalogVersion: 1,
      categoryId: "legumes",
      modelResponse: {},
    });
    const got = await cache.lookupAndCount(["нут", "невідомий"], 1, {
      countEncounter: false,
    });
    expect([...got.keys()]).toEqual(["нут"]);
    expect((await row(pool, "нут"))?.["encounters"]).toBe(1);
    await cache.lookupAndCount(["нут"], 1);
    expect((await row(pool, "нут"))?.["encounters"]).toBe(2);
  });

  it("cacheEntryExists: є лише за точним ключем (назва плюс версія)", async (ctx) => {
    if (!dockerAvailable || !pool) return ctx.skip();
    await reset(pool);
    await cache.storeAiResolution({
      nameNorm: "нут",
      catalogVersion: 1,
      categoryId: "legumes",
      modelResponse: {},
    });
    expect(await cache.cacheEntryExists("нут", 1)).toBe(true);
    expect(await cache.cacheEntryExists("нут", 2)).toBe(false);
    expect(await cache.cacheEntryExists("горох", 1)).toBe(false);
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
      exists: cache.cacheEntryExists,
      consumeHourlyCall: async () => true,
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

    // Запит Б промахнувся, поки А ще йшла; тепер А записала й зняла inFlight.
    // Нова задача для тієї самої назви бачить рядок у БД і модель не питає.
    expect(resolver.schedule("слойка з індичкою")).toBe("scheduled");
    await resolver.idle();
    expect(ask).toHaveBeenCalledTimes(1);
    const { rows: after } = await pool.query(
      `SELECT count(*)::int AS n FROM pantry_category_cache`,
    );
    expect(after[0].n).toBe(1);
  });
});
