import { describe, expect, it } from "vitest";
import {
  dayMealEquipment,
  equipmentLine,
  readEquipment,
  weekMealEquipment,
} from "./equipmentDisplay";

const NB = "\u202F";

describe("readEquipment", () => {
  it("підпис приладу зі списку бере таблиця домену, а не label", () => {
    const v = readEquipment({
      id: "airfryer",
      label: null,
      missing: false,
      mode: null,
      temperatureC: 180,
      minutes: 15,
    });
    expect(v?.label).toBe("Аерогриль");
    expect(v?.missingLabel).toBe("Потрібен аерогриль");
    expect(v?.missing).toBe(false);
  });

  it("свій прилад: назва з label, попередження «Потрібно: …»", () => {
    const v = readEquipment({ id: "other", label: " Казан ", missing: true });
    expect(v).toMatchObject({
      label: "Казан",
      missing: true,
      missingLabel: "Потрібно: Казан",
    });
  });

  it.each([
    null,
    undefined,
    "oven",
    [],
    {},
    { id: "toaster_oven" },
    { id: "other", label: "  " },
    { id: "other" },
  ])("сміття %j дає null", (raw) => {
    expect(readEquipment(raw)).toBeNull();
  });

  it("межі як на сервері: поза межами частина пропускається", () => {
    const v = readEquipment({
      id: "oven",
      mode: "я".repeat(61),
      temperatureC: 500,
      minutes: 0,
    });
    expect(v).toMatchObject({ mode: null, temperatureC: null, minutes: null });
    const edge = readEquipment({
      id: "oven",
      mode: "я".repeat(60),
      temperatureC: 30,
      minutes: 600,
    });
    expect(edge).toMatchObject({ temperatureC: 30, minutes: 600 });
    expect(edge?.mode).toHaveLength(60);
    expect(readEquipment({ id: "other", label: "я".repeat(41) })).toBeNull();
    expect(
      readEquipment({ id: "other", label: "я".repeat(40) }),
    ).not.toBeNull();
  });

  it("missing лише при строгому true", () => {
    expect(readEquipment({ id: "oven", missing: "true" })?.missing).toBe(false);
    expect(readEquipment({ id: "oven", missing: true })?.missing).toBe(true);
  });
});

describe("equipmentLine", () => {
  const view = (extra: Record<string, unknown>) =>
    readEquipment({ id: "airfryer", missing: false, ...extra })!;

  it("повний рядок: прилад · режим · температура · час", () => {
    expect(
      equipmentLine(
        view({ mode: "Запікання", temperatureC: 180, minutes: 15 }),
      ),
    ).toBe(`Аерогриль · Запікання · 180${NB}°C · 15${NB}хв`);
  });

  it("відсутні частини пропускаються разом із роздільником", () => {
    expect(equipmentLine(view({ temperatureC: 180, minutes: 15 }))).toBe(
      `Аерогриль · 180${NB}°C · 15${NB}хв`,
    );
    expect(equipmentLine(view({ minutes: 15 }))).toBe(`Аерогриль · 15${NB}хв`);
    expect(equipmentLine(view({ temperatureC: 180 }))).toBe(
      `Аерогриль · 180${NB}°C`,
    );
  });

  it("лише прилад: рядка немає, його каже чип", () => {
    expect(equipmentLine(view({}))).toBeNull();
  });
});

describe("страви планів", () => {
  it("денний план: equipment страви", () => {
    expect(
      dayMealEquipment({ equipment: { id: "oven", missing: true } }),
    ).toMatchObject({ label: "Духовка", missing: true });
    expect(dayMealEquipment({ name: "Салат", equipment: null })).toBeNull();
    expect(dayMealEquipment(undefined)).toBeNull();
  });

  it("тижневий план: mealEquipment за індексом", () => {
    const day = {
      meals: ["a", "b"],
      mealEquipment: [null, { id: "blender", label: null, missing: false }],
    };
    expect(weekMealEquipment(day, 0)).toBeNull();
    expect(weekMealEquipment(day, 1)?.label).toBe("Блендер");
  });

  it("довжини розійшлись: чипів немає, а не зсув на сусідні страви", () => {
    const day = {
      meals: ["a", "b", "c"],
      mealEquipment: [{ id: "oven", missing: false }],
    };
    expect(weekMealEquipment(day, 0)).toBeNull();
    expect(weekMealEquipment({ meals: ["a"] }, 0)).toBeNull();
    expect(weekMealEquipment({ mealEquipment: [] }, 0)).toBeNull();
  });
});

describe("readEquipment: missing за поточною технікою", () => {
  const stale = { id: "oven", missing: true };
  it("збережене missing перераховується: духовку з'явилась -> без попередження", () => {
    expect(readEquipment(stale, { kitchenEquipment: ["oven"] })?.missing).toBe(
      false,
    );
  });
  it("збережене false, а духовку зняли -> попередження", () => {
    expect(
      readEquipment(
        { id: "oven", missing: false },
        { kitchenEquipment: ["stove"] },
      )?.missing,
    ).toBe(true);
  });
  it("порожня поточна техніка: попереджень немає", () => {
    expect(readEquipment(stale, {})?.missing).toBe(false);
    expect(
      readEquipment(stale, { kitchenEquipment: [], kitchenEquipmentCustom: [] })
        ?.missing,
    ).toBe(false);
  });
  it("свій прилад: порівняння за назвою без регістру", () => {
    const raw = { id: "other", label: "Казан", missing: true };
    expect(
      readEquipment(raw, { kitchenEquipmentCustom: ["казан"] })?.missing,
    ).toBe(false);
    expect(readEquipment(raw, { kitchenEquipment: ["stove"] })?.missing).toBe(
      true,
    );
  });
  it("без current береться збережене поле", () => {
    expect(readEquipment(stale)?.missing).toBe(true);
  });
  it("day/week читачі передають поточну техніку", () => {
    const cur = { kitchenEquipment: ["oven"] };
    expect(dayMealEquipment({ equipment: stale }, cur)?.missing).toBe(false);
    expect(
      weekMealEquipment({ meals: ["a"], mealEquipment: [stale] }, 0, cur)
        ?.missing,
    ).toBe(false);
  });
});
