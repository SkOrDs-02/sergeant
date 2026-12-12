// @vitest-environment jsdom
/**
 * `apply_receipt_to_pantry` і `list_finyk_items kind=receipts`: чек тягнеться
 * за id, їстівне лягає в комору, повторне застосування відмовляє.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  getReceipt: vi.fn(),
  markApplied: vi.fn(() => Promise.resolve({})),
  persistPantries: vi.fn(() => true),
  persistShoppingList: vi.fn(() => true),
}));

vi.mock("../../../shared/api", () => ({
  apiClient: {
    finyk: {
      getReceipt: h.getReceipt,
      markReceiptPantryApplied: h.markApplied,
    },
  },
}));
vi.mock("../../../modules/nutrition/lib/nutritionStorage", () => ({
  loadPantries: () => [{ id: "home", name: "Комора", items: [], text: "" }],
  loadActivePantryId: () => "home",
  persistPantries: h.persistPantries,
  appendNutritionPantryEvent: vi.fn(),
}));
vi.mock("../../../modules/nutrition/lib/shoppingListStorage", () => ({
  loadShoppingList: () => ({
    categories: [
      {
        name: "Молочне",
        items: [
          { id: "s1", name: "Молоко", quantity: "", note: "", checked: false },
        ],
      },
    ],
  }),
  persistShoppingList: h.persistShoppingList,
}));

import { applyReceiptToPantryChat } from "./receiptPantryAction";
import { listFinykItems } from "./finykActions/items";
import { writeReceiptLink } from "../../../modules/finyk/lib/receiptLinks";
import { isReceiptPantryApplied } from "../../../modules/nutrition/lib/receiptPantry";

const receipt = {
  id: 21,
  store: "Сільпо",
  purchasedAt: "2026-12-03T10:00:00Z",
  items: [
    {
      id: 1,
      receiptId: 21,
      position: 0,
      name: "Молоко Яготинське 2,6% 900г",
      qty: 1,
      priceKopiykas: 5000,
      sumKopiykas: 5000,
    },
    {
      id: 2,
      receiptId: 21,
      position: 1,
      name: "Пральний порошок Persil",
      qty: 1,
      priceKopiykas: 20000,
      sumKopiykas: 20000,
    },
  ],
};

const act = (id: unknown) =>
  applyReceiptToPantryChat({
    name: "apply_receipt_to_pantry",
    input: { receipt_id: id as number },
  });

beforeEach(() => {
  localStorage.clear();
  h.getReceipt.mockReset();
  h.getReceipt.mockResolvedValue({ receipt });
  h.persistPantries.mockClear();
  h.persistShoppingList.mockClear();
  h.markApplied.mockClear();
});

describe("apply_receipt_to_pantry", () => {
  it("кладе їстівне, закреслює збіг і перелічує результат", async () => {
    const out = await act(21);
    expect(typeof out).toBe("string");
    expect(out).toContain("Додано в комору з чека «Сільпо» (1)");
    expect(out).toContain("Закреслено в списку покупок: Молоко");
    expect(isReceiptPantryApplied(21)).toBe(true);
    expect(h.persistPantries).toHaveBeenCalledTimes(1);
  });

  it("повторне застосування відмовляє і нічого не пише", async () => {
    await act(21);
    h.persistPantries.mockClear();
    h.getReceipt.mockClear();
    const out = await act(21);
    expect(out).toContain("уже додано в комору");
    expect(h.getReceipt).not.toHaveBeenCalled();
    expect(h.persistPantries).not.toHaveBeenCalled();
  });

  it("після запису ставить серверну позначку", async () => {
    await act(21);
    expect(h.markApplied).toHaveBeenCalledWith(21);
  });

  it("чек, застосований на іншому пристрої, вдруге не кладе", async () => {
    h.getReceipt.mockResolvedValueOnce({
      receipt: { ...receipt, pantryAppliedAt: "2026-12-05T10:00:00.000Z" },
    });
    const out = await act(21);
    expect(out).toContain("з іншого пристрою");
    expect(h.persistPantries).not.toHaveBeenCalled();
    expect(h.markApplied).not.toHaveBeenCalled();
  });

  it("некоректний id і недоступний чек - чесні відповіді", async () => {
    expect(await act("abc")).toContain("Потрібен receipt_id");
    h.getReceipt.mockRejectedValueOnce(new Error("404"));
    expect(await act(99)).toContain("Не вдалося отримати чек");
    expect(h.persistPantries).not.toHaveBeenCalled();
  });
});

describe("list_finyk_items kind=receipts", () => {
  it("віддає id чеків і позначку «уже в коморі»", async () => {
    writeReceiptLink("tx_a", 21);
    writeReceiptLink("tx_b", 22);
    await act(21);
    const out = listFinykItems({
      name: "list_finyk_items",
      input: { kind: "receipts" },
    });
    expect(String(out)).toContain("чек id:22");
    expect(String(out)).toMatch(/чек id:21[^;]*уже в коморі/);
    expect(String(out)).toContain("apply_receipt_to_pantry");
  });

  it("порожньо, коли чеків на пристрої немає", () => {
    expect(
      String(
        listFinykItems({
          name: "list_finyk_items",
          input: { kind: "receipts" },
        }),
      ),
    ).toContain("немає");
  });
});
