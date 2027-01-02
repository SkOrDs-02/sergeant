// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { toKyivISODate } from "@sergeant/shared";
import type { ManualExpense } from "@sergeant/finyk-domain/domain/personalization";
import {
  buildDuplicatePrefill,
  prefillSheetProps,
  useManualExpenseDuplicate,
  useRepeatExpense,
} from "./useManualExpenseDuplicate";

describe("«Дублювати» ручну операцію", () => {
  it("prefill: сума (модуль), назва, категорія, тип, рахунок, теги; дата сьогодні", () => {
    expect(
      buildDuplicatePrefill(
        {
          id: "m1",
          date: "2026-01-01T10:00:00.000Z",
          description: "Аванс",
          amount: 1500,
          category: "salary",
          kind: "income",
          account: "cash",
        },
        ["робота"],
      ),
    ).toEqual({
      category: "salary",
      description: "Аванс",
      amount: 1500,
      kind: "income",
      account: "cash",
      tags: ["робота"],
      date: toKyivISODate(),
    });
  });

  it("витрата без рахунку: kind=expense, account=null", () => {
    const p = buildDuplicatePrefill(
      { id: "m2", date: "2026-01-01", amount: -50 },
      [],
    );
    expect(p.kind).toBe("expense");
    expect(p.account).toBeNull();
    expect(p.amount).toBe(50);
  });

  it("startDuplicate відкриває форму й заповнює prefill; clearPrefill скидає", () => {
    const open = vi.fn();
    const { result } = renderHook(() =>
      useManualExpenseDuplicate({ openAddSheet: open }),
    );
    act(() =>
      result.current.startDuplicate(
        { id: "m1", date: "2026-01-01", amount: 10, description: "Кава" },
        ["a"],
      ),
    );
    expect(open).toHaveBeenCalledTimes(1);
    expect(result.current.prefill?.description).toBe("Кава");
    act(() => result.current.clearPrefill());
    expect(result.current.prefill).toBeNull();
  });

  it("бере валютну суму оригіналу, а рахунок і теги передає окремо", () => {
    const expense: ManualExpense = {
      id: "d1",
      date: "2026-01-01",
      amount: 516,
      fx: { currency: "USD", amount: 12, uahPerUnit: 43 },
    };
    const open = vi.fn();
    const { result } = renderHook(() =>
      useManualExpenseDuplicate({ openAddSheet: open }),
    );

    act(() =>
      result.current.duplicateEditing(expense, { manual_d1: ["подорож"] }),
    );

    expect(open).toHaveBeenCalledOnce();
    expect(result.current.sheetProps).toMatchObject({
      initialAmount: 12,
      initialCurrency: "USD",
      initialAccount: null,
      initialTags: ["подорож"],
    });
  });

  it("дублювання старого запису з нульовою сумою та без тегів не додає тегів", () => {
    const open = vi.fn();
    const { result } = renderHook(() =>
      useManualExpenseDuplicate({ openAddSheet: open }),
    );

    act(() =>
      result.current.duplicateEditing(
        { id: "old", date: "2026-01-01", amount: 0 },
        {},
      ),
    );

    expect(result.current.sheetProps).toMatchObject({
      initialAmount: 0,
      initialTags: [],
    });
  });

  it("повтор бере поточні дані й теги з рядка та ігнорує надходження", () => {
    const expense: ManualExpense = { id: "e1", date: "2026-01-01", amount: 60 };
    const income: ManualExpense = { ...expense, id: "i1", kind: "income" };
    const duplicate = vi.fn();
    const { result } = renderHook(() =>
      useRepeatExpense(
        {
          manualExpenses: [expense, income],
          txTags: { manual_e1: ["сніданок"] },
        },
        duplicate,
      ),
    );
    act(() => {
      result.current?.("missing");
      result.current?.(income.id);
      result.current?.(expense.id);
    });

    expect(duplicate).toHaveBeenCalledExactlyOnceWith(expense, ["сніданок"]);
  });

  it("повтор доступний лише з обробником, а відсутні теги стають порожнім списком", () => {
    const storage = {
      manualExpenses: [{ id: "e1", date: "2026-01-01", amount: 60 }],
    };
    const duplicate = vi.fn();
    const { result, rerender } = renderHook(
      (handler: typeof duplicate | undefined) =>
        useRepeatExpense(storage, handler),
      { initialProps: undefined },
    );
    expect(result.current).toBeUndefined();

    rerender(duplicate);
    act(() => result.current?.("e1"));

    expect(duplicate).toHaveBeenCalledExactlyOnceWith(
      storage.manualExpenses[0],
      [],
    );
  });

  it("залишає суму порожньою для prefill без суми", () => {
    const prefill = buildDuplicatePrefill(
      { id: "e1", date: "2026-01-01", amount: 60 },
      [],
    );
    expect(prefillSheetProps({ ...prefill, amount: null })).not.toHaveProperty(
      "initialAmount",
    );
  });
});
