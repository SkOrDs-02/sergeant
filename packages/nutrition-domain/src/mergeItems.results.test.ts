import { describe, expect, it } from "vitest";
import { mergeItemsDetailed } from "./mergeItems.js";
import { mergeItemsIntoPlacesDetailed } from "./pantryPlacement.js";

const row = (id: string, name: string, qty: number, unit: string) => ({
  id,
  name,
  qty,
  unit,
  notes: null,
});

describe("mergeItemsDetailed: результат по кожній вхідній позиції", () => {
  it("пропускає позицію без назви й зберігає індекс наступної покупки", () => {
    const existing = row("rice", "Рис", 500, "г");
    const result = mergeItemsDetailed(
      [existing],
      [row("blank", "  ", 200, "г"), row("rice-receipt", "Рис", 100, "г")],
    );

    expect(result.items).toEqual([{ ...existing, qty: 600 }]);
    expect(result.results).toEqual([
      {
        inputIndex: 0,
        outcome: "noop",
        rowId: null,
        addedInRowUnit: null,
        rowUnit: null,
      },
      {
        inputIndex: 1,
        outcome: "merged",
        rowId: "rice",
        addedInRowUnit: 100,
        rowUnit: "г",
      },
    ]);
  });

  it("пакет «2 шт» + «300 г» при X шт і Y г: кожна лягає у свій рядок", () => {
    const r = mergeItemsDetailed(
      [row("X", "помідор", 4, "шт"), row("Y", "помідор", 500, "г")],
      [
        { name: "помідор", qty: 2, unit: "шт", notes: null },
        { name: "помідор", qty: 300, unit: "г", notes: null },
      ],
    );
    expect(r.items.map((i) => [i.id, i.qty, i.unit])).toEqual([
      ["X", 6, "шт"],
      ["Y", 800, "г"],
    ]);
    expect(r.results).toMatchObject([
      {
        inputIndex: 0,
        outcome: "merged",
        rowId: "X",
        addedInRowUnit: 2,
        rowUnit: "шт",
      },
      {
        inputIndex: 1,
        outcome: "merged",
        rowId: "Y",
        addedInRowUnit: 300,
        rowUnit: "г",
      },
    ]);
  });

  it("«1 кг» + «300 г»: merged, додано 0.3 у «кг»", () => {
    const r = mergeItemsDetailed(
      [row("G", "гречка", 1, "кг")],
      [{ name: "гречка", qty: 300, unit: "г", notes: null }],
    );
    expect(r.items[0]).toMatchObject({ qty: 1.3, unit: "кг" });
    expect(r.results[0]).toMatchObject({
      outcome: "merged",
      rowId: "G",
      addedInRowUnit: 0.3,
      rowUnit: "кг",
    });
  });

  it("нова назва — created з id вхідної позиції; несумісний вимір — separate", () => {
    const r = mergeItemsDetailed(
      [row("X", "помідор", 4, "шт")],
      [
        { id: "N1", name: "огірок", qty: 3, unit: "шт", notes: null },
        { id: "N2", name: "помідор", qty: 2100, unit: "г", notes: null },
      ],
    );
    expect(r.results).toMatchObject([
      { outcome: "created", rowId: "N1", addedInRowUnit: 3, rowUnit: "шт" },
      { outcome: "separate", rowId: "N2", addedInRowUnit: 2100, rowUnit: "г" },
    ]);
  });

  it("зберігає чек в окремій позиції обʼєму поруч із масою й не дублює покупку", () => {
    const weighed = row("kvass-weight", "Квас", 900, "г");
    const source = {
      name: "Квас 900 мл",
      qty: 900,
      unit: "мл",
      addedAt: "2026-12-28",
    };
    const receipt = {
      ...row("kvass-volume", "Квас", 0.9, "л"),
      sources: [source],
    };

    const first = mergeItemsDetailed([weighed], [receipt]);
    const repeated = mergeItemsDetailed(first.items, [receipt]);

    expect(first.dropped).toEqual([]);
    expect(first.items).toEqual([
      weighed,
      { ...receipt, qty: 900, unit: "мл" },
    ]);
    expect(first.results).toEqual([
      {
        inputIndex: 0,
        outcome: "separate",
        rowId: "kvass-volume",
        addedInRowUnit: 900,
        rowUnit: "мл",
      },
    ]);
    expect(repeated.items).toEqual(first.items);
    expect(repeated.results[0]).toMatchObject({
      outcome: "noop",
      rowId: "kvass-volume",
    });
  });

  it("дубль покупки з чека (dedupe) — noop; гола назва поверх наявної — noop", () => {
    const src = {
      id: "r1",
      qty: 500,
      unit: "г",
      price: null,
      brand: null,
      purchasedAt: null,
    } as never;
    const first = mergeItemsDetailed(
      [],
      [{ name: "сир", qty: 500, unit: "г", notes: null, sources: [src] }],
    );
    const again = mergeItemsDetailed(first.items, [
      { name: "сир", qty: 500, unit: "г", notes: null, sources: [src] },
      { name: "сир", qty: null, unit: null, notes: null },
    ]);
    expect(again.results.map((x) => x.outcome)).toEqual(["noop", "noop"]);
    expect(again.items[0]!.qty).toBe(500);
  });

  it.each([
    [900, "мл"],
    [0.9, "л"],
  ])(
    "зберігає перший чек для позиції без кількості (%s %s) і не додає його вдруге",
    (qty, unit) => {
      const source = {
        name: "Молоко Яготинське 900 мл",
        qty: 900,
        unit: "мл",
        addedAt: "2026-12-27",
        packGrams: 927,
      };
      const old = {
        id: "M",
        name: "Молоко",
        qty: null,
        unit: null,
        notes: "Для кави",
      };
      const receipt = {
        id: "R",
        name: "Молоко",
        qty,
        unit,
        notes: null,
        sources: [source],
      };

      const first = mergeItemsDetailed([old], [receipt]);
      const repeated = mergeItemsDetailed(first.items, [receipt]);

      expect(repeated.items.map((item) => item.qty)).toEqual([900]);
      expect(first.items).toEqual([
        { ...old, qty: 900, unit: "мл", sources: [source] },
      ]);
      expect(first.results).toEqual([
        {
          inputIndex: 0,
          outcome: "merged",
          rowId: "M",
          addedInRowUnit: 900,
          rowUnit: "мл",
        },
      ]);
      expect(repeated.items).toEqual(first.items);
      expect(repeated.results).toMatchObject([
        { outcome: "noop", rowId: "M", addedInRowUnit: null },
      ]);
    },
  );

  it("dropped: кількість не злилась (уп проти г)", () => {
    const r = mergeItemsDetailed(
      [row("K", "кава", 2, "уп")],
      [{ id: "D", name: "кава", qty: 3, unit: "г", notes: null }],
    );
    expect(r.dropped).toHaveLength(1);
    expect(r.results[0]).toMatchObject({ outcome: "dropped", rowId: "D" });
  });
});

describe("mergeItemsIntoPlacesDetailed: results у порядку входу з pantryId", () => {
  it("збирає результати з кількох місць у порядку вхідних позицій", () => {
    const pantries = [
      {
        id: "home",
        name: "Дім",
        items: [row("X", "помідор", 4, "шт")],
        text: "",
      },
      { id: "fridge", name: "Холодильник", items: [], text: "" },
    ] as never;
    const r = mergeItemsIntoPlacesDetailed(
      pantries,
      [
        { id: "M", name: "молоко", qty: 1, unit: "л", notes: null },
        { name: "помідор", qty: 2, unit: "шт", notes: null },
      ],
      (n) => (String(n) === "молоко" ? "fridge" : "home"),
    );
    expect(r.results).toMatchObject([
      { inputIndex: 0, outcome: "created", rowId: "M", pantryId: "fridge" },
      {
        inputIndex: 1,
        outcome: "merged",
        rowId: "X",
        pantryId: "home",
        addedInRowUnit: 2,
      },
    ]);
  });
});
