// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { DebtPaymentSuggestions } from "../components/DebtPaymentSuggestions";
import {
  useDebtPaymentSuggestions,
  type UseDebtPaymentSuggestionsArgs,
} from "./useDebtPaymentSuggestions";

const tx = (id: string, uah: number, description = "Від: Саша Предущенко") =>
  ({ id, amount: uah * 100, description, time: 1_798_000_000 }) as Transaction;
const sasha = { id: "r1", name: "Саша предущенко", amount: 10_000 };

const run = (over: Partial<UseDebtPaymentSuggestionsArgs> = {}) =>
  renderHook(() =>
    useDebtPaymentSuggestions({
      kinds: "all",
      manualDebts: [],
      receivables: [sasha],
      pool: [tx("a", 10_000), tx("b", 500, "Від: Олена К.")],
      excludedTxIds: new Set(),
      enabled: true,
      ...over,
    }),
  ).result.current.suggestions.map((s) => [s.item.id, s.tx.id]);

describe("useDebtPaymentSuggestions", () => {
  it("пропонує лише операцію з імʼям боржника", () => {
    expect(run()).toEqual([["r1", "a"]]);
  });

  it("мовчить про виключені, невидимі, відхилені й чужі секції", () => {
    expect(run({ excludedTxIds: new Set(["a"]) })).toEqual([]);
    expect(run({ skipTxIds: new Set(["a"]) })).toEqual([]);
    expect(run({ visibleTx: [] })).toEqual([]);
    expect(run({ kinds: "debt" })).toEqual([]);
    expect(run({ enabled: false })).toEqual([]);
    expect(
      run({ receivables: [{ ...sasha, autoLinkDismissedTxIds: ["a"] }] }),
    ).toEqual([]);
  });

  it("погашені й архівні борги не пропонує", () => {
    const paid = {
      ...sasha,
      linkedTxIds: ["old"],
      txLinks: { old: { role: "payment" as const, amount: 10_000 } },
    };
    expect(run({ receivables: [paid] })).toEqual([]);
    expect(
      run({ receivables: [{ ...sasha, archivedAt: "2026-12-01" }] }),
    ).toEqual([]);
  });

  it("одна операція йде одному боргу; привʼязана до іншого не йде нікому", () => {
    const twin = { ...sasha, id: "r2" };
    expect(run({ receivables: [sasha, twin] })).toEqual([["r1", "a"]]);
    expect(
      run({ receivables: [sasha, { ...twin, linkedTxIds: ["a"] }] }),
    ).toEqual([]);
  });
});

describe("DebtPaymentSuggestions", () => {
  it("питає про борг і віддає відповідь; суму ховає", () => {
    const s = { kind: "receivable" as const, item: sasha, tx: tx("a", 10_000) };
    const onAccept = vi.fn();
    const onReject = vi.fn();
    render(
      <DebtPaymentSuggestions
        suggestions={[s]}
        showBalance={false}
        onAccept={onAccept}
        onReject={onReject}
      />,
    );
    expect(
      screen.getByText("Це повернення боргу «Саша предущенко»?"),
    ).toBeInTheDocument();
    expect(screen.getByText(/••••/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Так, привʼязати"));
    fireEvent.click(screen.getByText("Ні"));
    expect(onAccept).toHaveBeenCalledWith(s);
    expect(onReject).toHaveBeenCalledWith(s);
  });
});
