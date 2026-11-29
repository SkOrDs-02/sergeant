/**
 * «Готівка на руках» (ADR-0076, фаза 1 спеки `finyk-analytics-v3.md`).
 *
 * Хук тримає стан рахунку в слоті `cashOnHand` (він їде в
 * `finyk_prefs.prefs_json` тим самим dual-write, що й правила мерчантів) і
 * рахує з нього похідне: баланс і набір банківських знять, що стали
 * переказом на готівку. Сама арифметика живе в `finyk-domain/domain/cashOnHand`.
 */
import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  computeCashBalanceMinor,
  createCashOnHand,
  findCashDepositTxIds,
  findCashFlowExcludedTxIds,
  findCashTransferTxIds,
  setCashFlowOption as setCashFlowOptionState,
  toggleCashCountAsExpense,
  toggleCashIgnoreDeposit,
  withCashAdjustment,
} from "@sergeant/finyk-domain/domain/cashOnHand";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { generatePrefixedId } from "@sergeant/shared";
import type { FinykStorageSlots } from "./useFinykStorageSlots";
import {
  readCashFlowOptions,
  type CashFlowOptionKey,
} from "../lib/cashFlowOptions";

export function useFinykCashOnHand(
  slots: Pick<
    FinykStorageSlots,
    "cashOnHand" | "setCashOnHand" | "manualExpenses"
  >,
  bankTxs: readonly Transaction[],
) {
  const { cashOnHand, setCashOnHand, manualExpenses } = slots;

  // Опції зворотного руху (внесення, часткова видача): за замовчуванням
  // вимкнені, див. `lib/cashFlowOptions.ts`.
  const cashFlowOptions = useMemo(
    () => readCashFlowOptions(cashOnHand),
    [cashOnHand],
  );

  const cashBalanceMinor = useMemo(
    () =>
      computeCashBalanceMinor({
        cash: cashOnHand,
        options: cashFlowOptions,
        bankTxs,
        manualExpenses,
      }),
    [cashOnHand, cashFlowOptions, bankTxs, manualExpenses],
  );

  // Внесення на картку для рядка журналу готівки (лише коли правило ввімкнено).
  const depositKey = useMemo(
    () =>
      JSON.stringify(
        cashFlowOptions?.countDeposits
          ? [...findCashDepositTxIds(bankTxs, cashOnHand)].sort()
          : [],
      ),
    [bankTxs, cashOnHand, cashFlowOptions],
  );
  const cashDepositTxIds = useMemo(
    () => new Set<string>(JSON.parse(depositKey) as string[]),
    [depositKey],
  );

  // Id, що виходять зі статистики за ввімкненими опціями (внесення, часткові
  // скасування). Споживач додає їх до excluded-set разом з `cashTransferTxIds`.
  const flowExcludedKey = useMemo(
    () =>
      JSON.stringify(
        [
          ...findCashFlowExcludedTxIds(bankTxs, cashOnHand, cashFlowOptions),
        ].sort(),
      ),
    [bankTxs, cashOnHand, cashFlowOptions],
  );
  const cashFlowExcludedTxIds = useMemo(
    () => new Set<string>(JSON.parse(flowExcludedKey) as string[]),
    [flowExcludedKey],
  );

  // Ключ-рядок замість Set у залежностях: дзеркало банку оновлюється після
  // кожного запиту, а набір знять майже ніколи не змінюється.
  const transferKey = useMemo(
    () =>
      JSON.stringify([...findCashTransferTxIds(bankTxs, cashOnHand)].sort()),
    [bankTxs, cashOnHand],
  );
  const cashTransferTxIds = useMemo(
    () => new Set<string>(JSON.parse(transferKey) as string[]),
    [transferKey],
  );

  // Усі `createdAt`, які бачила ця сесія (у т. ч. видаленого рахунку): новий
  // рахунок не повторює ідентичність попереднього (див. `uniqueCashCreatedAt`).
  const seenCreatedAt = useRef<Set<number>>(new Set());
  useEffect(() => {
    if (cashOnHand) seenCreatedAt.current.add(cashOnHand.createdAt);
  }, [cashOnHand]);

  const createCash = useCallback(
    (amountMinor: number) => {
      setCashOnHand(
        (prev) =>
          prev ??
          createCashOnHand(amountMinor, Date.now(), seenCreatedAt.current),
      );
    },
    [setCashOnHand],
  );

  const setCashActualAmount = useCallback(
    (actualMinor: number) => {
      if (!cashOnHand || cashBalanceMinor === null) return;
      setCashOnHand(
        withCashAdjustment(
          cashOnHand,
          cashBalanceMinor,
          actualMinor,
          Date.now(),
          generatePrefixedId("cash"),
        ),
      );
    },
    [cashOnHand, cashBalanceMinor, setCashOnHand],
  );

  const toggleCashCountAsExpenseTx = useCallback(
    (txId: string) => {
      setCashOnHand((prev) =>
        prev ? toggleCashCountAsExpense(prev, txId) : prev,
      );
    },
    [setCashOnHand],
  );

  // «Це не внесення готівки» / повернути внесення в облік.
  const toggleCashIgnoreDepositTx = useCallback(
    (txId: string) => {
      setCashOnHand((prev) =>
        prev ? toggleCashIgnoreDeposit(prev, txId) : prev,
      );
    },
    [setCashOnHand],
  );

  // Перемикач опції: `flowOptions` у стані готівки зберігає лише `true`.
  const setCashFlowOption = useCallback(
    (key: CashFlowOptionKey, value: boolean) => {
      setCashOnHand((prev) =>
        prev ? setCashFlowOptionState(prev, key, value) : prev,
      );
    },
    [setCashOnHand],
  );

  // Дефолт рахунку нового ручного запису (Р3.2); без змін стан не пишемо.
  const rememberManualAccount = useCallback(
    (account: "cash" | null) => {
      const prefer = account === "cash";
      setCashOnHand((prev) =>
        prev && prev.preferForManual !== prefer
          ? { ...prev, preferForManual: prefer }
          : prev,
      );
    },
    [setCashOnHand],
  );

  return {
    rememberManualAccount,
    cashOnHand,
    cashBalanceMinor,
    cashTransferTxIds,
    cashFlowOptions,
    cashDepositTxIds,
    cashFlowExcludedTxIds,
    toggleCashIgnoreDeposit: toggleCashIgnoreDepositTx,
    setCashFlowOption,
    createCashOnHand: createCash,
    setCashActualAmount,
    toggleCashCountAsExpense: toggleCashCountAsExpenseTx,
  };
}
