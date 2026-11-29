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

function setup() {
  __setNutritionSqliteCacheForTests({
    pantries: [
      {
        id: "home",
        name: "Дім",
        items: [{ name: "кава", qty: 2, unit: "уп", notes: null }],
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
  act(() => hook.result.current.shopping.setGeneratedList(LIST));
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
