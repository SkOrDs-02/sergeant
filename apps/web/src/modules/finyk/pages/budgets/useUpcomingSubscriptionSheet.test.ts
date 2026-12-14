// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const toastApi = vi.hoisted(() => ({
  captured: [] as { onUndo: () => void }[],
}));
vi.mock("@shared/hooks/useToast", () => ({ useToast: () => ({}) }));
vi.mock("@shared/lib/ui/undoToast", () => ({
  showUndoToast: (_t: unknown, opts: { onUndo: () => void }) => {
    toastApi.captured.push(opts);
    return 1;
  },
}));
vi.mock("../../hubRoutineSync", () => ({
  notifyFinykRoutineCalendarSync: () => {},
}));

import {
  SUBSCRIPTION_CATEGORY_ID,
  useUpcomingSubscriptionSheet,
} from "./useUpcomingSubscriptionSheet";
import type { Subscription } from "../../hooks/useStorage.types";

const NOW = Date.parse("2026-12-14T12:00:00+02:00");
const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);

const sub: Subscription = {
  id: "s1",
  name: "sh.systems",
  keyword: "",
  billingDay: 17,
  currency: "UAH",
  linkedTxId: "tx-nov",
};
const txs = [
  {
    id: "tx-nov",
    amount: -8_629,
    time: sec("2026-11-13T23:05:00+02:00"),
    description: "sh.systems",
  },
  {
    id: "tx-dec",
    amount: -8_629,
    time: sec("2026-12-13T23:07:00+02:00"),
    description: "sh.systems",
  },
];
const flow = {
  id: "sub-s1",
  title: "sh.systems",
  hint: "через 3 дні",
  dueDate: new Date(2026, 11, 17),
  amount: 86.29,
  currency: "₴",
};

function setup(txCategories: Record<string, string | undefined> = {}) {
  const updateSubscription = vi.fn();
  const overrideCategory = vi.fn();
  const setSubscriptions = vi.fn();
  const onRequestEdit = vi.fn();
  const hook = renderHook(() =>
    useUpcomingSubscriptionSheet({
      plannedFlows: [flow],
      subscriptions: [sub],
      transactions: txs,
      nowMs: NOW,
      updateSubscription,
      setSubscriptions,
      txCategories,
      overrideCategory,
      onRequestEdit,
    }),
  );
  return {
    hook,
    updateSubscription,
    overrideCategory,
    setSubscriptions,
    onRequestEdit,
  };
}

describe("useUpcomingSubscriptionSheet", () => {
  it("рядок отримує підказку «схоже, вже сплачено», розклад не змінюється", () => {
    const { hook } = setup();
    expect(hook.result.current.flowsWithHints[0]?.hint).toBe(
      "через 3 дні · схоже, вже сплачено",
    );
  });

  it("вибір кандидата привʼязує операцію, запамʼятовує слово і ставить категорію; undo все повертає", () => {
    const { hook, updateSubscription, overrideCategory } = setup();
    act(() => hook.result.current.open("sub-s1"));
    const sheet = hook.result.current.sheet;
    expect(sheet.open).toBe(true);
    expect(sheet.candidates.map((c) => c.tx.id)).toEqual(["tx-dec"]);
    expect(sheet.canRemember).toBe(true);

    act(() => sheet.onPick(sheet.candidates[0]!.tx, "sh.systems"));
    expect(updateSubscription).toHaveBeenCalledWith("s1", {
      linkedTxId: "tx-dec",
      keyword: "sh.systems",
    });
    expect(overrideCategory).toHaveBeenCalledWith(
      "tx-dec",
      SUBSCRIPTION_CATEGORY_ID,
    );
    expect(hook.result.current.sheet.open).toBe(false);

    act(() => toastApi.captured.at(-1)!.onUndo());
    expect(updateSubscription).toHaveBeenLastCalledWith("s1", {
      linkedTxId: "tx-nov",
      keyword: "",
    });
    expect(overrideCategory).toHaveBeenLastCalledWith("tx-dec", null);
  });

  it("ручну категорію людини не перезаписує", () => {
    const { hook, overrideCategory } = setup({ "tx-dec": "food" });
    act(() => hook.result.current.open("sub-s1"));
    const sheet = hook.result.current.sheet;
    act(() => sheet.onPick(sheet.candidates[0]!.tx, null));
    expect(overrideCategory).not.toHaveBeenCalled();
  });

  it("«Редагувати» передає id підписки і закриває шторку", () => {
    const { hook, onRequestEdit } = setup();
    act(() => hook.result.current.open("sub-s1"));
    act(() => hook.result.current.sheet.onEdit());
    expect(onRequestEdit).toHaveBeenCalledWith("s1");
    expect(hook.result.current.sheet.open).toBe(false);
  });
});
