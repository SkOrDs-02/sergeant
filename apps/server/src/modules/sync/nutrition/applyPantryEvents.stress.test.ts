import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { NAME_MAX_LEN } from "@sergeant/shared";

import type { SyncV2Op } from "../../../http/schemas.js";
import type { AppliedStatus } from "../syncV2-types.js";
import { applyNutritionPantryEvents } from "./applyPantryEvents.js";
import { FakeDb } from "./__tests__/stressFakeDb.js";

/**
 * Стрес-тести append-only журналу комори на in-memory моделі таблиці
 * (`stressFakeDb.ts`: PK `(user_id,id)`, `ON CONFLICT DO NOTHING`, tombstone
 * `UPDATE ... WHERE deleted_at IS NULL`). Модель не знає CHECK-ів і типів
 * колонок; те, що без справжнього Postgres довести не можна, лежить в
 * `applyNutrition.stress.integration.test.ts`.
 */

const TS = new Date("2026-07-25T08:00:00.000Z");
const U1 = "user-1";
const U2 = "user-2";
const FC = { seed: 20261215, numRuns: 150 } as const;

function op(
  row: Record<string, unknown>,
  kind: SyncV2Op["op"] = "insert",
): SyncV2Op {
  return {
    op: kind,
    table: "nutrition_pantry_events",
    row,
    client_ts: TS.toISOString(),
    idempotency_key: "k",
  } as unknown as SyncV2Op;
}

function ev(n: number, over: Record<string, unknown> = {}) {
  return {
    id: `evt-${n}`,
    user_id: U1,
    pantry_id: "home",
    item_id: `home::${n}::молоко`,
    item_key: "молоко",
    kind: "consume",
    delta_qty: -250 - n,
    abs_qty: null,
    unit: "г",
    source: "meal_log",
    meal_id: `meal-${n}`,
    occurred_at: `2026-07-25T07:00:0${n % 10}.000Z`,
    created_at: "2026-07-25T07:00:00.000Z",
    ...over,
  };
}

async function push(
  db: FakeDb,
  row: Record<string, unknown>,
  kind: SyncV2Op["op"] = "insert",
  user = U1,
  ts = TS,
): Promise<AppliedStatus> {
  return applyNutritionPantryEvents(db.client(), op(row, kind), user, ts);
}

const liveSum = (db: FakeDb) =>
  db
    .rows("nutrition_pantry_events")
    .filter((r) => r["deleted_at"] == null)
    .reduce((s, r) => s + Number(r["delta_qty"]), 0);

describe("журнал комори: ідемпотентність", () => {
  it.each([1, 3, 100])(
    "та сама подія x%i: один рядок, applied щоразу, списання не множиться",
    async (times) => {
      const db = new FakeDb();
      for (let i = 0; i < times; i++) {
        await expect(push(db, ev(0, { delta_qty: -250 }))).resolves.toEqual({
          status: "applied",
        });
      }
      expect(db.rows("nutrition_pantry_events")).toHaveLength(1);
      expect(liveSum(db)).toBe(-250);
    },
  );

  it("повтор з ІНШИМ clientTs і іншим тілом не переписує перший запис", async () => {
    const db = new FakeDb();
    await push(db, ev(0, { delta_qty: -250 }));
    await push(
      db,
      ev(0, { delta_qty: -500, unit: "кг" }),
      "insert",
      U1,
      new Date(TS.getTime() + 5_000),
    );
    const [r] = db.rows("nutrition_pantry_events");
    expect(r).toMatchObject({ delta_qty: -250, unit: "г", updated_at: TS });
  });

  it("властивість: будь-який порядок і дублікати вставок дають той самий стан, що й чиста доставка", async () => {
    const baseline = new FakeDb();
    for (let i = 0; i < 6; i++) await push(baseline, ev(i));
    await fc.assert(
      fc.asyncProperty(
        fc.shuffledSubarray([0, 1, 2, 3, 4, 5], { minLength: 6 }),
        fc.array(fc.integer({ min: 0, max: 5 }), { maxLength: 40 }),
        async (perm, dupes) => {
          const db = new FakeDb();
          for (const i of [...perm, ...dupes, ...perm]) await push(db, ev(i));
          expect(db.rows("nutrition_pantry_events")).toEqual(
            baseline.rows("nutrition_pantry_events"),
          );
        },
      ),
      FC,
    );
  });
});

describe("журнал комори: ретракція", () => {
  it("tombstone не переписує тіло, повторна ретракція з іншим ts нічого не міняє", async () => {
    const db = new FakeDb();
    await push(db, ev(1));
    const before = db.rows("nutrition_pantry_events")[0]!;
    const t1 = new Date(TS.getTime() + 1000);
    const t2 = new Date(TS.getTime() + 9000);
    await expect(push(db, ev(1), "delete", U1, t1)).resolves.toEqual({
      status: "applied",
    });
    await expect(push(db, ev(1), "delete", U1, t2)).resolves.toEqual({
      status: "applied",
    });
    const after = db.rows("nutrition_pantry_events")[0]!;
    expect(after).toEqual({ ...before, deleted_at: t1, updated_at: t1 });
  });

  it("повторна вставка вже ретраговано події її не воскрешає", async () => {
    const db = new FakeDb();
    await push(db, ev(1));
    await push(db, ev(1), "delete", U1, new Date(TS.getTime() + 1000));
    await push(db, ev(1));
    expect(db.rows("nutrition_pantry_events")[0]!["deleted_at"]).not.toBeNull();
    expect(liveSum(db)).toBe(0);
  });

  it("ретракція чужої події: not_found, рядок власника недоторканий", async () => {
    const db = new FakeDb();
    await push(db, ev(1));
    const before = db.rows("nutrition_pantry_events");
    await expect(
      push(db, ev(1, { user_id: U2 }), "delete", U2),
    ).resolves.toEqual({ status: "rejected", reason: "not_found" });
    expect(db.rows("nutrition_pantry_events")).toEqual(before);
  });

  // Відомий розрив збіжності, не гарантія: ретракція, що випередила свою
  // вставку, отримує not_found (термінальний), а пізніша вставка лишається
  // ЖИВОЮ. Нижче: те саме множина опів, різний порядок, різний стан.
  it("ретракція раніше за вставку губиться: порядок доставки міняє підсумок", async () => {
    const insertFirst = new FakeDb();
    await push(insertFirst, ev(1));
    await push(insertFirst, ev(1), "delete");

    const deleteFirst = new FakeDb();
    await expect(push(deleteFirst, ev(1), "delete")).resolves.toEqual({
      status: "rejected",
      reason: "not_found",
    });
    await push(deleteFirst, ev(1));

    expect(
      insertFirst.rows("nutrition_pantry_events")[0]!["deleted_at"],
    ).toEqual(TS);
    expect(deleteFirst.rows("nutrition_pantry_events")[0]!["deleted_at"]).toBe(
      null,
    );
  });
});

describe("журнал комори: ізоляція користувачів", () => {
  it("той самий id в іншого користувача: власні вставка й ретракція не чіпають чужий рядок", async () => {
    const db = new FakeDb();
    await push(db, ev(1, { user_id: U2, delta_qty: -1 }), "insert", U2);
    const theirs = db.rows("nutrition_pantry_events")[0]!;

    await push(db, ev(1, { delta_qty: -999 }));
    await push(db, ev(1), "delete");

    const rows = db.rows("nutrition_pantry_events");
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r["user_id"] === U2)).toEqual(theirs);
    expect(rows.find((r) => r["user_id"] === U1)!["deleted_at"]).toEqual(TS);
  });

  it.each([
    [undefined, "missing_user_id"],
    [null, "missing_user_id"],
    ["", "user_id_mismatch"],
    [U2, "user_id_mismatch"],
    [{ toString: () => U1 }, "user_id_mismatch"],
    [[U1], "user_id_mismatch"],
    [1, "user_id_mismatch"],
  ])(
    "user_id у тілі = %j відхиляється до будь-якого SQL",
    async (uid, reason) => {
      const db = new FakeDb();
      for (const kind of ["insert", "delete", "update"] as const) {
        await expect(push(db, ev(1, { user_id: uid }), kind)).resolves.toEqual({
          status: "rejected",
          reason,
        });
      }
      expect(db.queryCount).toBe(0);
    },
  );
});

describe("журнал комори: межі вводу (відмова на рівні оп-а, без throw)", () => {
  const cases: Array<[string, Record<string, unknown>, string]> = [
    ["id число", { id: 7 }, "missing_id"],
    ["id порожній", { id: "" }, "missing_id"],
    ["kind __proto__", { kind: "__proto__" }, "invalid_event_kind"],
    ["kind у іншому регістрі", { kind: "CONSUME" }, "invalid_event_kind"],
    ["kind число", { kind: 1 }, "invalid_event_kind"],
    ["consume без delta", { delta_qty: null }, "missing_delta_or_abs"],
    ["delta NaN-рядок", { delta_qty: "NaN" }, "invalid_qty"],
    ["delta Infinity-рядок", { delta_qty: "Infinity" }, "invalid_qty"],
    ["delta 1e999-рядок", { delta_qty: "1e999" }, "invalid_qty"],
    ["delta порожній рядок", { delta_qty: "  " }, "invalid_qty"],
    ["delta булеве", { delta_qty: true }, "invalid_qty"],
    ["delta масив", { delta_qty: [1] }, "invalid_qty"],
    ["delta обʼєкт", { delta_qty: {} }, "invalid_qty"],
    [
      "abs Infinity",
      { kind: "initial", delta_qty: null, abs_qty: "-Infinity" },
      "invalid_qty",
    ],
    [
      "initial без abs",
      { kind: "initial", delta_qty: -1, abs_qty: null },
      "missing_delta_or_abs",
    ],
    ["tz поза межами", { tz_offset_min: 841 }, "invalid_tz_offset_min"],
    ["occurred_at сміття", { occurred_at: "вчора" }, "invalid_created_at"],
    ["occurred_at число", { occurred_at: 1721894400000 }, "invalid_created_at"],
    ["created_at обʼєкт", { created_at: {} }, "invalid_created_at"],
    ["deleted_at сміття", { deleted_at: "x" }, "invalid_deleted_at"],
    [
      "item_key понад межу",
      { item_key: "я".repeat(NAME_MAX_LEN + 1) },
      "text_too_long",
    ],
    ["pantry_id порожній", { pantry_id: "" }, "missing_pantry_id"],
    ["pantry_id число", { pantry_id: 5 }, "missing_pantry_id"],
  ];

  it.each(cases)("%s -> %s", async (_name, over, reason) => {
    const db = new FakeDb();
    await expect(push(db, ev(1, over))).resolves.toEqual({
      status: "rejected",
      reason,
    });
    expect(db.queryCount).toBe(0);
  });

  it("item_key рівно на межі, дивні але валідні значення проходять", async () => {
    const db = new FakeDb();
    const edge = "я".repeat(NAME_MAX_LEN);
    for (const [i, over] of [
      { item_key: edge },
      { delta_qty: "-0.5" },
      { delta_qty: 0 },
      { occurred_at: "1970-01-01T00:00:00.000Z" },
      { occurred_at: "9999-12-31T23:59:59.999Z" },
      { kind: "adjust", delta_qty: 5, abs_qty: 0 },
    ].entries()) {
      await expect(push(db, ev(i, over))).resolves.toEqual({
        status: "applied",
      });
    }
    expect(db.rows("nutrition_pantry_events")).toHaveLength(6);
  });

  it("__proto__ у row не лізе в параметри: пишеться лише відомий набір колонок", async () => {
    const db = new FakeDb();
    const row = JSON.parse(
      `{"__proto__":{"user_id":"user-2","kind":"initial"},"constructor":"x"}`,
    ) as Record<string, unknown>;
    Object.assign(row, ev(1));
    await push(db, row);
    const [r] = db.rows("nutrition_pantry_events");
    expect(r).toMatchObject({ user_id: U1, kind: "consume" });
    expect(Object.keys(r!)).not.toContain("constructor");
  });

  // Знак дельти нічим не гарантований: consume з додатною дельтою ЗБІЛЬШУЄ
  // залишок у згортці (`derivePantryQty` просто сумує). Клієнти шлють знак
  // правильно, але `curl` або баг клієнта ламає журнал мовчки. Відмова
  // (термінальна) vs нормалізація знаку: рішення власника, тому it.fails.
  it.fails("consume з додатною delta_qty відхиляється", async () => {
    const db = new FakeDb();
    const res = await push(db, ev(1, { delta_qty: 250 }));
    expect(res.status).toBe("rejected");
  });

  it.fails("replenish з відʼємною delta_qty відхиляється", async () => {
    const db = new FakeDb();
    const res = await push(db, ev(1, { kind: "replenish", delta_qty: -250 }));
    expect(res.status).toBe("rejected");
  });
});

describe("журнал комори: обсяг", () => {
  it("1000 вставок: рівно один запит на оп, 1000 дублів нічого не додають", async () => {
    const db = new FakeDb();
    for (let i = 0; i < 1000; i++) await push(db, ev(i));
    expect(db.queryCount).toBe(1000);
    for (let i = 0; i < 1000; i++) await push(db, ev(i));
    expect(db.queryCount).toBe(2000);
    expect(db.rows("nutrition_pantry_events")).toHaveLength(1000);
  });

  it("1000 ретракцій: не більше двох запитів на оп", async () => {
    const db = new FakeDb();
    for (let i = 0; i < 1000; i++) await push(db, ev(i));
    db.queryCount = 0;
    for (let i = 0; i < 1000; i++) await push(db, ev(i), "delete");
    expect(db.queryCount).toBeLessThanOrEqual(2000);
    expect(liveSum(db)).toBe(0);
  });
});
