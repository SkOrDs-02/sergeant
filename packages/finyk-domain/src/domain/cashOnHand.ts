/**
 * «Готівка на руках» (ADR-0076): один UAH-рахунок на користувача.
 *
 * Стан рахунку малий і живе одним обʼєктом у `finyk_prefs.prefs_json`
 * поруч із правилами мерчантів: початкова сума, мить створення, поправки
 * звірки і список знять, які людина попросила рахувати витратою. Баланс не
 * зберігається, а рахується тут із операцій, тож розійтись із ними не може.
 *
 * Правило forward-only (Р2.6 спеки `finyk-analytics-v3.md`): у баланс і у
 * «переказ на готівку» потрапляє лише те, що датоване від `createdAt`.
 * Початкова сума і є баланс на ту мить, тож старіші рухи в ній уже
 * враховані, а історичні агрегати не перераховуються.
 *
 * DOM-free: функції приймають уже прочитані структури, як `lib/metrics.ts`.
 */

import { INTERNAL_TRANSFER_ID } from "../constants";
import { isForeignAccountTx } from "../lib/foreignAccountTx.js";
import { txTimeMs } from "../lib/transactions.js";
import {
  cancelledMerchantOf,
  findCancelledTxIds,
  refundKeyOf,
} from "./refundMatching.js";
import {
  resolveManualExpenseKind,
  type ManualExpenseEntry,
} from "./transactions.js";

/** Зняття готівки: 6011 (банкомат) і 6010 (каса банку). */
export const CASH_WITHDRAWAL_MCCS: ReadonlySet<number> = new Set([6010, 6011]);

/**
 * Описи зняття з реальних виписок. Ними ж сервер підказує чип
 * «Внутрішній переказ» в імпорті (`import/categoryHint.ts`), тож рядок
 * імпорту, позначений переказом, упізнається як зняття тим самим списком.
 */
export const CASH_WITHDRAWAL_FRAGMENTS: readonly string[] = [
  "зняття готівки",
  "видача готівки",
  "отримання готівки",
  "зняття коштів",
  "банкомат",
  "atm",
  "cash withdrawal",
];

export interface CashAdjustment {
  id: string;
  /** Різниця «фактична мінус розрахована», копійки зі знаком. */
  amount: number;
  /** Мить поправки, мс. */
  at: number;
}

export interface CashOnHandState {
  /** Сума, яку людина ввела при створенні рахунку, копійки. */
  initialAmount: number;
  /** Мить створення рахунку, мс. Межа forward-only. */
  createdAt: number;
  adjustments: CashAdjustment[];
  /** Банківські зняття, які людина попросила рахувати витратою. */
  countAsExpenseTxIds: string[];
  /**
   * Дзеркало `countAsExpenseTxIds` для внесень на картку: id внесень, які
   * людина попросила НЕ зараховувати як зменшення готівки (працює лише коли
   * увімкнено `CashFlowOptions.countDeposits`). Поля немає, поки порожнє.
   */
  ignoredDepositTxIds?: string[] | undefined;
  /**
   * Останній вибір рахунку у формі ручного запису (Р3.2): `true` означає
   * «Готівка на руках». Живе тут, бо порядок записів у сховищі не каже,
   * який із них створено останнім, а без рахунку дефолт і так «Без рахунку».
   */
  preferForManual: boolean;
  /**
   * Опції руху готівки «у зворотний бік» (див. `CashFlowOptions`). Зберігаються
   * лише `true`-значення; порожнє = поля немає (обидві опції вимкнені).
   */
  flowOptions?: CashFlowOptions | undefined;
}

function isFiniteInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

/** Сирий JSON → стан або `null`, якщо рахунку немає чи форма зіпсована. */
export function sanitizeCashOnHand(raw: unknown): CashOnHandState | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!isFiniteInt(r["initialAmount"]) || !isFiniteInt(r["createdAt"])) {
    return null;
  }
  const adjustments = Array.isArray(r["adjustments"])
    ? (r["adjustments"] as unknown[]).flatMap((a) => {
        if (!a || typeof a !== "object") return [];
        const x = a as Record<string, unknown>;
        return typeof x["id"] === "string" &&
          isFiniteInt(x["amount"]) &&
          isFiniteInt(x["at"])
          ? [{ id: x["id"], amount: x["amount"], at: x["at"] }]
          : [];
      })
    : [];
  const countAsExpenseTxIds = Array.isArray(r["countAsExpenseTxIds"])
    ? (r["countAsExpenseTxIds"] as unknown[]).filter(
        (id): id is string => typeof id === "string" && id !== "",
      )
    : [];
  const ignoredDepositTxIds = Array.isArray(r["ignoredDepositTxIds"])
    ? (r["ignoredDepositTxIds"] as unknown[]).filter(
        (id): id is string => typeof id === "string" && id !== "",
      )
    : [];
  const flowOptions = sanitizeFlowOptions(r["flowOptions"]);
  return {
    initialAmount: r["initialAmount"],
    createdAt: r["createdAt"],
    adjustments,
    countAsExpenseTxIds,
    ...(ignoredDepositTxIds.length ? { ignoredDepositTxIds } : {}),
    preferForManual: r["preferForManual"] === true,
    ...(flowOptions ? { flowOptions } : {}),
  };
}

/** `flowOptions` із сирого JSON: лише `true`-прапорці, порожнє -> `undefined`. */
function sanitizeFlowOptions(raw: unknown): CashFlowOptions | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const out: CashFlowOptions = {};
  if (r["countDeposits"] === true) out.countDeposits = true;
  if (r["countPartialReversals"] === true) out.countPartialReversals = true;
  return Object.keys(out).length ? out : undefined;
}

/** Змінити одну опцію руху готівки, не чіпаючи решти стану. */
export function setCashFlowOption(
  state: CashOnHandState,
  key: keyof CashFlowOptions,
  value: boolean,
): CashOnHandState {
  const flow: CashFlowOptions = { ...(state.flowOptions ?? {}) };
  if (value) flow[key] = true;
  else delete flow[key];
  const { flowOptions: _drop, ...rest } = state;
  void _drop;
  return Object.keys(flow).length ? { ...rest, flowOptions: flow } : rest;
}

/**
 * `createdAt` - ідентичність рахунку в `prefs_delta`, тож новий рахунок не
 * може збігтися з `createdAt` наявного чи щойно видаленого (однаковий мілісекундний
 * штамп зробив би правку старого рахунку правкою нового). Збіг зсувається
 * на 1 мс, доки штамп не стане унікальним.
 */
export function uniqueCashCreatedAt(
  nowMs: number,
  taken: Iterable<number> = [],
): number {
  const used = new Set(taken);
  let at = Math.round(nowMs);
  while (used.has(at)) at += 1;
  return at;
}

export function createCashOnHand(
  amountMinor: number,
  nowMs: number,
  takenCreatedAt: Iterable<number> = [],
): CashOnHandState {
  return {
    initialAmount: Math.round(amountMinor),
    createdAt: uniqueCashCreatedAt(nowMs, takenCreatedAt),
    adjustments: [],
    countAsExpenseTxIds: [],
    preferForManual: false,
  };
}

export interface CashBankTxLike {
  id: string;
  amount: number;
  time?: number | undefined;
  mcc?: number | undefined;
  manual?: boolean | undefined;
  /** Для парування «зняття ↔ Скасування. …» (`refundMatching.ts`). */
  description?: string | undefined;
  accountId?: string | null | undefined;
  _accountId?: string | null | undefined;
  currencyCode?: number | undefined;
  /** Для відсікання валютних операцій без гривневого еквівалента. */
  operationAmount?: number | undefined;
  accountCurrencyCode?: unknown;
  amountUah?: unknown;
}

/** Банківська операція, яка за правилом ADR-0076 є зняттям готівки. */
function isBankCashWithdrawal(
  tx: CashBankTxLike,
  cash: CashOnHandState,
): boolean {
  if (tx.manual || !Number.isFinite(tx.amount) || tx.amount >= 0) return false;
  if (!CASH_WITHDRAWAL_MCCS.has(Number(tx.mcc))) return false;
  // Рахунок не в гривні й без гривневого еквівалента: `amount` там у центах,
  // а готівка на руках гривнева. Додати їх як копійки означало б прибрехати
  // у 40 разів, тож таку операцію баланс не бачить.
  if (isForeignAccountTx(tx)) return false;
  const ms = txTimeMs(tx.time);
  return isAtOrAfterCashAnchor(ms, cash);
}

/**
 * Банківські зняття, що стали переказом на готівку: не витрата, а
 * поповнення рахунку. Перебиті «Рахувати як витрату» сюди не входять.
 */
export function findCashTransferTxIds(
  transactions:
    readonly (CashBankTxLike | null | undefined)[] | null | undefined,
  cash: CashOnHandState | null | undefined,
): Set<string> {
  const out = new Set<string>();
  if (!cash) return out;
  const overridden = new Set(cash.countAsExpenseTxIds);
  // Скасоване зняття («Скасування. Банкомат …» тією ж сумою) гроші в руки не
  // дало: оплату повернено на картку, тож готівку воно не поповнює.
  const cancelled = findCancelledTxIds(transactions);
  for (const tx of transactions ?? []) {
    if (!tx?.id || overridden.has(tx.id) || cancelled.has(tx.id)) continue;
    if (isBankCashWithdrawal(tx, cash)) out.add(tx.id);
  }
  return out;
}

/** Чи підпадає операція під правило зняття (для підказки в деталях). */
export function isCashWithdrawalCandidate(
  tx: CashBankTxLike,
  cash: CashOnHandState | null | undefined,
): boolean {
  return !!cash && isBankCashWithdrawal(tx, cash);
}

function looksLikeCashWithdrawal(description: string | undefined): boolean {
  const normalized = (description ?? "").toLocaleLowerCase("uk-UA");
  return CASH_WITHDRAWAL_FRAGMENTS.some((f) => normalized.includes(f));
}

/** Чи рух із такою міткою (мс) датований від створення рахунку (forward-only). */
export function isAtOrAfterCashAnchor(
  ms: number,
  cash: CashOnHandState,
): boolean {
  return Number.isFinite(ms) && ms >= cash.createdAt;
}

function entryTimeMs(entry: ManualExpenseEntry): number {
  return entry.date ? new Date(entry.date).getTime() : Number.NaN;
}

function entryMinor(entry: ManualExpenseEntry): number {
  return Math.abs(Math.round(Number(entry.amount || 0) * 100));
}

/**
 * Опційні правила руху готівки в зворотний бік. УСІ вимкнені за замовчуванням:
 * це зміна продуктової поведінки, вмикає власник. Правило forward-only
 * (лише від `createdAt`) діє й тут.
 */
export interface CashFlowOptions {
  /**
   * Внесення готівки на картку через термінал/банкомат (додатна операція з
   * MCC 6010/6011, не «Скасування…») зменшує «Готівку на руках».
   */
  countDeposits?: boolean | undefined;
  /**
   * Часткова видача: скасування на МЕНШУ суму («зняття −2000, Скасування
   * +1500») повертає в банк різницю, тож готівки лишається 500. Лише для
   * однозначної пари (див. `findPartialCashReversals`).
   */
  countPartialReversals?: boolean | undefined;
}

const DEPOSIT_MAX_REVERSAL_GAP_MS = 24 * 3_600_000;
const REVERSAL_CLOCK_SKEW_MS = 300_000;

/** Банківська операція, яка за правилом є внесенням готівки на картку. */
function isBankCashDeposit(tx: CashBankTxLike, cash: CashOnHandState): boolean {
  if (tx.manual || !Number.isFinite(tx.amount) || tx.amount <= 0) return false;
  if (!CASH_WITHDRAWAL_MCCS.has(Number(tx.mcc))) return false;
  // «Скасування. Банкомат …» з тим самим MCC це повернення знятого, не внесення.
  if (cancelledMerchantOf(tx.description) !== null) return false;
  if (isForeignAccountTx(tx)) return false;
  return isAtOrAfterCashAnchor(txTimeMs(tx.time), cash);
}

/**
 * Внесення готівки на картку (додатні операції з MCC зняття, не скасування).
 * Перебиті людиною (`ignoredDepositTxIds`) і ноги точних пар «зняття ↔
 * скасування» сюди не входять. Функція не дивиться на `CashFlowOptions`:
 * вмикання правила - справа викликача (`computeCashBalanceMinor`).
 */
export function findCashDepositTxIds(
  transactions:
    readonly (CashBankTxLike | null | undefined)[] | null | undefined,
  cash: CashOnHandState | null | undefined,
): Set<string> {
  const out = new Set<string>();
  if (!cash) return out;
  const ignored = new Set(cash.ignoredDepositTxIds ?? []);
  const cancelled = findCancelledTxIds(transactions);
  for (const tx of transactions ?? []) {
    if (!tx?.id || ignored.has(tx.id) || cancelled.has(tx.id)) continue;
    if (isBankCashDeposit(tx, cash)) out.add(tx.id);
  }
  return out;
}

export interface PartialCashReversal {
  /** Зняття, яке рахується переказом на готівку. */
  withdrawalTxId: string;
  /** Скасування на меншу суму. */
  reversalTxId: string;
  /** Скільки повернулось на картку, копійки (додатне). */
  returnedMinor: number;
}

/**
 * Часткове скасування видачі банкомата: зняття −2000 і «Скасування. …» +1500
 * (МЕНША сума, тож `findCancellationPairs` пари не бачить). Пара ставиться
 * лише коли однозначна: той самий рахунок (коли відомий), той самий ключ
 * мерчанта, скасування від 5 хв ДО до 24 год ПІСЛЯ зняття, MCC зняття банкоматний
 * (MCC скасування збігається або порожній), і кожна нога має рівно одного
 * кандидата. Перебите «Рахувати як витрату» зняття пари не утворює.
 */
export function findPartialCashReversals(
  transactions:
    readonly (CashBankTxLike | null | undefined)[] | null | undefined,
  cash: CashOnHandState | null | undefined,
): PartialCashReversal[] {
  if (!cash) return [];
  const list = (transactions ?? []).filter((t): t is CashBankTxLike => !!t?.id);
  const overridden = new Set(cash.countAsExpenseTxIds);
  const cancelled = findCancelledTxIds(list);
  const debits = list.filter(
    (t) =>
      !overridden.has(t.id) &&
      !cancelled.has(t.id) &&
      isBankCashWithdrawal(t, cash),
  );
  const credits = list.filter(
    (t) =>
      !t.manual &&
      t.amount > 0 &&
      !cancelled.has(t.id) &&
      cancelledMerchantOf(t.description) !== null &&
      !isForeignAccountTx(t) &&
      (!t.mcc || CASH_WITHDRAWAL_MCCS.has(Number(t.mcc))),
  );
  const accountOf = (t: CashBankTxLike) => {
    const v = t.accountId ?? t._accountId;
    return typeof v === "string" && v.trim() ? v : null;
  };
  const edges: PartialCashReversal[] = [];
  for (const credit of credits) {
    const key = refundKeyOf(cancelledMerchantOf(credit.description));
    if (!key) continue;
    for (const debit of debits) {
      if (credit.amount >= Math.abs(debit.amount)) continue;
      if (refundKeyOf(debit.description) !== key) continue;
      const a = accountOf(debit);
      const b = accountOf(credit);
      if (a !== null && b !== null && a !== b) continue;
      const gap = txTimeMs(credit.time) - txTimeMs(debit.time);
      if (
        !Number.isFinite(gap) ||
        gap < -REVERSAL_CLOCK_SKEW_MS ||
        gap > DEPOSIT_MAX_REVERSAL_GAP_MS
      ) {
        continue;
      }
      edges.push({
        withdrawalTxId: debit.id,
        reversalTxId: credit.id,
        returnedMinor: credit.amount,
      });
    }
  }
  const countBy = (pick: (e: PartialCashReversal) => string) => {
    const m = new Map<string, number>();
    for (const e of edges) m.set(pick(e), (m.get(pick(e)) ?? 0) + 1);
    return m;
  };
  const perDebit = countBy((e) => e.withdrawalTxId);
  const perCredit = countBy((e) => e.reversalTxId);
  return edges.filter(
    (e) =>
      perDebit.get(e.withdrawalTxId) === 1 &&
      perCredit.get(e.reversalTxId) === 1,
  );
}

/**
 * Id, які за ввімкненими `CashFlowOptions` виходять зі статистики разом із
 * переказами на готівку: внесення (інакше це «дохід») і часткові скасування
 * (інакше «Інше»). Порожній набір, коли опції вимкнено.
 */
export function findCashFlowExcludedTxIds(
  transactions:
    readonly (CashBankTxLike | null | undefined)[] | null | undefined,
  cash: CashOnHandState | null | undefined,
  options: CashFlowOptions = {},
): Set<string> {
  const out = new Set<string>();
  if (!cash) return out;
  if (options.countDeposits) {
    for (const id of findCashDepositTxIds(transactions, cash)) out.add(id);
  }
  if (options.countPartialReversals) {
    for (const r of findPartialCashReversals(transactions, cash)) {
      out.add(r.reversalTxId);
    }
  }
  return out;
}

export interface CashBalanceInput {
  cash: CashOnHandState | null | undefined;
  /** Опційні правила зворотного руху; без них баланс як раніше. */
  options?: CashFlowOptions | undefined;
  bankTxs?: readonly (CashBankTxLike | null | undefined)[] | null;
  manualExpenses?: readonly (ManualExpenseEntry | null | undefined)[] | null;
}

/**
 * Баланс = початкова сума + перекази на готівку - готівкові витрати +
 * готівкові доходи + поправки (Р2.4). Копійки; `null`, коли рахунку немає.
 *
 * Переказ на готівку буває двох видів: банківське зняття за MCC і ручний
 * або імпортований запис із категорією «Внутрішній переказ» і описом
 * зняття (Р2.7). Другий рахунку не має, бо гроші в ньому йдуть з банку.
 */
export function computeCashBalanceMinor(
  input: CashBalanceInput,
): number | null {
  const { cash } = input;
  if (!cash) return null;
  let balance = cash.initialAmount;

  const bank = input.bankTxs ?? [];
  const transferIds = findCashTransferTxIds(bank, cash);
  for (const tx of bank) {
    if (tx && transferIds.has(tx.id)) balance += Math.abs(tx.amount);
  }

  if (input.options?.countDeposits) {
    const byId = new Map(bank.flatMap((t) => (t ? [[t.id, t] as const] : [])));
    for (const id of findCashDepositTxIds(bank, cash)) {
      balance -= Math.abs(byId.get(id)?.amount ?? 0);
    }
  }
  if (input.options?.countPartialReversals) {
    for (const r of findPartialCashReversals(bank, cash)) {
      if (transferIds.has(r.withdrawalTxId)) balance -= r.returnedMinor;
    }
  }

  for (const entry of input.manualExpenses ?? []) {
    if (!entry) continue;
    const ms = entryTimeMs(entry);
    if (!isAtOrAfterCashAnchor(ms, cash)) continue;
    const isIncome = resolveManualExpenseKind(entry) === "income";
    if (entry.account === "cash") {
      balance += isIncome ? entryMinor(entry) : -entryMinor(entry);
    } else if (
      !isIncome &&
      entry.category === INTERNAL_TRANSFER_ID &&
      looksLikeCashWithdrawal(entry.description)
    ) {
      balance += entryMinor(entry);
    }
  }

  for (const a of cash.adjustments) balance += a.amount;
  return balance;
}

/**
 * «Вказати фактичну суму»: поправка на різницю. Поправка не витрата й не
 * дохід, у жодну статистику вона не потрапляє (Р2.3). Без різниці стан
 * повертається як є.
 */
export function withCashAdjustment(
  cash: CashOnHandState,
  currentBalanceMinor: number,
  actualMinor: number,
  nowMs: number,
  id: string,
): CashOnHandState {
  const diff = Math.round(actualMinor) - currentBalanceMinor;
  if (diff === 0) return cash;
  return {
    ...cash,
    adjustments: [...cash.adjustments, { id, amount: diff, at: nowMs }],
  };
}

/** Перемикач «Рахувати як витрату» для одного банківського зняття. */
export function toggleCashCountAsExpense(
  cash: CashOnHandState,
  txId: string,
): CashOnHandState {
  const has = cash.countAsExpenseTxIds.includes(txId);
  return {
    ...cash,
    countAsExpenseTxIds: has
      ? cash.countAsExpenseTxIds.filter((id) => id !== txId)
      : [...cash.countAsExpenseTxIds, txId],
  };
}

/** Перемикач «Не рахувати як внесення» для одного внесення на картку. */
export function toggleCashIgnoreDeposit(
  cash: CashOnHandState,
  txId: string,
): CashOnHandState {
  const current = cash.ignoredDepositTxIds ?? [];
  const next = current.includes(txId)
    ? current.filter((id) => id !== txId)
    : [...current, txId];
  const { ignoredDepositTxIds: _drop, ...rest } = cash;
  return next.length ? { ...rest, ignoredDepositTxIds: next } : rest;
}
