// @vitest-environment jsdom
/**
 * `useSilpoPantryReplenish` — покриває три речі, які спека вважає
 * критичними (silpo-mcp-integration.md § «Комора — через готовий
 * ledger»):
 *  1. зіставлення позицій чека з коморою за `canonicalFoodKey`
 *     (norm-збіг → `matchedName`, нерозпізнане → `matchedName: null`
 *     = «нова позиція»);
 *  2. дефолтні чекбокси: їстівне (`groceries`) — увімкнено, не-groceries
 *     (побутова хімія/аптека) — вимкнено;
 *  3. `confirm()` пише через ІСНУЮЧИЙ `upsertItem` — нічого мовчки.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import type { SilpoReceiptDetailDto } from "@shared/api";

const receiptsMock = vi.fn();
const receiptDetailMock = vi.fn();
const pantryClaimMock = vi.fn();
const pantryReleaseMock = vi.fn();
const recordSkipsMock = vi.fn();
let skippedKeys: ReadonlySet<string> = new Set();

vi.mock("@finyk/hooks/useSilpoReceipts", () => ({
  useSilpoReceipts: (...args: unknown[]) => receiptsMock(...args),
  useSilpoReceiptDetail: (...args: unknown[]) => receiptDetailMock(...args),
  usePantryClaim: () => ({ claim: pantryClaimMock, isPending: false }),
  usePantryRelease: () => ({ release: pantryReleaseMock }),
  usePantrySkips: () => skippedKeys,
  useRecordPantrySkips: () => recordSkipsMock,
}));

import { useSilpoPantryReplenish } from "./useSilpoPantryReplenish";
import { pantryProductKey } from "../lib/silpoReplenish";
import type { SilpoPantryOffer } from "./useSilpoPantryOffers";

const RECEIPT_SUMMARY = {
  receiptId: "rcpt-1",
  purchasedAt: "2026-08-17T10:00:00.000Z",
  storeId: "store-1",
  channel: "offline" as const,
  paymentHint: "card",
  totalKop: 100000,
  transactionId: null,
  pantryClaimedCount: 0,
  pantryAutoDeclined: false,
};

function detailWithItems(
  items: SilpoReceiptDetailDto["items"],
): SilpoReceiptDetailDto {
  return { ...RECEIPT_SUMMARY, items };
}

function GROCERY(
  id: number,
  name: string,
): SilpoReceiptDetailDto["items"][number] {
  return {
    id,
    name,
    qty: 1,
    unit: "шт",
    priceKop: 3000,
    categorySlug: null,
    barcode: null,
    pantryClaimedAt: null,
  };
}

function mockReceipts(receipts: (typeof RECEIPT_SUMMARY)[]) {
  receiptsMock.mockReturnValue({
    receipts,
    isLoading: false,
  });
}

function mockDetail(detail: SilpoReceiptDetailDto | null, isLoading = false) {
  receiptDetailMock.mockReturnValue({ data: detail, isLoading });
}

describe("useSilpoPantryReplenish", () => {
  beforeEach(() => {
    receiptsMock.mockReset();
    receiptDetailMock.mockReset();
    pantryClaimMock.mockReset();
    pantryReleaseMock.mockReset().mockResolvedValue(undefined);
    recordSkipsMock.mockReset().mockResolvedValue(undefined);
    skippedKeys = new Set();
    // Дефолт: сервер бронює РІВНО те, що запросили - тести, які цікавляться
    // частковим бронюванням, перевизначають це самі.
    pantryClaimMock.mockImplementation(
      (_receiptId: string, itemIds: number[]) => Promise.resolve(itemIds),
    );
    mockReceipts([]);
    mockDetail(null);
  });

  it("defaults to the freshest (first) receipt when nothing is selected yet", () => {
    mockReceipts([RECEIPT_SUMMARY]);
    mockDetail(detailWithItems([]));

    const { result } = renderHook(() =>
      useSilpoPantryReplenish({
        enabled: true,
        pantryItems: [],
        upsertItem: vi.fn(),
      }),
    );

    expect(result.current.selectedReceiptId).toBe("rcpt-1");
  });

  it("matches a receipt item to an existing pantry item via canonicalFoodKey", () => {
    mockReceipts([RECEIPT_SUMMARY]);
    mockDetail(
      detailWithItems([
        {
          id: 1,
          name: "молоко яготинське 900г",
          qty: 1,
          unit: "шт",
          priceKop: 4500,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: null,
        },
      ]),
    );

    const { result } = renderHook(() =>
      useSilpoPantryReplenish({
        enabled: true,
        pantryItems: [{ name: "Молоко Яготинське 900г" }],
        upsertItem: vi.fn(),
      }),
    );

    expect(result.current.rows).toHaveLength(1);
    expect(result.current.rows[0]?.matchedName).toBe("Молоко Яготинське 900г");
  });

  it("marks an unrecognized item as a new position (matchedName: null)", () => {
    mockReceipts([RECEIPT_SUMMARY]);
    mockDetail(
      detailWithItems([
        {
          id: 2,
          name: "Авокадо Хаас",
          qty: 2,
          unit: "шт",
          priceKop: 8000,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: null,
        },
      ]),
    );

    const { result } = renderHook(() =>
      useSilpoPantryReplenish({
        enabled: true,
        pantryItems: [{ name: "Молоко" }],
        upsertItem: vi.fn(),
      }),
    );

    expect(result.current.rows[0]?.matchedName).toBeNull();
  });

  it("defaults edible (groceries) items to checked, non-groceries to unchecked", () => {
    mockReceipts([RECEIPT_SUMMARY]);
    mockDetail(
      detailWithItems([
        {
          id: 1,
          name: "Курка гомілка",
          qty: 1,
          unit: "кг",
          priceKop: 12000,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: null,
        },
        {
          id: 2,
          name: "Пральний порошок Persil 2.4кг",
          qty: 1,
          unit: "шт",
          priceKop: 30000,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: null,
        },
        {
          id: 3,
          name: "Зубна паста Sensodyne 75мл",
          qty: 1,
          unit: "шт",
          priceKop: 15000,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: null,
        },
      ]),
    );

    const { result } = renderHook(() =>
      useSilpoPantryReplenish({
        enabled: true,
        pantryItems: [],
        upsertItem: vi.fn(),
      }),
    );

    const byId = new Map(result.current.rows.map((r) => [r.item.id, r]));
    expect(byId.get(1)?.checked).toBe(true); // "Курка" → groceries → on
    expect(byId.get(2)?.checked).toBe(false); // "Пральний порошок" → shopping → off
    expect(byId.get(3)?.checked).toBe(false); // "Зубна паста" → health → off
    expect(result.current.checkedCount).toBe(1);

    /**
     * Іконка харчової категорії — сенс саме в РІЗНИЦІ між сусідніми
     * рядками: чек це різнорідний кошик, і якір потрібен, щоб його
     * сканувати. Якби всі рядки діставали одну іконку, вона була б
     * декоративним полем, а не інформацією.
     *
     * Для НЕпродуктів іконка нейтральна навмисно: `categorizeFood`
     * навчений на їжі й на чужому ловиться на словах — «Зубна паста»
     * дає «Соуси та пасти». Здогадка біля зубної пасти виглядала б
     * упевнено і була б хибною.
     */
    expect(byId.get(1)?.foodIconName).toBe("drumstick");
    expect(byId.get(2)?.foodIconName).toBe("package");
    expect(byId.get(3)?.foodIconName).toBe("package");
  });

  // Спека silpo-pantry-auto-import.md § Рішення дизайну, «Вигляд позначки»:
  // позиція з `pantryClaimedAt != null` за замовчуванням БЕЗ галочки, навіть
  // коли вона groceries (яка інакше мала б дефолт "увімкнено").
  it("рядок із pantryClaimedAt не пуст - за замовчуванням без галочки, навіть groceries", () => {
    mockReceipts([RECEIPT_SUMMARY]);
    mockDetail(
      detailWithItems([
        {
          id: 1,
          name: "Курка гомілка",
          qty: 1,
          unit: "кг",
          priceKop: 12000,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: "2026-09-25T10:00:00.000Z",
        },
      ]),
    );

    const { result } = renderHook(() =>
      useSilpoPantryReplenish({
        enabled: true,
        pantryItems: [],
        upsertItem: vi.fn(),
      }),
    );

    expect(result.current.rows[0]?.checked).toBe(false);
  });

  // Другий пристрій: сервер повертає порожній `claimedItemIds` (позиції вже
  // заброньовані першим), тож `confirm()` нічого не пише.
  it("confirm() нічого не пише, коли сервер не заброньував жодної позиції", async () => {
    mockReceipts([RECEIPT_SUMMARY]);
    mockDetail(
      detailWithItems([
        {
          id: 1,
          name: "Хліб",
          qty: 1,
          unit: "шт",
          priceKop: 3000,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: null,
        },
      ]),
    );
    pantryClaimMock.mockResolvedValue([]);
    const upsertItem = vi.fn();

    const { result } = renderHook(() =>
      useSilpoPantryReplenish({ enabled: true, pantryItems: [], upsertItem }),
    );

    let added = -1;
    await act(async () => {
      added = await result.current.confirm();
    });

    expect(added).toBe(0);
    expect(upsertItem).not.toHaveBeenCalled();
    expect(pantryClaimMock).toHaveBeenCalledWith("rcpt-1", [1], "manual");
  });

  it("сусідні продуктові рядки дістають РІЗНІ іконки", async () => {
    mockReceipts([RECEIPT_SUMMARY]);
    mockDetail(
      detailWithItems([
        {
          id: 1,
          name: "Молоко Яготинське 900г",
          qty: 1,
          unit: "шт",
          priceKop: 4000,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: null,
        },
        {
          id: 2,
          name: "Авокадо Хаас",
          qty: 2,
          unit: "шт",
          priceKop: 6000,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: null,
        },
        {
          id: 3,
          name: "Хліб",
          qty: 1,
          unit: "шт",
          priceKop: 2500,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: null,
        },
      ]),
    );

    const { result } = renderHook(() =>
      useSilpoPantryReplenish({
        enabled: true,
        pantryItems: [],
        upsertItem: vi.fn(),
      }),
    );

    await waitFor(() => expect(result.current.rows).toHaveLength(3));
    const icons = result.current.rows.map((r) => r.foodIconName);
    // Саме три РІЗНІ: якщо колись усі зведуться до однієї, іконка
    // перестане нести інформацію — і цей тест має про це сказати.
    expect(new Set(icons).size).toBe(3);
    expect(icons).not.toContain("package");
  });

  it("toggleItem flips a single row without touching the others", () => {
    mockReceipts([RECEIPT_SUMMARY]);
    mockDetail(
      detailWithItems([
        {
          id: 1,
          name: "Хліб",
          qty: 1,
          unit: "шт",
          priceKop: 3000,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: null,
        },
        {
          id: 2,
          name: "Корм для котів Whiskas",
          qty: 1,
          unit: "шт",
          priceKop: 9000,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: null,
        },
      ]),
    );

    const { result } = renderHook(() =>
      useSilpoPantryReplenish({
        enabled: true,
        pantryItems: [],
        upsertItem: vi.fn(),
      }),
    );

    act(() => result.current.toggleItem(2));
    const byId = new Map(result.current.rows.map((r) => [r.item.id, r]));
    expect(byId.get(1)?.checked).toBe(true);
    expect(byId.get(2)?.checked).toBe(true);

    // Другий toggle повертає до дефолту — поточне значення обчислюється
    // всередині updater-а (не приходить stale-аргументом із рендера).
    act(() => result.current.toggleItem(2));
    const byIdAfter = new Map(result.current.rows.map((r) => [r.item.id, r]));
    expect(byIdAfter.get(2)?.checked).toBe(false);

    // Той самий інваріант для дефолтно-увімкненого (groceries) рядка, ще
    // не присутнього в `checkedState`: перший toggle одразу вимикає.
    act(() => result.current.toggleItem(1));
    const byIdGroceries = new Map(
      result.current.rows.map((r) => [r.item.id, r]),
    );
    expect(byIdGroceries.get(1)?.checked).toBe(false);
  });

  it("confirm() writes checked items through the existing upsertItem mechanism, unchecked items are skipped", async () => {
    mockReceipts([RECEIPT_SUMMARY]);
    mockDetail(
      detailWithItems([
        {
          id: 1,
          name: "Хліб",
          qty: 1,
          unit: "шт",
          priceKop: 3000,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: null,
        },
        {
          id: 2,
          name: "Пральний порошок Persil",
          qty: 1,
          unit: "шт",
          priceKop: 30000,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: null,
        },
      ]),
    );
    const upsertItem = vi.fn();

    const { result } = renderHook(() =>
      useSilpoPantryReplenish({
        enabled: true,
        pantryItems: [],
        upsertItem,
      }),
    );

    let added = 0;
    await act(async () => {
      added = await result.current.confirm();
    });

    expect(added).toBe(1);
    expect(upsertItem).toHaveBeenCalledTimes(1);
    // Повна назва покупки не зникає разом із родовою назвою — вона їде
    // варіантом, а кількість зводиться до базової одиниці.
    expect(upsertItem).toHaveBeenCalledWith([
      {
        name: "Хліб",
        qty: 1,
        unit: "шт",
        notes: null,
        sources: [
          {
            name: "Хліб",
            qty: 1,
            unit: "шт",
            addedAt: expect.any(String) as unknown as string,
            // Одна штука: множення фасування не відбувалось, показувати
            // «× N» у розкладі позиції нема чого.
            packCount: null,
            // «шт» — не масштабована одиниця, `receiptQtyToGrams` мовчить.
            packGrams: null,
          },
        ],
      },
    ]);
  });

  // Звіт власника 2026-08-31: дві банки Red Bull 0,25 л із чека лягли в
  // розклад позиції як одна «500 мл» — пляшка, якої він не купував. Сума
  // лишається добутком (інваріант «сума варіантів = кількість позиції»),
  // але кількість штук їде поруч, щоб покупку можна було впізнати.
  it("запамʼятовує кількість штук у фасуванні: 2 × 0,25 л, не «пляшка 500 мл»", async () => {
    mockReceipts([RECEIPT_SUMMARY]);
    mockDetail(
      detailWithItems([
        {
          id: 1,
          name: "Напій енергетичний Red Bull",
          qty: 2,
          unit: "0,25л",
          priceKop: 8000,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: null,
        },
      ]),
    );
    const upsertItem = vi.fn();
    const { result } = renderHook(() =>
      useSilpoPantryReplenish({ enabled: true, pantryItems: [], upsertItem }),
    );

    await act(async () => {
      await result.current.confirm();
    });

    const written = upsertItem.mock.calls[0]![0] as Array<{
      qty: number;
      sources?: Array<{ qty: number; packCount?: number | null }>;
    }>;
    expect(written[0]!.qty).toBe(500);
    expect(written[0]!.sources![0]!.qty).toBe(500);
    expect(written[0]!.sources![0]!.packCount).toBe(2);
  });

  // 2026-09-11: рядок «З чека» в аркуші прийому їжі видалено, вага
  // фасування переїхала на джерело комори — «З комори» підставляє її як
  // порцію, коли позицію обирають (FromPantryRow → latestPackGrams).
  it("пише packGrams на джерелі, коли чек знає вагу фасування", async () => {
    mockReceipts([RECEIPT_SUMMARY]);
    mockDetail(
      detailWithItems([
        {
          id: 1,
          name: "Йогурт Активіа полуниця",
          qty: 1,
          unit: "330г",
          priceKop: 4500,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: null,
        },
      ]),
    );
    const upsertItem = vi.fn();
    const { result } = renderHook(() =>
      useSilpoPantryReplenish({ enabled: true, pantryItems: [], upsertItem }),
    );

    await act(async () => {
      await result.current.confirm();
    });

    const written = upsertItem.mock.calls[0]![0] as Array<{
      sources?: Array<{ packGrams?: number | null }>;
    }>;
    expect(written[0]!.sources![0]!.packGrams).toBe(330);
  });

  // Закупівля («1 кг яблук») — не разова порція: `receiptQtyToGrams`
  // навмисно мовчить вище `MAX_PORTION_GRAMS_FROM_RECEIPT` (500 г), краще
  // порожнє поле, ніж вгадана вага.
  it("не пише packGrams, коли вага перевищує стелю разової порції", async () => {
    mockReceipts([RECEIPT_SUMMARY]);
    mockDetail(
      detailWithItems([
        {
          id: 1,
          name: "Молоко Яготинське 2.6% 900г",
          qty: 1,
          unit: "900г",
          priceKop: 3000,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: null,
        },
      ]),
    );
    const upsertItem = vi.fn();
    const { result } = renderHook(() =>
      useSilpoPantryReplenish({ enabled: true, pantryItems: [], upsertItem }),
    );

    await act(async () => {
      await result.current.confirm();
    });

    const written = upsertItem.mock.calls[0]![0] as Array<{
      sources?: Array<{ packGrams?: number | null }>;
    }>;
    expect(written[0]!.sources![0]!.packGrams).toBeNull();
  });

  it("згортає назву з чека до родової і показує це в рядку", async () => {
    mockReceipts([RECEIPT_SUMMARY]);
    mockDetail(
      detailWithItems([
        {
          id: 1,
          name: "Молоко Яготинське 2.6% 900г",
          qty: 1,
          unit: "900г",
          priceKop: 3000,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: null,
        },
        // Напої згортання не проходять: бренд змінює суть продукту.
        {
          id: 2,
          name: "Напій енергетичний Red Bull",
          qty: 1,
          unit: "0,25л",
          priceKop: 4000,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: null,
        },
      ]),
    );
    const upsertItem = vi.fn();
    const { result } = renderHook(() =>
      useSilpoPantryReplenish({
        enabled: true,
        pantryItems: [],
        upsertItem,
      }),
    );

    const byId = new Map(result.current.rows.map((r) => [r.item.id, r]));
    expect(byId.get(1)?.genericName).toBe("Молоко");
    expect(byId.get(2)?.genericName).toBeNull();

    await act(async () => {
      await result.current.confirm();
    });
    const written = upsertItem.mock.calls[0]?.[0] as Array<{
      name: string;
      qty: number | null;
      unit: string | null;
    }>;
    expect(written.map((x) => x.name)).toEqual([
      "Молоко",
      "Напій енергетичний Red Bull",
    ]);
    // 900 г молока = 874 мл (щільність 1.03), а не 900 мл. Саме ця
    // конверсія дає позиції зійтись із «Молоко 1 л» в одну картку.
    expect(written[0]!.unit).toBe("мл");
    expect(written[0]!.qty).toBe(Math.round(900 / 1.03));
    expect(written[1]).toMatchObject({ qty: 250, unit: "мл" });
  });

  it("«лишити повну» вимикає згортання для одного рядка", async () => {
    mockReceipts([RECEIPT_SUMMARY]);
    mockDetail(
      detailWithItems([
        {
          id: 1,
          name: "Молоко Яготинське 2.6% 900г",
          qty: 1,
          unit: "900г",
          priceKop: 3000,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: null,
        },
      ]),
    );
    const upsertItem = vi.fn();
    const { result } = renderHook(() =>
      useSilpoPantryReplenish({
        enabled: true,
        pantryItems: [],
        upsertItem,
      }),
    );

    act(() => result.current.toggleKeepFull(1));
    expect(result.current.rows[0]?.keepFull).toBe(true);

    await act(async () => {
      await result.current.confirm();
    });
    const written = upsertItem.mock.calls[0]?.[0] as Array<{ name: string }>;
    expect(written[0]?.name).toBe("Молоко Яготинське 2.6% 900г");
  });

  it("confirm() is a no-op (nothing written) when nothing is checked", async () => {
    mockReceipts([RECEIPT_SUMMARY]);
    mockDetail(
      detailWithItems([
        {
          id: 1,
          name: "Пральний порошок Persil",
          qty: 1,
          unit: "шт",
          priceKop: 30000,
          categorySlug: null,
          barcode: null,
          pantryClaimedAt: null,
        },
      ]),
    );
    const upsertItem = vi.fn();

    const { result } = renderHook(() =>
      useSilpoPantryReplenish({ enabled: true, pantryItems: [], upsertItem }),
    );

    let added = -1;
    await act(async () => {
      added = await result.current.confirm();
    });

    expect(added).toBe(0);
    expect(upsertItem).not.toHaveBeenCalled();
  });

  it("reset() clears the selection back to the initial empty state (mirrors sheet-close: enabled flips to false first)", async () => {
    mockReceipts([RECEIPT_SUMMARY]);
    mockDetail(detailWithItems([]));

    // `enabled` mirrors `open` in `SilpoPantryReplenishSheet` — reset() is
    // only ever called there in the same render pass `open` becomes
    // `false`, which is exactly what a plain `enabled: true` call would
    // NOT reproduce (the auto-select-latest effect would just re-fire and
    // put the id right back).
    const { result, rerender } = renderHook(
      ({ enabled }) =>
        useSilpoPantryReplenish({
          enabled,
          pantryItems: [],
          upsertItem: vi.fn(),
        }),
      { initialProps: { enabled: true } },
    );

    await waitFor(() =>
      expect(result.current.selectedReceiptId).toBe("rcpt-1"),
    );

    rerender({ enabled: false });
    act(() => result.current.reset());
    expect(result.current.selectedReceiptId).toBeNull();
  });

  it("ручний аркуш теж пише лічильники: знята дефолтна галочка - skipped, додане - added", async () => {
    mockReceipts([RECEIPT_SUMMARY]);
    mockDetail(
      detailWithItems([
        GROCERY(1, "Хліб Київхліб"),
        GROCERY(2, "Молоко Галичина 900г"),
      ]),
    );
    const { result } = renderHook(() =>
      useSilpoPantryReplenish({
        enabled: true,
        pantryItems: [],
        upsertItem: vi.fn(),
      }),
    );
    await waitFor(() => expect(result.current.rows).toHaveLength(2));
    act(() => result.current.toggleItem(2));
    await act(async () => {
      await result.current.confirm();
    });
    expect(recordSkipsMock).toHaveBeenCalledWith(
      [pantryProductKey("Молоко Галичина 900г")],
      [pantryProductKey("Хліб Київхліб")],
    );
    // Ручний режим чеків не відхиляє.
    expect(pantryReleaseMock).not.toHaveBeenCalled();
  });

  it("ручний аркуш показує «зазвичай не додаєш» з тим самим правилом галочок", async () => {
    skippedKeys = new Set([pantryProductKey("Молоко Яготинське 900г")]);
    mockReceipts([RECEIPT_SUMMARY]);
    mockDetail(detailWithItems([GROCERY(1, "Молоко Галичина 900г")]));
    const { result } = renderHook(() =>
      useSilpoPantryReplenish({
        enabled: true,
        pantryItems: [],
        upsertItem: vi.fn(),
      }),
    );
    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    expect(result.current.rows[0]).toMatchObject({
      checked: false,
      usuallySkipped: true,
    });
  });

  it("нові чеки: відхилений чек не потрапляє в лічильники, чек без доданого відхиляється", async () => {
    const offer = (
      receiptId: string,
      items: SilpoReceiptDetailDto["items"],
    ): SilpoPantryOffer => ({
      summary: { ...RECEIPT_SUMMARY, receiptId },
      items,
      groceryCount: items.length,
      stale: false,
      ageDays: 1,
    });
    const offers = [
      offer("keep", [GROCERY(1, "Хліб Київхліб")]),
      offer("declined", [GROCERY(2, "Молоко Галичина 900г")]),
      offer("nothing", [GROCERY(3, "Сир кисломолочний Галичина")]),
    ];
    const upsertItem = vi.fn();
    const { result } = renderHook(() =>
      useSilpoPantryReplenish({
        enabled: true,
        pantryItems: [],
        upsertItem,
        offers,
      }),
    );
    expect(result.current.sections.map((s) => s.receiptId)).toEqual([
      "keep",
      "declined",
      "nothing",
    ]);
    await act(async () => {
      await result.current.declineReceipt("declined");
    });
    expect(pantryReleaseMock).toHaveBeenCalledWith("declined", [], true);
    expect(result.current.sections.map((s) => s.receiptId)).toEqual([
      "keep",
      "nothing",
    ]);
    act(() => result.current.toggleItem(3));
    await act(async () => {
      await result.current.confirm();
    });

    expect(upsertItem).toHaveBeenCalledTimes(1);
    expect(pantryClaimMock).toHaveBeenCalledTimes(1);
    expect(pantryClaimMock).toHaveBeenCalledWith("keep", [1], "manual");
    // Молоко з відхиленого чека не рахується як зняте.
    expect(recordSkipsMock).toHaveBeenCalledWith(
      [pantryProductKey("Сир кисломолочний Галичина")],
      [pantryProductKey("Хліб Київхліб")],
    );
    expect(pantryReleaseMock).toHaveBeenCalledWith("nothing", [], true);
  });

  it("«Повторити» після часткового збою бронює й пише лише секції, що впали", async () => {
    const offer = (
      receiptId: string,
      items: SilpoReceiptDetailDto["items"],
    ): SilpoPantryOffer => ({
      summary: { ...RECEIPT_SUMMARY, receiptId },
      items,
      groceryCount: items.length,
      stale: false,
      ageDays: 1,
    });
    const offers = [
      offer("ok", [GROCERY(1, "Хліб Київхліб")]),
      offer("flaky", [GROCERY(2, "Молоко Галичина 900г")]),
    ];
    pantryClaimMock.mockImplementation(
      (receiptId: string, itemIds: number[]) =>
        receiptId === "flaky" && pantryClaimMock.mock.calls.length === 2
          ? Promise.reject(new Error("offline"))
          : Promise.resolve(itemIds),
    );
    const upsertItem = vi.fn();
    const { result } = renderHook(() =>
      useSilpoPantryReplenish({
        enabled: true,
        pantryItems: [],
        upsertItem,
        offers,
      }),
    );
    await act(async () => {
      await expect(result.current.confirm()).rejects.toThrow("offline");
    });
    // З першого разу лягло лише те, що пройшло.
    expect(upsertItem).toHaveBeenCalledTimes(1);
    expect(upsertItem.mock.calls[0]?.[0]).toHaveLength(1);

    let added = 0;
    await act(async () => {
      added = await result.current.confirm();
    });
    // Повтор не чіпає чек, що вже пройшов: бронь і запис лише для впалого.
    expect(pantryClaimMock.mock.calls.map((c) => c[0])).toEqual([
      "ok",
      "flaky",
      "flaky",
    ]);
    expect(upsertItem).toHaveBeenCalledTimes(2);
    expect(added).toBe(2);
  });
});

describe("useSilpoPantryReplenish: нова галочка після часткового збою", () => {
  it("нова позначка в уже пройденому чеку обробляється, а не губиться", async () => {
    skippedKeys = new Set();
    pantryClaimMock.mockReset();
    pantryClaimMock.mockImplementation((_r: string, ids: number[]) =>
      Promise.resolve(ids),
    );
    recordSkipsMock.mockReset().mockResolvedValue(undefined);
    const offer = (
      receiptId: string,
      items: SilpoReceiptDetailDto["items"],
    ): SilpoPantryOffer => ({
      summary: { ...RECEIPT_SUMMARY, receiptId },
      items,
      groceryCount: items.length,
      stale: false,
      ageDays: 1,
    });
    const offers = [
      offer("r1", [GROCERY(1, "Хліб Київхліб"), GROCERY(2, "Сир Галичина")]),
    ];
    const upsertItem = vi.fn();
    const { result } = renderHook(() =>
      useSilpoPantryReplenish({
        enabled: true,
        pantryItems: [],
        upsertItem,
        offers,
      }),
    );
    // Вимикаємо другий рядок, підтверджуємо перший.
    act(() => result.current.toggleItem(2));
    await act(async () => {
      await result.current.confirm();
    });
    expect(pantryClaimMock).toHaveBeenLastCalledWith("r1", [1], "manual");
    // Людина вмикає другий рядок у тому самому чеку й підтверджує знову.
    act(() => result.current.toggleItem(2));
    await act(async () => {
      await result.current.confirm();
    });
    expect(pantryClaimMock).toHaveBeenLastCalledWith("r1", [2], "manual");
    expect(upsertItem).toHaveBeenCalledTimes(2);
  });
});
