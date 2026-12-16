// @vitest-environment jsdom
import { createElement, useEffect, useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import {
  NUTRITION_PREFS_DERIVED_KEYS,
  normalizeNutritionPrefs,
  type NutritionPrefs,
} from "@sergeant/nutrition-domain";

import { KitchenEquipmentSelect } from "../../../components/KitchenEquipmentSelect";

import {
  buildPrefsOutboxRow,
  computePrefsPatch,
  isEmptyPrefsPatch,
} from "../diff.prefsPatch.js";
import {
  diffNutritionDualWriteOps,
  type NutritionDualWriteState,
  type NutritionPrefsSnapshot,
} from "../diff.js";

const base: NutritionPrefsSnapshot = {
  prefsJson: JSON.stringify({
    dailyTargetKcal: 2100,
    waterGoalMl: 2000,
    mealTemplates: [{ id: "t1" }],
  }),
  activePantryId: "p1",
};

function state(prefs: NutritionPrefsSnapshot | null): NutritionDualWriteState {
  return {
    meals: [],
    pantries: [],
    prefs,
    recipes: [],
    waterLog: {},
    shoppingList: null,
  };
}

describe("computePrefsPatch (data-04)", () => {
  it("лише змінені верхні ключі", () => {
    const next = {
      ...base,
      prefsJson: JSON.stringify({
        dailyTargetKcal: 2100,
        waterGoalMl: 2500,
        mealTemplates: [{ id: "t1" }],
      }),
    };
    const patch = computePrefsPatch(base, next);
    expect(patch?.keys).toEqual({ waterGoalMl: 2500 });
    expect(patch?.activePantryChanged).toBe(false);
  });

  it("масив шаблонів, що змінився, їде цілком", () => {
    const next = {
      ...base,
      prefsJson: JSON.stringify({
        dailyTargetKcal: 2100,
        waterGoalMl: 2000,
        mealTemplates: [{ id: "t1" }, { id: "t2" }],
      }),
    };
    expect(computePrefsPatch(base, next)?.keys).toEqual({
      mealTemplates: [{ id: "t1" }, { id: "t2" }],
    });
  });

  it("техніка: зміна води на старому рядку не шле ключів техніки", () => {
    // `prev` СИРИЙ, як у проді (`peekNutritionDualWriteState` бере сирий
    // `cache.prefs` без нормалізації); нормалізований лише `next`.
    const old = { ...base, prefsJson: JSON.stringify({ waterGoalMl: 2000 }) };
    const nextRaw = { ...JSON.parse(old.prefsJson), waterGoalMl: 2500 };
    const next = {
      ...old,
      prefsJson: JSON.stringify(normalizeNutritionPrefs(nextRaw)),
    };
    const keys = computePrefsPatch(old, next)?.keys ?? {};
    expect(keys["waterGoalMl"]).toBe(2500);
    expect("kitchenEquipment" in keys).toBe(false);
    expect("kitchenEquipmentCustom" in keys).toBe(false);
  });

  it("техніка: старий рядок -> тап по чипу -> зміна води: другий патч без ключів техніки", () => {
    let latest: NutritionPrefs = normalizeNutritionPrefs({});
    function Harness({ initial }: { initial: NutritionPrefs }) {
      const [prefs, setPrefs] = useState(initial);
      useEffect(() => {
        latest = prefs;
      });
      return createElement(KitchenEquipmentSelect, { prefs, setPrefs });
    }
    // Рядок старший за фічу: ключів техніки в ньому немає.
    const row0 = { ...base, prefsJson: JSON.stringify({ waterGoalMl: 2000 }) };
    render(
      createElement(Harness, {
        initial: normalizeNutritionPrefs(JSON.parse(row0.prefsJson)),
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Кухонна техніка/ }));
    fireEvent.click(screen.getByRole("button", { name: "Аерогриль" }));
    // Запис prefs пише об'єкт стану як є (`persistNutritionPrefs`), сирим.
    const row1 = { ...base, prefsJson: JSON.stringify(latest) };
    const first = computePrefsPatch(row0, row1)?.keys ?? {};
    expect(first["kitchenEquipment"]).toEqual(["stove", "airfryer"]);
    expect(first["kitchenEquipmentCustom"]).toEqual([]);
    // Наступна зміна: стан знову з кешу (нормалізація), prev це СИРИЙ row1.
    const row2 = {
      ...base,
      prefsJson: JSON.stringify({
        ...normalizeNutritionPrefs(JSON.parse(row1.prefsJson)),
        waterGoalMl: 2500,
      }),
    };
    const second = computePrefsPatch(row1, row2)?.keys ?? {};
    expect(second["waterGoalMl"]).toBe(2500);
    expect("kitchenEquipment" in second).toBe(false);
    expect("kitchenEquipmentCustom" in second).toBe(false);
  });

  it("техніка: рядок зі старого UI лише з kitchenEquipment не дає kitchenEquipmentCustom у патчі", () => {
    const row1 = {
      ...base,
      prefsJson: JSON.stringify({
        waterGoalMl: 2000,
        kitchenEquipment: ["oven"],
      }),
    };
    const row2 = {
      ...base,
      prefsJson: JSON.stringify({
        ...normalizeNutritionPrefs(JSON.parse(row1.prefsJson)),
        waterGoalMl: 2500,
      }),
    };
    const keys = computePrefsPatch(row1, row2)?.keys ?? {};
    expect(keys["waterGoalMl"]).toBe(2500);
    expect("kitchenEquipment" in keys).toBe(false);
    expect("kitchenEquipmentCustom" in keys).toBe(false);
  });

  it("техніка: невідомий id (новіший клієнт) не потрапляє в патч при зміні води", () => {
    const row1 = {
      ...base,
      prefsJson: JSON.stringify({
        waterGoalMl: 2000,
        kitchenEquipment: ["oven", "wok"],
      }),
    };
    const row2 = {
      ...base,
      prefsJson: JSON.stringify({
        ...normalizeNutritionPrefs(JSON.parse(row1.prefsJson)),
        waterGoalMl: 2500,
      }),
    };
    const keys = computePrefsPatch(row1, row2)?.keys ?? {};
    expect(keys["waterGoalMl"]).toBe(2500);
    expect("kitchenEquipment" in keys).toBe(false);
    expect("kitchenEquipmentCustom" in keys).toBe(false);
  });

  it("техніка: зняття останнього приладу шле []", () => {
    const mk = (eq: string[]) => ({
      ...base,
      prefsJson: JSON.stringify(
        normalizeNutritionPrefs({ kitchenEquipment: eq }),
      ),
    });
    const keys = computePrefsPatch(mk(["oven"]), mk([]))?.keys ?? {};
    expect(keys["kitchenEquipment"]).toEqual([]);
  });

  describe("сирий prev: дефолти ключів, яких не було локально, не їдуть", () => {
    const rawPrev = (o: Record<string, unknown>) => ({
      ...base,
      prefsJson: JSON.stringify(o),
    });
    const normNext = (o: Record<string, unknown>) => ({
      ...base,
      prefsJson: JSON.stringify(normalizeNutritionPrefs(o)),
    });

    it("prev без kcal/шаблонів/води, зміна одного ключа -> лише він", () => {
      const prevObj = { goal: "balanced", servings: 1 };
      const keys =
        computePrefsPatch(
          rawPrev(prevObj),
          normNext({ ...prevObj, servings: 3 }),
        )?.keys ?? {};
      expect(keys).toEqual({ servings: 3 });
    });

    it("відсутній у prev ключ змінено на недефолтне -> ключ є", () => {
      const prevObj = { goal: "balanced" };
      const keys =
        computePrefsPatch(
          rawPrev(prevObj),
          normNext({ ...prevObj, dailyTargetKcal: 2100 }),
        )?.keys ?? {};
      // Нормалізація сама вимикає адаптивну ціль при заданій ручній: теж недефолт.
      expect(keys).toEqual({
        dailyTargetKcal: 2100,
        adaptiveGoalEnabled: false,
      });
    });

    it("ключ був у prev і став дефолтом -> ключ є (явне скидання)", () => {
      const prevObj = { waterGoalMl: 2500 };
      const keys =
        computePrefsPatch(
          rawPrev(prevObj),
          normNext({ ...prevObj, waterGoalMl: 2000 }),
        )?.keys ?? {};
      expect(keys).toEqual({ waterGoalMl: 2000 });
    });

    it("prev порожній обʼєкт, одна недефолтна зміна -> лише вона", () => {
      const keys =
        computePrefsPatch(rawPrev({}), normNext({ reminderHour: 8 }))?.keys ??
        {};
      expect(keys).toEqual({ reminderHour: 8 });
    });

    it("техніка: ключі, яких не було в prev, їдуть парою", () => {
      const keys =
        computePrefsPatch(
          rawPrev({}),
          normNext({ kitchenEquipment: ["oven"], kitchenEquipmentCustom: [] }),
        )?.keys ?? {};
      expect(keys["kitchenEquipment"]).toEqual(["oven"]);
      expect(keys["kitchenEquipmentCustom"]).toEqual([]);
    });
  });

  describe("сирий prev: порівняння з показаним (normalize(prev)), не з дефолтами", () => {
    const rawPrev = (o: Record<string, unknown>) => ({
      ...base,
      prefsJson: JSON.stringify(o),
    });
    const normNext = (o: Record<string, unknown>) => ({
      ...base,
      prefsJson: JSON.stringify(normalizeNutritionPrefs(o)),
    });

    it("блокер: ручна ціль без adaptiveGoalEnabled, вмикання автокалібрування -> ключ їде", () => {
      const prevObj = { dailyTargetKcal: 2100 };
      const shown = normalizeNutritionPrefs(prevObj);
      expect(shown.adaptiveGoalEnabled).toBe(false);
      const keys =
        computePrefsPatch(
          rawPrev(prevObj),
          normNext({
            ...prevObj,
            adaptiveGoalEnabled: true,
            adaptiveGoalLastUpdatedAt: null,
          }),
        )?.keys ?? {};
      expect(keys["adaptiveGoalEnabled"]).toBe(true);
      // `adaptiveGoalLastUpdatedAt: null` збігається з показаним: не їде.
      expect("adaptiveGoalLastUpdatedAt" in keys).toBe(false);
    });

    it("вимкнений-за-замовчуванням тумблер + зміна adaptiveGoalLastUpdatedAt -> обидва", () => {
      const prevObj = { dailyTargetKcal: 2100 };
      const keys =
        computePrefsPatch(
          rawPrev(prevObj),
          normNext({
            ...prevObj,
            adaptiveGoalEnabled: true,
            adaptiveGoalLastUpdatedAt: "2026-11-30T10:00:00.000Z",
          }),
        )?.keys ?? {};
      expect(keys).toEqual({
        adaptiveGoalEnabled: true,
        adaptiveGoalLastUpdatedAt: "2026-11-30T10:00:00.000Z",
      });
    });

    it("вмикання автокалібрування разом зі зміною цілі -> обидва ключі", () => {
      const prevObj = { dailyTargetKcal: 2100 };
      const keys =
        computePrefsPatch(
          rawPrev(prevObj),
          normNext({
            dailyTargetKcal: 2300,
            adaptiveGoalEnabled: true,
          }),
        )?.keys ?? {};
      expect(keys).toEqual({
        dailyTargetKcal: 2300,
        adaptiveGoalEnabled: true,
      });
    });

    it("блокер: сирий prev без цілі й adaptiveGoalEnabled, автокалібрування пише ціль -> патч несе і adaptiveGoalEnabled", () => {
      const prevObj = { waterGoalMl: 2000 };
      expect(normalizeNutritionPrefs(prevObj).adaptiveGoalEnabled).toBe(true);
      const keys =
        computePrefsPatch(
          rawPrev(prevObj),
          normNext({
            ...prevObj,
            dailyTargetKcal: 2250,
            adaptiveGoalEnabled: true,
          }),
        )?.keys ?? {};
      expect(keys["dailyTargetKcal"]).toBe(2250);
      expect(keys["adaptiveGoalEnabled"]).toBe(true);
    });

    it("ручна ціль при показаному true -> патч несе adaptiveGoalEnabled:false разом із ціллю", () => {
      const prevObj = { waterGoalMl: 2000 };
      const keys =
        computePrefsPatch(
          rawPrev(prevObj),
          normNext({ ...prevObj, dailyTargetKcal: 2400 }),
        )?.keys ?? {};
      expect(keys["dailyTargetKcal"]).toBe(2400);
      expect(keys["adaptiveGoalEnabled"]).toBe(false);
    });

    it("ручна ціль при показаному false (prev без adaptiveGoalEnabled) -> патч несе adaptiveGoalEnabled:false", () => {
      const prevObj = { dailyTargetKcal: 2100 };
      const keys =
        computePrefsPatch(rawPrev(prevObj), normNext({ dailyTargetKcal: 2300 }))
          ?.keys ?? {};
      expect(keys).toEqual({
        dailyTargetKcal: 2300,
        adaptiveGoalEnabled: false,
      });
    });

    it("prev без dailyTargetKcal, зміна іншого ключа -> adaptiveGoalEnabled немає", () => {
      const prevObj = { goal: "balanced" };
      const keys =
        computePrefsPatch(
          rawPrev(prevObj),
          normNext({ ...prevObj, waterGoalMl: 2500 }),
        )?.keys ?? {};
      expect(keys).toEqual({ waterGoalMl: 2500 });
      expect("adaptiveGoalEnabled" in keys).toBe(false);
    });

    it("property: патч = змінений відносно показаного/сирого, 200 пар", () => {
      const pool: Record<string, unknown[]> = {
        dailyTargetKcal: [1800, 2100],
        waterGoalMl: [1500, 2000, 2500],
        servings: [1, 2, 3],
        reminderHour: [8, 12, 20],
        adaptiveGoalEnabled: [true, false],
        goal: ["balanced", "cut"],
        timeMinutes: [25, 40],
      };
      const names = Object.keys(pool);
      let seed = 12345;
      const rnd = (n: number) => {
        seed = (seed * 1664525 + 1013904223) % 4294967296;
        return Math.floor((seed / 4294967296) * n);
      };
      const eq = (a: unknown, b: unknown) =>
        JSON.stringify(a) === JSON.stringify(b);
      for (let i = 0; i < 200; i += 1) {
        const prevObj: Record<string, unknown> = {};
        for (const nm of names) {
          if (rnd(2) === 1) {
            const vals = pool[nm]!;
            prevObj[nm] = vals[rnd(vals.length)];
          }
        }
        const k = names[rnd(names.length)]!;
        const vals = pool[k]!;
        const changed = vals[rnd(vals.length)];
        const nextRaw = { ...prevObj, [k]: changed };
        const shown = normalizeNutritionPrefs(prevObj) as unknown as Record<
          string,
          unknown
        >;
        const nextN = normalizeNutritionPrefs(nextRaw) as unknown as Record<
          string,
          unknown
        >;
        const patch = computePrefsPatch(rawPrev(prevObj), normNext(nextRaw));
        const pk = patch?.keys ?? {};
        if (!eq(shown[k], nextN[k])) expect(k in pk).toBe(true);
        for (const j of Object.keys(nextN)) {
          const ref = j in prevObj ? prevObj[j] : shown[j];
          // Залежний ключ (виводиться з ключа-джерела) їде разом із джерелом.
          const withSource =
            !(j in prevObj) &&
            Object.entries(NUTRITION_PREFS_DERIVED_KEYS).some(
              ([src, deps]) => deps.includes(j) && src in pk,
            );
          expect(j in pk, `i=${i} key=${j}`).toBe(
            !eq(ref, nextN[j]) || withSource,
          );
        }
      }
    });
  });

  it("без prev (перше створення) -> повна заміна", () => {
    expect(computePrefsPatch(null, base)).toBeUndefined();
  });

  it("зниклий ключ -> повна заміна (патч не видаляє)", () => {
    const next = { ...base, prefsJson: '{"waterGoalMl":2000}' };
    expect(computePrefsPatch(base, next)).toBeUndefined();
  });

  it("нерозбірний JSON -> повна заміна", () => {
    expect(
      computePrefsPatch({ ...base, prefsJson: "{oops" }, base),
    ).toBeUndefined();
  });

  it("порожній патч розпізнається", () => {
    const reordered = {
      ...base,
      prefsJson: JSON.stringify({
        mealTemplates: [{ id: "t1" }],
        waterGoalMl: 2000,
        dailyTargetKcal: 2100,
      }),
    };
    const patch = computePrefsPatch(base, reordered);
    expect(patch && isEmptyPrefsPatch(patch)).toBe(true);
  });

  it("вкладений обʼєкт з іншим порядком ключів не дає зайвого ключа", () => {
    const prev = {
      ...base,
      prefsJson: JSON.stringify({
        tpl: { a: 1, b: [1, 2] },
        waterGoalMl: 2000,
      }),
    };
    const sameShuffled = {
      ...base,
      prefsJson: JSON.stringify({
        tpl: { b: [1, 2], a: 1 },
        waterGoalMl: 2000,
      }),
    };
    const patch = computePrefsPatch(prev, sameShuffled);
    expect(patch && isEmptyPrefsPatch(patch)).toBe(true);
  });

  it("порядок елементів масиву важливий: перестановка = зміна", () => {
    const prev = {
      ...base,
      prefsJson: JSON.stringify({ tpl: { b: [1, 2] }, waterGoalMl: 2000 }),
    };
    const swapped = {
      ...base,
      prefsJson: JSON.stringify({ tpl: { b: [2, 1] }, waterGoalMl: 2000 }),
    };
    expect(computePrefsPatch(prev, swapped)?.keys).toEqual({
      tpl: { b: [2, 1] },
    });
  });
});

describe("buildPrefsOutboxRow", () => {
  it("без патча: старий формат без prefs_merge (зворотна сумісність)", () => {
    expect(buildPrefsOutboxRow("u1", base)).toEqual({
      user_id: "u1",
      prefs_json: base.prefsJson,
      active_pantry_id: "p1",
    });
  });

  it("патч: prefs_merge, active_pantry_id лише коли змінився", () => {
    const row = buildPrefsOutboxRow("u1", base, {
      keys: { waterGoalMl: 2500 },
      activePantryChanged: false,
    });
    expect(row).toEqual({
      user_id: "u1",
      prefs_json: '{"waterGoalMl":2500}',
      prefs_merge: true,
    });
    expect("active_pantry_id" in row).toBe(false);
    const row2 = buildPrefsOutboxRow(
      "u1",
      { ...base, activePantryId: null },
      { keys: {}, activePantryChanged: true },
    );
    expect(row2.active_pantry_id).toBeNull();
  });
});

describe("diff: prefs-upsert з патчем", () => {
  it("зміна одного ключа дає op з patch", () => {
    const next = { ...base, prefsJson: base.prefsJson.replace("2000", "3000") };
    const ops = diffNutritionDualWriteOps(state(base), state(next)).filter(
      (o) => o.kind === "prefs-upsert",
    );
    expect(ops).toEqual([
      {
        kind: "prefs-upsert",
        prefs: next,
        patch: { keys: { waterGoalMl: 3000 }, activePantryChanged: false },
      },
    ]);
  });

  it("лише переупорядкований JSON -> жодного op (порожній патч не шлемо)", () => {
    const next = {
      ...base,
      prefsJson: JSON.stringify({
        waterGoalMl: 2000,
        mealTemplates: [{ id: "t1" }],
        dailyTargetKcal: 2100,
      }),
    };
    expect(diffNutritionDualWriteOps(state(base), state(next))).toEqual([]);
  });

  it("null -> prefs: op без patch (повна заміна)", () => {
    const ops = diffNutritionDualWriteOps(state(null), state(base)).filter(
      (o) => o.kind === "prefs-upsert",
    );
    expect(ops).toEqual([{ kind: "prefs-upsert", prefs: base }]);
  });
});
