// @vitest-environment jsdom
/**
 * Зі справжніми хуками комори й списку: «Покласти в комору» + «Повернути».
 * Ловить те, що мок комори не бачить: відкат не стирає нове у списку і
 * прибирає рядок, що ліг окремо через несумісні одиниці.
 */
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetActiveSqliteVfsForTests,
  noteActiveSqliteVfs,
} from "../../../core/db/storageBackendState";
import {
  __resetInitialPullStateForTests,
  markInitialPullComplete,
} from "../../../core/syncEngine/initialPullState";

vi.mock("@shared/api", async () => {
  const actual =
    await vi.importActual<typeof import("@shared/api")>("@shared/api");
  return { ...actual, nutritionApi: { parsePantry: vi.fn() } };
});
vi.mock("../../../core/access/useCanUse", async () => {
  const actual = await vi.importActual<
    typeof import("../../../core/access/useCanUse")
  >("../../../core/access/useCanUse");
  return {
    ...actual,
    useCanUse: () => () => null,
    useAccessGuard: () => (_f: unknown, run: () => void) => run(),
  };
});
vi.mock("./usePantryFirstPullPending", () => ({
  usePantryFirstPullPending: () => false,
}));
vi.mock("../lib/nutritionStorage", async () => {
  const actual = await vi.importActual<
    typeof import("../lib/nutritionStorage")
  >("../lib/nutritionStorage");
  return {
    ...actual,
    appendNutritionPantryEvent: vi.fn(),
    backfillNutritionPantryCheckpoints: vi.fn(),
  };
});

import { useNutritionPantries } from "./useNutritionPantries";
import { useShoppingList } from "./useShoppingList";
import { useShoppingToPantry } from "./useShoppingToPantry";
import { appendNutritionPantryEvent } from "../lib/nutritionStorage";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
} from "../lib/sqliteReader";
import { notifyNutritionSqliteCacheRefresh } from "../lib/sqliteReadGate";

const appendMock = vi.mocked(appendNutritionPantryEvent);

function wrapper() {
  const client = new QueryClient();
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  };
}

const LIST = [
  {
    name: "Інше",
    items: [
      { id: "kava", name: "Кава", quantity: "200 г", note: "", checked: false },
      { id: "kef", name: "Кефір", quantity: "1 л", note: "", checked: false },
    ],
  },
];

function setup(
  pantryItems:
    | {
        id?: string;
        name: string;
        qty: number;
        unit: string;
        notes: null;
      }[]
    | null = [{ name: "кава", qty: 2, unit: "уп", notes: null }],
  list = LIST,
) {
  __setNutritionSqliteCacheForTests({
    shoppingList: { categories: [] },
    pantries: pantryItems
      ? [{ id: "home", name: "Дім", items: pantryItems, text: "" }]
      : [],
    activePantryId: "home",
  });
  notifyNutritionSqliteCacheRefresh();
  const toast = { show: vi.fn(() => 1), warning: vi.fn() };
  const hook = renderHook(
    () => {
      const pantry = useNutritionPantries({
        setBusy: vi.fn(),
        setErr: vi.fn(),
        setStatusText: vi.fn(),
        setDenial: vi.fn(),
      });
      const shopping = useShoppingList();
      const toPantry = useShoppingToPantry({
        shopping,
        pantry,
        toast: toast as never,
      });
      return { pantry, shopping, toPantry };
    },
    { wrapper: wrapper() },
  );
  act(() => {
    expect(hook.result.current.shopping.setGeneratedList(list)).toBe(true);
  });
  return { ...hook, toast };
}

const listNames = (r: {
  current: ReturnType<typeof setup>["result"]["current"];
}) =>
  r.current.shopping.shoppingList.categories
    .flatMap((c) => c.items.map((i) => i.name))
    .sort();

describe("покласти в комору і повернути (справжні хуки)", () => {
  beforeEach(() => {
    localStorage.clear();
    clearNutritionSqliteCache();
    appendMock.mockClear();
  });
  afterEach(() => {
    __resetActiveSqliteVfsForTests();
    __resetInitialPullStateForTests();
  });

  it("залишає відмічену покупку, доки холодна комора відхиляє запис", () => {
    noteActiveSqliteVfs("memory");
    const { result, toast } = setup(null);
    act(() => result.current.shopping.toggle("Інше", "kef"));

    act(() => result.current.toPantry.addCheckedToPantry());

    expect(result.current.shopping.checkedItems).toMatchObject([{ id: "kef" }]);
    expect(result.current.pantry.pantryItems).toEqual([]);
    expect(appendMock).not.toHaveBeenCalled();
    expect(toast.show).not.toHaveBeenCalled();
    expect(toast.warning).toHaveBeenCalledTimes(1);

    act(() => {
      markInitialPullComplete("qa-shopping-transfer", {});
      result.current.toPantry.addCheckedToPantry();
    });

    expect(listNames(result)).toEqual(["Кава"]);
    expect(result.current.pantry.pantryItems).toMatchObject([
      { name: "Кефір", qty: 1, unit: "л" },
    ]);
    expect(appendMock).toHaveBeenCalledTimes(1);
    expect(toast.show).toHaveBeenCalledTimes(1);
  });

  it("не додає товар до комори, якщо список утратив готовність до запису", () => {
    const { result, toast } = setup();
    act(() => result.current.shopping.toggle("Інше", "kef"));
    __setNutritionSqliteCacheForTests({ shoppingList: null });

    act(() => result.current.toPantry.addCheckedToPantry());

    expect(result.current.shopping.checkedItems).toMatchObject([{ id: "kef" }]);
    expect(result.current.pantry.pantryItems).not.toContainEqual(
      expect.objectContaining({ name: "Кефір" }),
    );
    expect(appendMock).not.toHaveBeenCalled();
    expect(toast.show).not.toHaveBeenCalled();
    expect(toast.warning).toHaveBeenCalledTimes(1);
  });

  it("«Повернути» вертає лише прибране й не стирає позицію, додану за цей час", () => {
    const { result, toast } = setup();
    act(() => result.current.shopping.toggle("Інше", "kef"));
    act(() => result.current.toPantry.addCheckedToPantry());
    expect(listNames(result)).toEqual(["Кава"]);
    expect(
      result.current.pantry.pantryItems.find((x) => x.name === "Кефір"),
    ).toMatchObject({ qty: 1, unit: "л" });

    // Поки тост живий, людина додає своє.
    act(() => {
      expect(result.current.shopping.addItem({ name: "Хліб" })).toBe(true);
    });
    const action = (
      toast.show.mock.calls[0] as unknown as [
        string,
        string,
        number,
        { onClick: () => void },
      ]
    )[3];
    act(() => action.onClick());

    expect(listNames(result)).toEqual(["Кава", "Кефір", "Хліб"]);
    // Кефір, що ліг цим кліком, з комори пішов.
    expect(
      result.current.pantry.pantryItems.find((x) => x.name === "Кефір")?.qty ??
        0,
    ).toBe(0);
  });

  it.each(["без змін", "поповнена", "замінена"] as const)(
    "повертає покупку без кількості, якщо позиція комори %s",
    (change) => {
      const { result, toast } = setup(
        [],
        [
          {
            name: "Інше",
            items: [
              {
                id: "salt",
                name: "Сіль",
                quantity: "",
                note: "",
                checked: false,
              },
            ],
          },
        ],
      );
      act(() => result.current.shopping.toggle("Інше", "salt"));
      act(() => result.current.toPantry.addCheckedToPantry());
      expect(listNames(result)).toEqual([]);
      expect(result.current.pantry.pantryItems).toMatchObject([
        { name: "Сіль", qty: null },
      ]);
      expect(appendMock).not.toHaveBeenCalled();

      const originalId = result.current.pantry.pantryItems[0]?.id;
      expect(originalId).toBeTruthy();
      if (change === "поповнена") {
        act(() => {
          result.current.pantry.upsertItem("сіль 300 г");
        });
      }
      if (change === "замінена") {
        act(() => result.current.pantry.removeItemAt(0));
        act(() => {
          result.current.pantry.upsertItem("Сіль");
        });
        expect(result.current.pantry.pantryItems[0]?.id).not.toBe(originalId);
      }
      const beforeUndo = result.current.pantry.pantryItems;
      const action = (
        toast.show.mock.calls[0] as unknown as [
          string,
          string,
          number,
          { onClick: () => void },
        ]
      )[3];
      appendMock.mockClear();
      act(() => action.onClick());

      expect(listNames(result)).toEqual(["Сіль"]);
      expect(result.current.pantry.pantryItems).toEqual(
        change === "без змін" ? [] : beforeUndo,
      );
      expect(appendMock).not.toHaveBeenCalled();
    },
  );

  it("кава 200 г поверх «кава 2 уп» лягає окремо і «Повернути» прибирає саме цей рядок", () => {
    const { result, toast } = setup();
    act(() => result.current.shopping.toggle("Інше", "kava"));
    act(() => result.current.toPantry.addCheckedToPantry());

    const kava = () =>
      result.current.pantry.pantryItems
        .filter((x) => x.name.toLowerCase() === "кава")
        .map((x) => `${x.qty} ${x.unit}`)
        .sort();
    expect(kava()).toEqual(["2 уп", "200 г"]);
    const [msg, , , action] = toast.show.mock.calls[0] as unknown as [
      string,
      string,
      number,
      { onClick: () => void },
    ];
    // Один зведений тост: і «N у коморі», і що ліг окремо.
    expect(msg).toMatch(/1 позиція у коморі/);
    expect(msg).toMatch(/окремим рядком/);

    appendMock.mockClear();
    act(() => action.onClick());
    expect(kava()).toEqual(["2 уп"]);
    expect(listNames(result)).toEqual(["Кава", "Кефір"]);
    // Компенсуюча подія журналу: рядок прибрано за id, а не відняв від «2 уп».
    const events = appendMock.mock.calls.map((c) => c[0]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "replenish",
      deltaQty: -200,
    });
    expect(events[0]!.itemId).toBeTruthy();
  });
  it("N1: «помідор 2100 г» поверх «помідор 4 шт»: подія й відкат на НОВОМУ рядку, «4 шт» не чіпається", () => {
    const { result, toast } = setup(
      [{ id: "old-tom", name: "помідор", qty: 4, unit: "шт", notes: null }],
      [
        {
          name: "Овочі",
          items: [
            {
              id: "tom",
              name: "Помідор",
              quantity: "2100 г",
              note: "",
              checked: false,
            },
          ],
        },
      ],
    );
    const rows = () =>
      result.current.pantry.pantryItems
        .filter((x) => x.name.toLowerCase() === "помідор")
        .map((x) => ({ id: x.id, text: `${x.qty} ${x.unit}` }));
    const oldRow = rows().find((r) => r.text === "4 шт")!;
    expect(oldRow.id).toBeTruthy();

    act(() => result.current.shopping.toggle("Овочі", "tom"));
    appendMock.mockClear();
    act(() => result.current.toPantry.addCheckedToPantry());

    const newRow = rows().find((r) => r.text === "2100 г")!;
    expect(newRow.id).toBeTruthy();
    expect(newRow.id).not.toBe(oldRow.id);
    // Подія поповнення несе id САМЕ нового рядка.
    const replenish = appendMock.mock.calls
      .map((c) => c[0])
      .filter((e) => e.kind === "replenish");
    expect(replenish).toHaveLength(1);
    expect(replenish[0]!.itemId).toBe(newRow.id);

    const action = (
      toast.show.mock.calls[0] as unknown as [
        string,
        string,
        number,
        { onClick: () => void },
      ]
    )[3];
    appendMock.mockClear();
    act(() => action.onClick());
    // Комора знову рівно «помідор 4 шт», нового рядка немає.
    expect(rows().map((r) => r.text)).toEqual(["4 шт"]);
    expect(rows()[0]!.id).toBe(oldRow.id);
    // Жодної події на старому рядку; компенсація лише на новому.
    const events = appendMock.mock.calls.map((c) => c[0]);
    expect(events.every((e) => e.itemId !== oldRow.id)).toBe(true);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "replenish",
      deltaQty: -2100,
      itemId: newRow.id,
    });
  });

  it("N1: ручне доливання «помідор 2100 г» і автоімпорт (чек) з відкатом теж пишуть id НОВОГО рядка", () => {
    const { result } = setup(
      [{ id: "old-tom", name: "помідор", qty: 4, unit: "шт", notes: null }],
      [],
    );
    const rows = () =>
      result.current.pantry.pantryItems.filter(
        (x) => x.name.toLowerCase() === "помідор",
      );
    appendMock.mockClear();
    act(() => {
      result.current.pantry.upsertItem("помідор 2100 г");
    });
    const manualRow = rows().find((x) => x.unit === "г")!;
    expect(manualRow.id).not.toBe("old-tom");
    const manual = appendMock.mock.calls
      .map((c) => c[0])
      .filter((e) => e.kind === "replenish");
    expect(manual).toHaveLength(1);
    expect(manual[0]!.itemId).toBe(manualRow.id);

    // Автоімпорт чека: несумісний обʼєм/маса, відкат прибирає лише новий рядок.
    let lines: ReturnType<
      typeof result.current.pantry.upsertItemForAutoImport
    > = [];
    appendMock.mockClear();
    act(() => {
      lines = result.current.pantry.upsertItemForAutoImport([
        { name: "Помідор", qty: 1.5, unit: "кг", notes: null },
      ]);
    });
    expect(lines.every((l) => l.rowId == null || l.rowId !== "old-tom")).toBe(
      true,
    );
    appendMock.mockClear();
    act(() => {
      result.current.pantry.revertReplenish(lines);
    });
    const old = rows().find((x) => x.id === "old-tom");
    expect(old).toMatchObject({ qty: 4, unit: "шт" });
    expect(appendMock.mock.calls.every((c) => c[0].itemId !== "old-tom")).toBe(
      true,
    );
  });

  it("ручні позиції з числом у назві: «Сир 300 г» лягає 300 г, «Нутелла 350» чекає питання, після відповіді лягає", () => {
    const { result, toast } = setup();
    act(() => {
      expect(result.current.shopping.addItem({ name: "Сир 300 г" })).toBe(true);
    });
    act(() => {
      expect(result.current.shopping.addItem({ name: "Нутелла 350" })).toBe(
        true,
      );
    });
    act(() => {
      expect(result.current.shopping.addItem({ name: "Йогурт 2" })).toBe(true);
    });
    const ids = Object.fromEntries(
      result.current.shopping.shoppingList.categories.flatMap((c) =>
        c.items.map((i) => [i.name, { cat: c.name, id: i.id }]),
      ),
    );
    for (const n of ["Сир 300 г", "Нутелла 350", "Йогурт 2"]) {
      act(() => result.current.shopping.toggle(ids[n]!.cat, ids[n]!.id));
    }
    act(() => result.current.toPantry.addCheckedToPantry());

    const find = (name: string) =>
      result.current.pantry.pantryItems.find((x) => x.name === name);
    expect(find("Сир")).toMatchObject({ qty: 300, unit: "г" });
    expect(find("Йогурт")).toMatchObject({ qty: 2, unit: "шт" });
    // Неоднозначна позиція лишилась у списку з питанням, у коморі її ще нема.
    expect(find("Нутелла")).toBeUndefined();
    expect(listNames(result)).toContain("Нутелла 350");
    expect(result.current.toPantry.ambiguousItems).toHaveLength(1);

    act(() => result.current.toPantry.resolveAmbiguous(0, "г"));
    expect(find("Нутелла")).toMatchObject({ qty: 350, unit: "г" });
    expect(listNames(result)).not.toContain("Нутелла 350");

    // Відкат останньої дії прибирає «Нутеллу» з комори й вертає її в список.
    const last = toast.show.mock.calls.at(-1) as unknown as [
      string,
      string,
      number,
      { onClick: () => void },
    ];
    act(() => last[3].onClick());
    expect(find("Нутелла")?.qty ?? 0).toBe(0);
    expect(listNames(result)).toContain("Нутелла 350");
  });
});

// ── Подія й відкат будуються з результату злиття по кожній позиції ────────
describe("replenish/revert за рядком і в одиницях рядка (справжні хуки)", () => {
  beforeEach(() => {
    localStorage.clear();
    clearNutritionSqliteCache();
    appendMock.mockClear();
  });

  type Pantry = ReturnType<typeof setup>["result"]["current"]["pantry"];
  const rowsOf = (pantry: Pantry, name: string) =>
    pantry.pantryItems
      .filter((x) => x.name.toLowerCase() === name)
      .map((x) => ({ id: x.id, qty: x.qty, unit: x.unit }));

  /** Допоміжна перевірка (ж): початок + сума подій = кількість рядка. */
  function ledgerQty(rowId: string, initial: number): number {
    let qty = initial;
    for (const c of appendMock.mock.calls) {
      const e = c[0];
      if (e.itemId !== rowId) continue;
      if (e.kind === "replenish") qty += e.deltaQty ?? 0;
      else if (e.kind === "adjust") qty = e.absQty ?? qty;
    }
    return Math.round(qty * 1000) / 1000;
  }

  const seed = (id: string, name: string, qty: number, unit: string) =>
    ({ id, name, qty, unit, notes: null }) as never;

  it("(а) пакет із двох вимірів: кожна лягає у свій рядок, відкат вертає обидва", () => {
    const { result } = setup(
      [seed("X", "помідор", 4, "шт"), seed("Y", "помідор", 500, "г")],
      [],
    );
    let lines: ReturnType<Pantry["upsertItemForAutoImport"]> = [];
    act(() => {
      lines = result.current.pantry.upsertItemForAutoImport(
        [
          { name: "помідор", qty: 2, unit: "шт", notes: null },
          { name: "помідор", qty: 300, unit: "г", notes: null },
        ],
        { silent: true },
      );
    });
    expect(rowsOf(result.current.pantry, "помідор")).toEqual([
      { id: "X", qty: 6, unit: "шт" },
      { id: "Y", qty: 800, unit: "г" },
    ]);
    const rep = appendMock.mock.calls
      .map((c) => c[0])
      .filter((e) => e.kind === "replenish");
    expect(rep.map((e) => [e.itemId, e.deltaQty, e.unit])).toEqual([
      ["X", 2, "шт"],
      ["Y", 300, "г"],
    ]);
    expect(ledgerQty("X", 4)).toBe(6);
    expect(ledgerQty("Y", 500)).toBe(800);

    act(() => {
      result.current.pantry.revertReplenish(lines);
    });
    expect(rowsOf(result.current.pantry, "помідор")).toEqual([
      { id: "X", qty: 4, unit: "шт" },
      { id: "Y", qty: 500, unit: "г" },
    ]);
    expect(ledgerQty("X", 4)).toBe(4);
    expect(ledgerQty("Y", 500)).toBe(500);
  });

  it.each([
    ["гречка", 1, "кг", 300, "г", 1.3, 0.3],
    ["молоко", 1, "л", 300, "мл", 1.3, 0.3],
  ])(
    "(б,в) «%s %s %s» + «%s %s»: відкат вертає рівно початкове, компенсація в одиниці рядка",
    (name, qty0, unit0, add, addUnit, after, added) => {
      const { result } = setup([seed("R", name, qty0, unit0)], []);
      let lines: ReturnType<Pantry["upsertItemForAutoImport"]> = [];
      act(() => {
        lines = result.current.pantry.upsertItemForAutoImport(
          [{ name, qty: add, unit: addUnit, notes: null }],
          { silent: true },
        );
      });
      expect(rowsOf(result.current.pantry, name)[0]).toMatchObject({
        qty: after,
        unit: unit0,
      });
      const rep = appendMock.mock.calls
        .map((c) => c[0])
        .find((e) => e.kind === "replenish")!;
      expect(rep).toMatchObject({ itemId: "R", deltaQty: added, unit: unit0 });
      expect(ledgerQty("R", qty0)).toBe(after);
      appendMock.mockClear();
      act(() => {
        result.current.pantry.revertReplenish(lines);
      });
      expect(rowsOf(result.current.pantry, name)[0]).toMatchObject({
        qty: qty0,
        unit: unit0,
      });
      expect(appendMock.mock.calls.map((c) => c[0])).toMatchObject([
        { kind: "replenish", itemId: "R", deltaQty: -added, unit: unit0 },
      ]);
    },
  );

  it("(г) «Покласти в комору» показаного залишку «500 г» (1500 г − 1 кг) поверх рядка в «кг» і відкат", () => {
    const { result, toast } = setup(
      [seed("G", "гречка", 1, "кг")],
      [
        {
          name: "Крупи",
          items: [
            {
              id: "g",
              name: "Гречка",
              quantity: "1500 г",
              note: "",
              checked: false,
            },
          ],
        },
      ],
    );
    act(() => result.current.shopping.toggle("Крупи", "g"));
    act(() => result.current.toPantry.addCheckedToPantry());
    expect(rowsOf(result.current.pantry, "гречка")).toEqual([
      { id: "G", qty: 1.5, unit: "кг" },
    ]);
    const action = (
      toast.show.mock.calls[0] as unknown as [
        string,
        string,
        number,
        { onClick: () => void },
      ]
    )[3];
    act(() => action.onClick());
    expect(rowsOf(result.current.pantry, "гречка")).toEqual([
      { id: "G", qty: 1, unit: "кг" },
    ]);
  });

  it("відомий кейс: «помідор 4 шт» + «помідор 500 г», покупка «1,5 кг» → 2000 г, відкат рівно 500 г (не 1998,5)", () => {
    const { result } = setup(
      [seed("X", "помідор", 4, "шт"), seed("Y", "помідор", 500, "г")],
      [],
    );
    let lines: ReturnType<Pantry["upsertItemForAutoImport"]> = [];
    act(() => {
      lines = result.current.pantry.upsertItemForAutoImport(
        [{ name: "помідор", qty: 1.5, unit: "кг", notes: null }],
        { silent: true },
      );
    });
    expect(rowsOf(result.current.pantry, "помідор")).toEqual([
      { id: "X", qty: 4, unit: "шт" },
      { id: "Y", qty: 2000, unit: "г" },
    ]);
    act(() => {
      result.current.pantry.revertReplenish(lines);
    });
    expect(rowsOf(result.current.pantry, "помідор")).toEqual([
      { id: "X", qty: 4, unit: "шт" },
      { id: "Y", qty: 500, unit: "г" },
    ]);
  });

  it("D-A: ручна «яйця 30 шт» при «яйця 10 шт» лишається в списку, «Покласти» → 40 шт", () => {
    const { result } = setup([seed("E", "яйця", 10, "шт")], []);
    act(() => {
      expect(result.current.shopping.addItem({ name: "яйця 30 шт" })).toBe(
        true,
      );
    });
    const item = result.current.shopping.shoppingList.categories.flatMap(
      (c) => c.items,
    )[0]!;
    const cat = result.current.shopping.shoppingList.categories[0]!.name;
    act(() => result.current.shopping.toggle(cat, item.id));
    expect(result.current.toPantry.readyCount).toBe(1);
    act(() => result.current.toPantry.addCheckedToPantry());
    expect(rowsOf(result.current.pantry, "яйця")).toEqual([
      { id: "E", qty: 40, unit: "шт" },
    ]);
  });

  it("(д) відкат після списання 100 г: не нижче нуля і не більше, ніж додано", () => {
    const { result } = setup([seed("G", "гречка", 1, "кг")], []);
    let lines: ReturnType<Pantry["upsertItemForAutoImport"]> = [];
    act(() => {
      lines = result.current.pantry.upsertItemForAutoImport(
        [{ name: "гречка", qty: 300, unit: "г", notes: null }],
        { silent: true },
      );
    });
    act(() => {
      result.current.pantry.consumePantryItem("гречка", 100);
    });
    const afterConsume = rowsOf(result.current.pantry, "гречка")[0]!;
    expect(afterConsume.qty).toBeCloseTo(1.2, 3);
    act(() => {
      result.current.pantry.revertReplenish(lines);
    });
    // Додане (0.3 кг) віднято, списане лишилось списаним: 1 − 0.1.
    expect(rowsOf(result.current.pantry, "гречка")[0]!.qty).toBeCloseTo(0.9, 3);
  });

  it("(д2) створений рядок, з якого вже списали більше за додане, після відкату зникає, а не йде в мінус", () => {
    const { result } = setup([], []);
    let lines: ReturnType<Pantry["upsertItemForAutoImport"]> = [];
    act(() => {
      lines = result.current.pantry.upsertItemForAutoImport(
        [{ name: "гречка", qty: 300, unit: "г", notes: null }],
        { silent: true },
      );
    });
    act(() => {
      result.current.pantry.consumePantryItem("гречка", 100);
    });
    act(() => {
      result.current.pantry.revertReplenish(lines);
    });
    expect(rowsOf(result.current.pantry, "гречка")).toEqual([]);
  });

  it("(е) два виклики в одному тіку з тією самою назвою: дві події на правильні рядки, відкат обох вертає початок", () => {
    const { result } = setup(
      [seed("X", "помідор", 4, "шт"), seed("Y", "помідор", 500, "г")],
      [],
    );
    let all: ReturnType<Pantry["upsertItemForAutoImport"]> = [];
    act(() => {
      const api = result.current.pantry;
      all = [
        ...api.upsertItemForAutoImport(
          [{ name: "помідор", qty: 300, unit: "г", notes: null }],
          { silent: true },
        ),
        ...api.upsertItemForAutoImport(
          [{ name: "помідор", qty: 2, unit: "шт", notes: null }],
          { silent: true },
        ),
      ];
    });
    expect(rowsOf(result.current.pantry, "помідор")).toEqual([
      { id: "X", qty: 6, unit: "шт" },
      { id: "Y", qty: 800, unit: "г" },
    ]);
    const rep = appendMock.mock.calls
      .map((c) => c[0])
      .filter((e) => e.kind === "replenish");
    expect(rep.map((e) => [e.itemId, e.deltaQty])).toEqual([
      ["Y", 300],
      ["X", 2],
    ]);
    act(() => {
      result.current.pantry.revertReplenish(all);
    });
    expect(rowsOf(result.current.pantry, "помідор")).toEqual([
      { id: "X", qty: 4, unit: "шт" },
      { id: "Y", qty: 500, unit: "г" },
    ]);
    expect(ledgerQty("X", 4)).toBe(4);
    expect(ledgerQty("Y", 500)).toBe(500);
  });

  it("дубль покупки з чека (noop): ні події, ні лінії", () => {
    const { result } = setup([], []);
    const src = {
      id: "receipt-1",
      qty: 500,
      unit: "г",
      price: null,
      brand: null,
      purchasedAt: null,
    } as never;
    const item = {
      name: "сир",
      qty: 500,
      unit: "г",
      notes: null,
      sources: [src],
    };
    let first: ReturnType<Pantry["upsertItemForAutoImport"]> = [];
    let second: ReturnType<Pantry["upsertItemForAutoImport"]> = [];
    act(() => {
      first = result.current.pantry.upsertItemForAutoImport([item], {
        silent: true,
      });
    });
    appendMock.mockClear();
    act(() => {
      second = result.current.pantry.upsertItemForAutoImport([item], {
        silent: true,
      });
    });
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(0);
    expect(appendMock).not.toHaveBeenCalled();
  });
});
