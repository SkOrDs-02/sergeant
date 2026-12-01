// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { toKyivISODate } from "@sergeant/shared";
import {
  buildDuplicatePrefill,
  useManualExpenseDuplicate,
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
});
