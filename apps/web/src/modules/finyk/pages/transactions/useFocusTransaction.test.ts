// @vitest-environment jsdom
import { renderHook, act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeTransaction } from "@sergeant/finyk-domain/domain/transactions";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { useFocusTransaction } from "./useFocusTransaction";

vi.mock("../../hooks/useFinykStatTransactions", () => ({
  useFinykMirrorTransactions: () => [],
}));
const onUnavailable = vi.hoisted(() => vi.fn());
vi.mock("@shared/hooks/useToast", () => ({
  useToast: () => ({ info: onUnavailable }),
}));
const usd = normalizeTransaction({
  time: 1800000000,
  id: "card-usd",
  accountCurrencyCode: 840,
  amount: -500,
});
function setup() {
  vi.useFakeTimers();
  const openBankTransaction = vi.fn(),
    onConsumed = vi.fn();
  onUnavailable.mockClear();
  const props = {
    focusTxId: usd.id as string | null,
    realTx: [] as Transaction[],
    historyTx: [],
    manualExpenses: [],
    openManualExpense: undefined,
    openBankTransaction,
    onConsumed,
  };
  const { rerender } = renderHook(useFocusTransaction, { initialProps: props });
  return { props, rerender, openBankTransaction, onConsumed, onUnavailable };
}
describe("Monobank з повідомлення", () => {
  afterEach(() => vi.useRealTimers());
  it("чекає потрібну валютну операцію і дозволяє повторний перехід після закриття", () => {
    const { rerender, props, openBankTransaction, onConsumed, onUnavailable } =
      setup();
    rerender({ ...props, realTx: [{ ...usd, id: "other" }] });
    expect(openBankTransaction).not.toHaveBeenCalled();
    const ready = { ...props, realTx: [usd] };
    rerender(ready);
    rerender(ready);
    expect(openBankTransaction).toHaveBeenCalledExactlyOnceWith(usd);
    rerender({ ...ready, focusTxId: null });
    rerender(ready);
    expect(onConsumed).toHaveBeenCalledTimes(2);
    act(() => {
      vi.advanceTimersByTime(12000);
    });
    expect(onUnavailable).not.toHaveBeenCalled();
  });
  it("після тайм-ауту залишає список і не відкриває запізнілу операцію", () => {
    const { rerender, props, openBankTransaction, onConsumed, onUnavailable } =
      setup();
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    rerender({ ...props, realTx: [usd] });
    expect(onConsumed).toHaveBeenCalledTimes(1);
    expect(onUnavailable).toHaveBeenCalledTimes(1);
    expect(openBankTransaction).not.toHaveBeenCalled();
  });
  it("інша дія припиняє очікування", () => {
    const { rerender, props, openBankTransaction, onConsumed, onUnavailable } =
      setup();
    act(() => {
      window.dispatchEvent(new Event("pointerdown"));
    });
    rerender({ ...props, realTx: [usd] });
    act(() => {
      vi.advanceTimersByTime(12000);
    });
    expect(onConsumed).toHaveBeenCalledTimes(1);
    expect(onUnavailable).not.toHaveBeenCalled();
    expect(openBankTransaction).not.toHaveBeenCalled();
  });
});
