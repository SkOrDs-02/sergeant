// @vitest-environment jsdom
/**
 * Зі справжніми хуками комори й списку: «Покласти в комору» + «Повернути».
 * Ловить те, що мок комори не бачить: відкат не стирає нове у списку і
 * прибирає рядок, що ліг окремо через несумісні одиниці.
 */
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
  pantryItems: {
    id?: string;
    name: string;
    qty: number;
    unit: string;
    notes: null;
  }[] = [{ name: "кава", qty: 2, unit: "уп", notes: null }],
  list = LIST,
) {
  __setNutritionSqliteCacheForTests({
    pantries: [
      {
        id: "home",
        name: "Дім",
        items: pantryItems,
        text: "",
      },
    ],
    activePantryId: "home",
  });
  notifyNutritionSqliteCacheRefresh();
  const toast = { show: vi.fn(() => 1) };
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
  act(() => hook.result.current.shopping.setGeneratedList(list));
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

  it("«Повернути» вертає лише прибране й не стирає позицію, додану за цей час", () => {
    const { result, toast } = setup();
    act(() => result.current.shopping.toggle("Інше", "kef"));
    act(() => result.current.toPantry.addCheckedToPantry());
    expect(listNames(result)).toEqual(["Кава"]);
    expect(
      result.current.pantry.pantryItems.find((x) => x.name === "Кефір"),
    ).toMatchObject({ qty: 1, unit: "л" });

    // Поки тост живий, людина додає своє.
    act(() => result.current.shopping.addItem({ name: "Хліб" }));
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
    expect(events[0]).toMatchObject({ kind: "adjust", absQty: 0 });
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
      kind: "adjust",
      absQty: 0,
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
    act(() => result.current.pantry.revertReplenish(lines));
    const old = rows().find((x) => x.id === "old-tom");
    expect(old).toMatchObject({ qty: 4, unit: "шт" });
    expect(appendMock.mock.calls.every((c) => c[0].itemId !== "old-tom")).toBe(
      true,
    );
  });

  it("ручні позиції з числом у назві: «Сир 300 г» лягає 300 г, «Нутелла 350» чекає питання, після відповіді лягає", () => {
    const { result, toast } = setup();
    act(() => result.current.shopping.addItem({ name: "Сир 300 г" }));
    act(() => result.current.shopping.addItem({ name: "Нутелла 350" }));
    act(() => result.current.shopping.addItem({ name: "Йогурт 2" }));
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
