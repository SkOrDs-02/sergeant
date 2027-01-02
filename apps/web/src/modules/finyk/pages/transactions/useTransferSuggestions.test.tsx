// @vitest-environment jsdom
// Status: Active
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { INTERNAL_TRANSFER_ID } from "@sergeant/finyk-domain/constants";
import { transferSuggestionPairKey } from "@sergeant/finyk-domain/domain/transferMatching";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import {
  FINYK_TRANSFER_SUGGESTION_REJECTED_KEY,
  FINYK_TRANSFER_SUGGESTION_REJECTED_TX_KEY,
  FINYK_TRANSFER_SUGGESTION_SNOOZED_KEY,
} from "@sergeant/finyk-domain/storage-keys";
import { getKyivDayKey } from "@shared/lib/time/kyivTime";
import {
  markStorageBooting,
  markStorageReady,
} from "../../../../core/db/storageReady";
import {
  useTransferSuggestions,
  type UseTransferSuggestionsArgs,
} from "./useTransferSuggestions";

function transaction(id: string, amount: number, time: number): Transaction {
  return {
    id,
    accountId: id,
    amount,
    time,
    date: new Date(time * 1000).toISOString(),
    description: "Переказ між картками",
    categoryId: "other",
    currencyCode: 980,
    mcc: 0,
    type: amount < 0 ? "expense" : "income",
    source: "mono",
    manual: false,
    _accountId: id,
    _manual: false,
    _source: "monobank",
  };
}

const debit = transaction("debit", -125_000, 1_000);
const credit = transaction("credit", 125_000, 1_060);
const debit2 = transaction("debit2", -225_000, 1_120);
const credit2 = transaction("credit2", 225_000, 1_180);

function setup(
  activeTx = [debit, credit],
  storageReady = true,
  jars?: UseTransferSuggestionsArgs["jars"],
) {
  const overrideCategory = vi.fn();
  const hook = renderHook(
    (ready) =>
      useTransferSuggestions({
        storageReady: ready,
        activeTx,
        hiddenTxIds: [],
        txCategories: {},
        jars,
        overrideCategory,
      }),
    { initialProps: storageReady },
  );
  return { ...hook, overrideCategory };
}

describe("useTransferSuggestions", () => {
  beforeEach(() => {
    localStorage.clear();
    markStorageReady();
  });

  it.each([
    FINYK_TRANSFER_SUGGESTION_REJECTED_KEY,
    FINYK_TRANSFER_SUGGESTION_REJECTED_TX_KEY,
  ])("ігнорує пошкоджений список під час прогріву: %s", (key) => {
    markStorageBooting();
    const { result, rerender } = setup(undefined, false);
    expect(result.current.suggestions).toEqual([]);
    localStorage.setItem(key, JSON.stringify({ invalid: true }));

    act(() => markStorageReady());
    rerender(true);

    expect(result.current.suggestions).toHaveLength(1);
  });

  it("не повертає відхилену операцію після повторного відкриття", () => {
    const { result, unmount } = setup();
    const [suggestion] = result.current.suggestions;
    expect(suggestion).toBeDefined();
    act(() => result.current.reject(suggestion!));
    expect(result.current.suggestions).toEqual([]);
    expect(
      JSON.parse(
        localStorage.getItem(FINYK_TRANSFER_SUGGESTION_REJECTED_TX_KEY)!,
      ),
    ).toEqual(["debit", "credit"]);
    unmount();

    const nextCredit = transaction("new-credit", debit.amount * -1, 1_062);
    expect(setup([debit, nextCredit]).result.current.suggestions).toEqual([]);
  });

  it("зберігає коректні відмови зі змішаного списку", () => {
    localStorage.setItem(
      FINYK_TRANSFER_SUGGESTION_REJECTED_TX_KEY,
      JSON.stringify([null, "debit", 42, ""]),
    );
    const { result } = setup([debit, credit, debit2, credit2]);
    expect(
      result.current.suggestions.map(({ outgoing }) => outgoing.id),
    ).toEqual(["debit2"]);
    act(() => result.current.reject(result.current.suggestions[0]!));

    expect(
      JSON.parse(
        localStorage.getItem(FINYK_TRANSFER_SUGGESTION_REJECTED_TX_KEY)!,
      ),
    ).toEqual(["debit", "debit2", "credit2"]);
  });

  it("підтверджує всі наявні пари з категорією внутрішнього переказу", () => {
    const { result, overrideCategory } = setup([
      debit,
      credit,
      debit2,
      credit2,
    ]);
    expect(result.current.suggestions).toHaveLength(2);

    act(() => result.current.confirmAll());

    expect(overrideCategory.mock.calls).toEqual([
      ["debit2", INTERNAL_TRANSFER_ID],
      ["credit2", INTERNAL_TRANSFER_ID],
      ["debit", INTERNAL_TRANSFER_ID],
      ["credit", INTERNAL_TRANSFER_ID],
    ]);
  });

  it("пропонує пару з відомою банкою, навіть коли в описах немає маркера переказу", () => {
    const neutral = [
      { ...debit, description: "Списання" },
      { ...credit, description: "Надходження" },
    ];
    expect(setup(neutral).result.current.suggestions).toEqual([]);
    const { result } = setup(neutral, true, [{}, { monoJarId: credit.id }]);
    expect(result.current.suggestions.map(transferSuggestionPairKey)).toEqual([
      "debit:credit",
    ]);
  });

  it("відкладення порожньої черги не записує стан", () => {
    const { result } = setup([]);

    act(() => result.current.snoozeAll());

    expect(
      localStorage.getItem(FINYK_TRANSFER_SUGGESTION_SNOOZED_KEY),
    ).toBeNull();
  });

  it("відкладає пропозицію на київську добу й очищає сторонній формат відкладень", () => {
    localStorage.setItem(
      FINYK_TRANSFER_SUGGESTION_SNOOZED_KEY,
      JSON.stringify("invalid"),
    );
    const { result, unmount } = setup();
    const [suggestion] = result.current.suggestions;
    expect(suggestion).toBeDefined();

    act(() => result.current.snooze(suggestion!));
    expect(result.current.suggestions).toEqual([]);
    expect(
      JSON.parse(localStorage.getItem(FINYK_TRANSFER_SUGGESTION_SNOOZED_KEY)!),
    ).toEqual({
      [transferSuggestionPairKey(suggestion!)]: getKyivDayKey(),
    });
    unmount();

    expect(setup().result.current.suggestions).toEqual([]);
  });

  it("відкладає наступну пару й зберігає чинне відкладення зі змішаного запису", () => {
    const today = getKyivDayKey();
    const previousPair = transferSuggestionPairKey({
      outgoing: debit,
      incoming: credit,
    });
    const nextPair = transferSuggestionPairKey({
      outgoing: debit2,
      incoming: credit2,
    });
    localStorage.setItem(
      FINYK_TRANSFER_SUGGESTION_SNOOZED_KEY,
      JSON.stringify({ [previousPair]: today, invalid: 42 }),
    );
    const { result } = setup([debit, credit, debit2, credit2]);
    expect(result.current.suggestions.map(transferSuggestionPairKey)).toEqual([
      nextPair,
    ]);

    act(() => result.current.snoozeAll());

    expect(result.current.suggestions).toEqual([]);
    expect(
      JSON.parse(localStorage.getItem(FINYK_TRANSFER_SUGGESTION_SNOOZED_KEY)!),
    ).toEqual({
      [previousPair]: today,
      [nextPair]: today,
    });
  });
});
