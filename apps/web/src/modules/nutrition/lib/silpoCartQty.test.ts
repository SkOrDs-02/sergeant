import { describe, expect, it } from "vitest";
import {
  formatCartLineQty,
  formatCartQty,
  normalizeQty,
  qtyStep,
  seedQty,
} from "./silpoCartQty";

const WEIGHTED = { weighted: true, step: 0.1, displayRatio: "100г" };
const PACK_400G = { weighted: false, step: 1, displayRatio: "400г" };

describe("seedQty", () => {
  it("ваговий: потреба зі списку в кілограми вгору до кроку", () => {
    expect(seedQty(WEIGHTED, "360 г", undefined)).toBe(0.4);
    expect(seedQty(WEIGHTED, "1.2 кг", undefined)).toBe(1.2);
    expect(seedQty(WEIGHTED, "300 г", undefined)).toBe(0.3);
  });

  it("ваговий без потреби або з немасовою потребою: пів кілограма", () => {
    expect(seedQty(WEIGHTED, undefined, undefined)).toBe(0.5);
    expect(seedQty(WEIGHTED, "2 шт", undefined)).toBe(0.5);
  });

  it("ваговий без кроку з каталогу: крок 100 г", () => {
    expect(seedQty({ weighted: true, step: null }, "250 г", undefined)).toBe(
      0.3,
    );
  });

  it("фасований: кількість упаковок за displayRatio того самого виміру", () => {
    expect(seedQty(PACK_400G, "1.2 кг", undefined)).toBe(3);
    expect(seedQty(PACK_400G, "360 г", undefined)).toBe(1);
    expect(seedQty(PACK_400G, "500 мл", undefined)).toBe(1);
  });

  it("старий API без `weighted`: упаковки не рахуємо, лишається 1", () => {
    expect(seedQty({ displayRatio: "100г" }, "1.2 кг", undefined)).toBe(1);
  });

  it("крок вагового поза (0; 1] кг не довіряємо: 100 г", () => {
    expect(qtyStep({ weighted: true, step: 100 })).toBe(0.1);
    expect(qtyStep({ weighted: true, step: 0.0001 })).toBe(0.1);
    expect(qtyStep({ weighted: true, step: 0.0011 })).toBe(0.1);
    expect(qtyStep({ weighted: true, step: 0.25 })).toBe(0.25);
    expect(qtyStep({ weighted: true, step: 0.5 })).toBe(0.5);
  });

  it("фасований: голе число зі списку це штуки, як і раніше", () => {
    expect(seedQty(PACK_400G, undefined, 2)).toBe(2);
    expect(seedQty(undefined, undefined, undefined)).toBe(1);
  });
});

describe("normalizeQty і крок", () => {
  it("ваговий крокує кроком каталогу і не падає нижче одного кроку", () => {
    expect(qtyStep(WEIGHTED)).toBe(0.1);
    expect(normalizeQty(WEIGHTED, 0.30000000000000004)).toBe(0.3);
    expect(normalizeQty(WEIGHTED, 0)).toBe(0.1);
  });

  it("фасований: цілі штуки від 1", () => {
    expect(qtyStep(PACK_400G)).toBe(1);
    expect(normalizeQty(PACK_400G, 2.4)).toBe(2);
    expect(normalizeQty(PACK_400G, 0)).toBe(1);
  });
});

describe("formatCartQty", () => {
  it("ваговий у кг з комою, фасований числом", () => {
    expect(formatCartQty(WEIGHTED, 0.4)).toBe("0,4 кг");
    expect(formatCartQty(PACK_400G, 3)).toBe("3");
  });
});

describe("formatCartLineQty", () => {
  it("прибирає float-хвіст і пише кому", () => {
    expect(formatCartLineQty(0.30000000000000004)).toBe("0,3");
    expect(formatCartLineQty(2)).toBe("2");
  });
});
