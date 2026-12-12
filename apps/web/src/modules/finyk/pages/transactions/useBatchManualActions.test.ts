// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { ManualExpense } from "@sergeant/finyk-domain/domain/personalization";
import {
  manualCountPhrase,
  manualRecordsPhrase,
  useBatchManualActions,
  type UseBatchManualActionsParams,
} from "./useBatchManualActions";

function mkToast() {
  return {
    show: vi.fn().mockReturnValue(1),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
  } as unknown as UseBatchManualActionsParams["toast"];
}

const M1: ManualExpense = {
  id: "m1",
  date: "2026-06-01T10:00:00.000Z",
  amount: 100,
  description: "Кава",
};
const M2: ManualExpense = {
  id: "m2",
  date: "2026-06-02T10:00:00.000Z",
  amount: 50,
  account: "cash",
};

function setup(overrides: Partial<UseBatchManualActionsParams> = {}) {
  const params: UseBatchManualActionsParams = {
    selectedIds: new Set(["manual_m1", "bank-1", "manual_m2"]),
    excludedStatTxIds: [],
    toggleExcludeFromStats: vi.fn(),
    manualExpenses: [M1, M2],
    removeManualExpense: vi.fn(() => []),
    addManualExpense: vi.fn(),
    exitSelectMode: vi.fn(),
    toast: mkToast(),
    ...overrides,
  };
  return { params, ...renderHook(() => useBatchManualActions(params)) };
}

describe("useBatchManualActions", () => {
  it("рахує лише ручні записи вибору й узгоджує слова", () => {
    const { result } = setup();
    expect(result.current.selectedManual.map((e) => e.id)).toEqual([
      "m1",
      "m2",
    ]);
    expect(result.current.canDeleteManual).toBe(true);
    expect(manualCountPhrase(1)).toBe("1 ручний");
    expect(manualCountPhrase(3)).toBe("3 ручні");
    expect(manualCountPhrase(5)).toBe("5 ручних");
    expect(manualRecordsPhrase(3)).toBe("3 ручні записи");
  });

  it("без ручних у виборі видалення недоступне", () => {
    const { result } = setup({ selectedIds: new Set(["bank-1"]) });
    expect(result.current.canDeleteManual).toBe(false);
  });

  it("видаляє лише ручні й повертає всі за «Скасувати»", () => {
    const removeManualExpense = vi.fn(() => []);
    const addManualExpense = vi.fn();
    const { result, params } = setup({ removeManualExpense, addManualExpense });
    act(() => result.current.setDeleteConfirm(true));
    act(() => result.current.applyBatchDelete());
    expect(removeManualExpense).toHaveBeenCalledTimes(2);
    expect(removeManualExpense).toHaveBeenCalledWith("m1");
    expect(removeManualExpense).toHaveBeenCalledWith("m2");
    expect(params.exitSelectMode).toHaveBeenCalled();
    expect(result.current.deleteConfirm).toBe(false);
    const show = (params.toast.show as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(show?.[0]).toBe("Видалено 2 ручні записи");
    const action = show?.[3] as { onClick: () => void };
    action.onClick();
    expect(addManualExpense).toHaveBeenCalledTimes(2);
    expect(addManualExpense).toHaveBeenCalledWith(M1, []);
  });

  it("«Повернути у статистику»: лише явно виключені, undo виключає знову", () => {
    const toggle = vi.fn();
    const { result, params } = setup({
      selectedIds: new Set(["a", "b"]),
      excludedStatTxIds: ["a", "b"],
      toggleExcludeFromStats: toggle,
    });
    expect(result.current.allSelectedExcluded).toBe(true);
    act(() => result.current.applyBatchInclude());
    expect(toggle).toHaveBeenCalledTimes(2);
    const show = (params.toast.show as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(show?.[0]).toBe("Повернуто у статистику: 2 операції");
    (show?.[3] as { onClick: () => void }).onClick();
    expect(toggle).toHaveBeenCalledTimes(4);
  });

  it("змішаний вибір не вважається виключеним повністю", () => {
    const { result } = setup({
      selectedIds: new Set(["a", "b"]),
      excludedStatTxIds: ["a"],
    });
    expect(result.current.allSelectedExcluded).toBe(false);
  });
});
