// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { fireEvent } from "@testing-library/react";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import {
  REFUND_SUGGESTION_REJECTED_KEY,
  useRefundSuggestions,
  type UseRefundSuggestionsArgs,
} from "./useRefundSuggestions";
import { RefundSuggestionList } from "../pages/transactions/RefundSuggestionList";

const DAY = 86_400;
const T0 = Math.floor(new Date("2026-10-01T10:00:00Z").getTime() / 1000);

function tx(id: string, amount: number, time: number, description: string) {
  return {
    id,
    amount,
    time,
    description,
    accountId: "acc",
    _accountId: "acc",
  } as unknown as Transaction;
}

const SPEND = tx("spend", -50_000, T0, "Rozetka");
const REFUND = tx("refund", 20_000, T0 + 5 * DAY, "Повернення коштів Rozetka");
const POOL = [SPEND, REFUND];

function args(
  over: Partial<UseRefundSuggestionsArgs> = {},
): UseRefundSuggestionsArgs {
  return {
    storageReady: true,
    pool: POOL,
    visibleTx: POOL,
    hiddenTxIds: [],
    excludedTxIds: new Set(),
    skipTxIds: new Set(),
    excludedStatTxIds: [],
    toggleExcludeFromStats: vi.fn(),
    ...over,
  };
}

describe("useRefundSuggestions", () => {
  beforeEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("не пропонує повернення для пари «переказ людині і назад» (mcc 4829)", () => {
    const out = { ...tx("out", -100_000, T0, "Іван П."), mcc: 4829 };
    const back = { ...tx("back", 100_000, T0 + DAY, "Іван П."), mcc: 4829 };
    const pool = [out, back] as unknown as Transaction[];
    const { result } = renderHook(() =>
      useRefundSuggestions(args({ pool, visibleTx: pool })),
    );
    expect(result.current.suggestions).toHaveLength(0);
  });

  it("враховує ручну категорію «переказ людині» як виключення", () => {
    const base = [
      tx("spend2", -50_000, T0, "Rozetka"),
      tx("refund2", 20_000, T0 + 5 * DAY, "Повернення коштів Rozetka"),
    ];
    expect(
      renderHook(() =>
        useRefundSuggestions(args({ pool: base, visibleTx: base })),
      ).result.current.suggestions,
    ).toHaveLength(1);
    const { result } = renderHook(() =>
      useRefundSuggestions(
        args({
          pool: base,
          visibleTx: base,
          txCategories: { spend2: "p2p_transfer" },
        }),
      ),
    );
    expect(result.current.suggestions).toHaveLength(0);
  });

  it("пропонує часткове повернення до витрати того ж мерчанта", () => {
    const { result } = renderHook(() => useRefundSuggestions(args()));
    expect(result.current.suggestions).toHaveLength(1);
    expect(result.current.suggestions[0]?.refundTxId).toBe("refund");
    expect(result.current.suggestions[0]?.original.id).toBe("spend");
  });

  it("мовчить, поки сховище не прогріте, і для прихованих, виключених, чужих пар", () => {
    expect(
      renderHook(() => useRefundSuggestions(args({ storageReady: false })))
        .result.current.suggestions,
    ).toHaveLength(0);
    expect(
      renderHook(() => useRefundSuggestions(args({ hiddenTxIds: ["refund"] })))
        .result.current.suggestions,
    ).toHaveLength(0);
    expect(
      renderHook(() =>
        useRefundSuggestions(args({ excludedTxIds: new Set(["refund"]) })),
      ).result.current.suggestions,
    ).toHaveLength(0);
    expect(
      renderHook(() =>
        useRefundSuggestions(args({ skipTxIds: new Set(["spend"]) })),
      ).result.current.suggestions,
    ).toHaveLength(0);
    // Повернення поза поточним виглядом (інший місяць) не показується.
    expect(
      renderHook(() => useRefundSuggestions(args({ visibleTx: [SPEND] })))
        .result.current.suggestions,
    ).toHaveLength(0);
  });

  it("«Так» виключає повернення зі статистики один раз", () => {
    const toggle = vi.fn();
    const { result } = renderHook(() =>
      useRefundSuggestions(args({ toggleExcludeFromStats: toggle })),
    );
    act(() => result.current.confirm(result.current.suggestions[0]!));
    expect(toggle).toHaveBeenCalledWith("refund");
    const again = vi.fn();
    const { result: r2 } = renderHook(() =>
      useRefundSuggestions(
        args({ toggleExcludeFromStats: again, excludedStatTxIds: ["refund"] }),
      ),
    );
    act(() => r2.current.confirm(r2.current.suggestions[0]!));
    expect(again).not.toHaveBeenCalled();
  });

  it("«Так» ще й кладе маркер категорії оригіналу для кредиту", () => {
    const override = vi.fn();
    const { result } = renderHook(() =>
      useRefundSuggestions(
        args({ overrideCategory: override, txCategories: { spend: "food" } }),
      ),
    );
    act(() => result.current.confirm(result.current.suggestions[0]!));
    // Категорія береться з ВИТРАТИ (ручний override `food`), а не з повернення.
    expect(override).toHaveBeenCalledWith("refund", "refund:food");
  });

  it("«Так» без override-категорії: маркер за MCC витрати", () => {
    const override = vi.fn();
    const shop = {
      ...tx("spend", -50_000, T0, "Rozetka"),
      mcc: 5311,
    } as unknown as Transaction;
    const pool = [shop, REFUND];
    const { result } = renderHook(() =>
      useRefundSuggestions(
        args({ pool, visibleTx: pool, overrideCategory: override }),
      ),
    );
    act(() => result.current.confirm(result.current.suggestions[0]!));
    expect(override).toHaveBeenCalledWith("refund", "refund:shopping");
  });

  it("«Ні, не пропонувати» памʼятає пару на пристрої", () => {
    const { result, unmount } = renderHook(() => useRefundSuggestions(args()));
    act(() => result.current.reject(result.current.suggestions[0]!));
    expect(result.current.suggestions).toHaveLength(0);
    expect(
      JSON.parse(localStorage.getItem(REFUND_SUGGESTION_REJECTED_KEY) ?? "[]"),
    ).toEqual(["spend:refund"]);
    unmount();
    const fresh = renderHook(() => useRefundSuggestions(args()));
    expect(fresh.result.current.suggestions).toHaveLength(0);
  });
});

describe("RefundSuggestionList", () => {
  beforeEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("малює питання з мерчантом і сумою та віддає відповіді", () => {
    const { result } = renderHook(() => useRefundSuggestions(args()));
    const onConfirm = vi.fn();
    const onReject = vi.fn();
    render(
      <RefundSuggestionList
        suggestions={result.current.suggestions}
        showBalance
        onConfirm={onConfirm}
        onReject={onReject}
      />,
    );
    expect(
      screen.getByText(
        /Схоже на повернення за Rozetka 200 ₴: врахувати як повернення\?/,
      ),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /^Так, це повернення/ }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Ні, не пропонувати/ }),
    );
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onReject).toHaveBeenCalledTimes(1);
  });

  it("ховає суму, коли суми приховано", () => {
    const { result } = renderHook(() => useRefundSuggestions(args()));
    render(
      <RefundSuggestionList
        suggestions={result.current.suggestions}
        showBalance={false}
        onConfirm={vi.fn()}
        onReject={vi.fn()}
      />,
    );
    expect(screen.queryByText(/200 ₴/)).toBeNull();
    expect(screen.getByText(/Rozetka ••••/)).toBeInTheDocument();
  });
});
