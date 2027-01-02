import { runEntryUndo } from "../undoStack";
/** Status: Active. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "../../../../modules/finyk/lib/sqliteReader";

vi.mock("./dualWriteBridge", () => ({
  finykChatWrite: vi.fn(() => Promise.resolve(true)),
}));

import { finykChatWrite } from "./dualWriteBridge";
import { editAsset, editSubscription, listFinykItems } from "./items";
import { FINYK_COLD_CACHE_MESSAGE } from "./warmCache";
import type { ChatActionUndoableResult } from "../types";

const write = vi.mocked(finykChatWrite);

function seed(extra: Record<string, unknown> = {}): void {
  __setFinykSqliteStateCacheForTests({
    subscriptions: [
      { id: "s1", name: "Netflix", amount: 250, dayOfMonth: 5 },
      { id: "s2", name: "Спортзал", expectedAmount: 80000, billingDay: 10 },
    ],
    manualAssets: [
      { id: "a1", name: "Депозит", amount: 50000, currency: "UAH" },
    ],
    merchantRules: [],
    hiddenTransactions: [],
    ...extra,
  } as never);
}

const list = (kind: string) =>
  listFinykItems({ name: "list_finyk_items", input: { kind } } as never);
const sub = (input: Record<string, unknown>) =>
  editSubscription({ name: "edit_subscription", input } as never);
const asset = (input: Record<string, unknown>) =>
  editAsset({ name: "edit_asset", input } as never);

beforeEach(() => {
  vi.clearAllMocks();
  seed();
});
afterEach(() => clearFinykSqliteCache());

it("відрізняє незавантажені локальні дані від порожнього списку", () => {
  clearFinykSqliteCache();
  expect(list("subscriptions")).toBe(FINYK_COLD_CACHE_MESSAGE);
  expect(sub({ sub_id: "s1", amount: 1 })).toBe(FINYK_COLD_CACHE_MESSAGE);
  expect(asset({ asset_id: "a1", amount: 1 })).toBe(FINYK_COLD_CACHE_MESSAGE);
  expect(write).not.toHaveBeenCalled();
});

describe("listFinykItems", () => {
  it("показує категорії правил і повідомляє про ліміт результатів", () => {
    seed({
      merchantRules: Array.from({ length: 31 }, (_, index) => ({
        id: `rule-${index}`,
        label: `Магазин ${index}`,
        categoryId: index === 1 ? "imported-category" : "food",
      })),
    });
    const result = list("merchant_rules");
    expect(result).toContain("Магазин 0 (id:rule-0) → Продукти");
    expect(result).toContain("Магазин 1 (id:rule-1) → imported-category");
    expect(result).toContain("(показано 30 з 31)");
    expect(result).not.toContain("id:rule-30");
  });

  it("підписки з id, сумою і днем (гривні й копійки)", () => {
    const out = list("subscriptions") as string;
    expect(out).toContain("Netflix (id:s1)");
    expect(out).toContain("Спортзал (id:s2)");
    expect(out).toContain("800");
  });

  it("підписка показує наступне списання, а без операцій не вигадує останнє", () => {
    const out = list("subscriptions") as string;
    expect(out).toMatch(
      /Netflix[^;]*наступне списання \d{2}\.\d{2} \((через \d+ дн\.|сьогодні)\)/,
    );
    expect(out).toMatch(/Спортзал[^;]*наступне списання \d{2}\.\d{2}/);
    expect(out).not.toContain("останнє списання");
  });

  it("підписка зі списанням за ключовим словом показує останнє списання", () => {
    const d = new Date();
    const iso = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
    seed({
      subscriptions: [
        {
          id: "s3",
          name: "Спотіфай",
          expectedAmount: 9900,
          billingDay: 3,
          keyword: "spotify",
        },
      ],
      manualExpenses: [
        {
          id: "m1",
          date: iso,
          amount: 99,
          description: "SPOTIFY AB",
          category: "subs",
        },
      ],
    });
    const out = list("subscriptions") as string;
    expect(out).toContain("останнє списання");
  });

  it("активи з id", () => {
    expect(list("assets")).toContain("Депозит (id:a1)");
  });

  it("порожні списки кажуть про це прямо", () => {
    seed({ subscriptions: [], manualAssets: [] });
    expect(list("subscriptions")).toBe("Підписок немає.");
    expect(list("assets")).toContain("немає");
    expect(list("merchant_rules")).toContain("немає");
    expect(list("hidden")).toContain("немає");
  });

  it("приховані й виключені перелічені окремо", () => {
    seed({ hiddenTransactions: ["tx1"], excludedStatTxIds: ["tx2"] });
    const out = list("hidden") as string;
    expect(out).toContain("Приховані: tx1");
    expect(out).toContain("Не враховуються в статистиці: tx2");
  });

  it("невідомий kind", () => {
    expect(list("zzz")).toContain("Потрібен kind");
  });
});

describe("editSubscription", () => {
  it.each([
    [0.001, "Сума підписки після округлення має бути не меншою за 1 копійку."],
    [1e308, "Сума підписки завелика для точного запису в копійках."],
  ])(
    "відхиляє суму %s, яку неможливо записати в додатних копійках",
    (amount, error) => {
      expect(sub({ sub_id: "s1", amount, name: "Нова назва" })).toBe(error);
      expect(write).not.toHaveBeenCalled();

      expect(sub({ sub_id: "s1", amount: 0.009 })).toMatchObject({
        result: expect.stringContaining("0,01 грн"),
      });
      expect(write).toHaveBeenCalledTimes(1);
      const subscriptions = write.mock.lastCall?.[1];
      expect(subscriptions).toEqual([
        { id: "s1", name: "Netflix", expectedAmount: 1, dayOfMonth: 5 },
        { id: "s2", name: "Спортзал", expectedAmount: 80000, billingDay: 10 },
      ]);
    },
  );

  it("оновлює назву й день списання, зберігаючи суму старої підписки", () => {
    expect(
      sub({ sub_id: "s1", name: " Netflix Premium ", day_of_month: 31 }),
    ).toMatchObject({ result: expect.stringContaining("день 31") });
    expect(write).toHaveBeenCalledWith("finyk_subs", [
      { id: "s1", name: "Netflix Premium", amount: 250, billingDay: 31 },
      { id: "s2", name: "Спортзал", expectedAmount: 80000, billingDay: 10 },
    ]);
  });

  it("суму пише в expectedAmount у копійках і знімає стару гривневу amount", () => {
    sub({ sub_id: "s1", amount: 300 });
    sub({ sub_id: "s2", amount: 900 });
    const first = write.mock.calls[0]![1] as Array<Record<string, unknown>>;
    const s1 = first.find((s) => s["id"] === "s1")!;
    expect(s1["expectedAmount"]).toBe(30000);
    expect(s1).not.toHaveProperty("amount");
    const second = write.mock.calls[1]![1] as Array<Record<string, unknown>>;
    expect(second.find((s) => s["id"] === "s2")!["expectedAmount"]).toBe(90000);
  });

  it("keyword: задає, знімає порожнім рядком, undo повертає", () => {
    const out = sub({
      sub_id: "s1",
      keyword: " netflix ",
    }) as ChatActionUndoableResult;
    expect(out.result).toContain("ключове слово «netflix»");
    const set = write.mock.calls[0]![1] as Array<Record<string, unknown>>;
    expect(set.find((s) => s["id"] === "s1")!["keyword"]).toBe("netflix");
    seed({
      subscriptions: [{ id: "s1", name: "Netflix", keyword: "netflix" }],
    });
    sub({ sub_id: "s1", keyword: "" });
    const cleared = write.mock.calls[1]![1] as Array<Record<string, unknown>>;
    expect(cleared[0]).not.toHaveProperty("keyword");
    out.undo?.();
    expect(write).toHaveBeenCalledTimes(3);
  });

  it("remove видаляє, undo повертає", () => {
    const out = sub({ sub_id: "s1", remove: true }) as ChatActionUndoableResult;
    expect(write.mock.calls[0]![1]).toHaveLength(1);
    seed({ subscriptions: [{ id: "s2", name: "Спортзал" }] });
    out.undo?.();
    expect((write.mock.calls[1]![1] as unknown[]).length).toBe(2);
  });

  it("відмови без запису", () => {
    expect(sub({ sub_id: "nope", amount: 1 })).toContain("Не знайшов підписку");
    expect(sub({ sub_id: "s1" })).toContain("Не вказано");
    expect(sub({ sub_id: "s1", amount: -5 })).toContain("додатною");
    expect(sub({ sub_id: "s1", day_of_month: 40 })).toContain("від 1 до 31");
    expect(write).not.toHaveBeenCalled();
  });
});

describe("editAsset", () => {
  it("змінює суму, undo повертає попередній стан", () => {
    const out = asset({
      asset_id: "a1",
      amount: 60000,
    }) as ChatActionUndoableResult;
    const saved = write.mock.calls[0]![1] as Array<Record<string, unknown>>;
    expect(saved[0]!["amount"]).toBe(60000);
    out.undo?.();
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("видаляє актив", () => {
    asset({ asset_id: "a1", remove: true });
    expect(write.mock.calls[0]![1]).toEqual([]);
  });

  it("скасування видалення не дублює актив, уже відновлений на іншому пристрої", () => {
    const removed = asset({
      asset_id: "a1",
      remove: true,
    }) as ChatActionUndoableResult;
    seed({ manualAssets: [] });
    removed.undo?.();
    expect(write).toHaveBeenLastCalledWith("finyk_assets", [
      { id: "a1", name: "Депозит", amount: 50000, currency: "UAH" },
    ]);
    seed();
    removed.undo?.();
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("відмови без запису", () => {
    expect(asset({ asset_id: "x", amount: 1 })).toContain("Не знайшов актив");
    expect(asset({ asset_id: "a1" })).toContain("Не вказано");
    expect(asset({ asset_id: "a1", amount: 0 })).toContain("додатною");
    expect(write).not.toHaveBeenCalled();
  });
});

describe("списки змішаних даних Finyk", () => {
  it.each([
    {
      label: "прихована",
      state: { hiddenTransactions: ["manual_expense"] },
      heading: "Приховані",
      absent: "Не враховуються в статистиці",
    },
    {
      label: "виключена зі статистики",
      state: { excludedStatTxIds: ["manual_expense"] },
      heading: "Не враховуються в статистиці",
      absent: "Приховані",
    },
  ])(
    "знаходить підпис ручного запису через збережений ключ, коли операція $label",
    ({ state, heading, absent }) => {
      seed({
        ...state,
        manualExpenses: [
          { id: "expense", amount: 80.5, description: "Книгарня" },
        ],
      });

      const result = list("hidden");
      expect(result).toContain(
        `${heading}: manual_expense «Книгарня» на 80,5 грн`,
      );
      expect(result).not.toContain(absent);
    },
  );

  it("повертає запасні назву та валюту ручного активу, зберігаючи точну суму", () => {
    seed({ manualAssets: [{ id: "legacy-asset", amount: 123.45 }] });
    expect(list("assets")).toBe(
      "Активи: без назви (id:legacy-asset) · 123,45 UAH",
    );
  });

  it("використовує канонічну суму й день, якщо старий рядок містить обидва формати", () => {
    seed({
      subscriptions: [
        {
          id: "mixed",
          name: "Хмара",
          amount: 17,
          expectedAmount: 1250,
          dayOfMonth: 2,
          billingDay: 7,
        },
        { id: "unknown", billingDay: 35 },
      ],
    });
    const out = list("subscriptions");
    expect(out).toContain("Хмара (id:mixed) · 12,5 грн · 7-го числа");
    expect(out).toContain("без назви (id:unknown) · наступне списання");
    expect(out).not.toContain("17 грн");
    expect(out).not.toContain("35-го числа");
  });
});

describe("відкат змін Finyk із холодним кешем", () => {
  it.each([
    {
      label: "редагування підписки",
      run: () => sub({ sub_id: "s1", amount: 310 }),
    },
    {
      label: "видалення підписки",
      run: () => sub({ sub_id: "s1", remove: true }),
    },
    {
      label: "редагування активу",
      run: () => asset({ asset_id: "a1", amount: 61000 }),
    },
    {
      label: "видалення активу",
      run: () => asset({ asset_id: "a1", remove: true }),
    },
  ])(
    "відхиляє $label, якщо актуальний список ще не завантажився",
    ({ label, run }) => {
      const out = run() as ChatActionUndoableResult;
      if (!out.undo) throw new Error("expected an undo action");
      const entry = {
        tool: "finyk",
        summary: label,
        undo: out.undo,
        at: Date.now(),
        consumed: false,
      };

      clearFinykSqliteCache();
      write.mockClear();

      let error: unknown;
      try {
        runEntryUndo(entry);
      } catch (cause) {
        error = cause;
      }
      expect(write).not.toHaveBeenCalled();
      expect(entry.consumed).toBe(false);
      expect(error).toEqual(new Error(FINYK_COLD_CACHE_MESSAGE));
    },
  );

  it("після завантаження кешу відновлює лише видалений актив поруч із новим", () => {
    const original = {
      id: "a1",
      name: "Депозит",
      amount: 50000,
      currency: "UAH",
    };
    const newAsset = {
      id: "a2",
      name: "Готівка",
      amount: 500,
      currency: "UAH",
    };
    const out = asset({
      asset_id: "a1",
      remove: true,
    }) as ChatActionUndoableResult;
    if (!out.undo) throw new Error("expected an undo action");
    const entry = {
      tool: "finyk",
      summary: out.result,
      undo: out.undo,
      at: Date.now(),
      consumed: false,
    };

    clearFinykSqliteCache();
    expect(() => runEntryUndo(entry)).toThrow(FINYK_COLD_CACHE_MESSAGE);
    seed({ manualAssets: [newAsset] });
    expect(runEntryUndo(entry)).toBe(true);
    expect(write.mock.calls).toEqual([
      ["finyk_assets", []],
      ["finyk_assets", [newAsset, original]],
    ]);
    expect(runEntryUndo(entry)).toBe(false);
  });
});
