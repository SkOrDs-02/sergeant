/* eslint-disable @typescript-eslint/no-non-null-assertion --
   The non-null assertion is pre-existing. Стан читається з SQLite warm
   cache (`warmFinykCache`), а не з kv (data-08). */
import { finykChatWrite } from "./dualWriteBridge";
import { FINYK_COLD_CACHE_MESSAGE, warmFinykCache } from "./warmCache";
import { validatePositiveAmount } from "./amountValidation";
import { formatNumberUk, generatePrefixedId } from "@sergeant/shared";
import { calcDebtRemaining } from "@sergeant/finyk-domain/utils";
import { calcReceivableRemaining } from "@sergeant/finyk-domain/domain/debtEngine";
import { isDebtArchived } from "@sergeant/finyk-domain/domain/debtEngine";
import { triggerManualExpenseDeleteSqliteMirror } from "../../../../modules/finyk/lib/sqliteWriter";
import { normalizeFinykId } from "./entityLookup";
import type {
  CreateDebtAction,
  CreateReceivableAction,
  DeleteDebtAction,
  DeleteReceivableAction,
  MarkDebtPaidAction,
  SettleReceivableAction,
  Debt,
  Receivable,
  ChatActionResult,
} from "../types";

type ManualExpenseRow = {
  id: string;
  date: string;
  description?: string;
  amount: number;
  category?: string;
  type?: string;
};

/**
 * Залишок боргу тим самим рахівником, що чат-контекст і UI. Транзакції не
 * передаємо: платежі чату живуть у `txLinks` зі знімком суми, тож залишок
 * не залежить від набору банківських транзакцій.
 */
function debtRemaining(debt: Debt): number {
  return calcDebtRemaining({ ...debt, amount: Number(debt.totalAmount) || 0 });
}

export function createDebt(action: CreateDebtAction): ChatActionResult {
  const { name, amount, due_date, emoji } = action.input;
  const amountCheck = validatePositiveAmount(amount, "amount");
  if (!amountCheck.ok) return amountCheck.message;
  const amountN = amountCheck.value;
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  const debts = [...(cache.manualDebts as Debt[])];
  const newDebt: Debt = {
    id: generatePrefixedId("d"),
    name,
    totalAmount: amountN,
    dueDate: due_date || "",
    emoji: emoji || "",
    linkedTxIds: [],
  };
  debts.push(newDebt);
  void finykChatWrite("finyk_debts", debts);
  const debtId = newDebt.id;
  return {
    result: `Борг "${name}" на ${formatNumberUk(amountN)} грн створено (id:${debtId})`,
    undo: () => {
      const cur = warmFinykCache()?.manualDebts ?? [];
      const next = cur.filter((d) => d.id !== debtId);
      if (next.length !== cur.length) void finykChatWrite("finyk_debts", next);
    },
  };
}

export function createReceivable(
  action: CreateReceivableAction,
): ChatActionResult {
  const { name, amount } = action.input;
  const amountCheck = validatePositiveAmount(amount, "amount");
  if (!amountCheck.ok) return amountCheck.message;
  const amountN = amountCheck.value;
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  const recv = [...(cache.receivables as Receivable[])];
  const newRecv: Receivable = {
    id: generatePrefixedId("r"),
    name,
    amount: amountN,
    linkedTxIds: [],
  };
  recv.push(newRecv);
  void finykChatWrite("finyk_recv", recv);
  const recvId = newRecv.id;
  return {
    result: `Дебіторку "${name}" на ${formatNumberUk(amountN)} грн додано (id:${recvId})`,
    undo: () => {
      const cur = warmFinykCache()?.receivables ?? [];
      const next = cur.filter((r) => r.id !== recvId);
      if (next.length !== cur.length) void finykChatWrite("finyk_recv", next);
    },
  };
}

export function markDebtPaid(action: MarkDebtPaidAction): ChatActionResult {
  const { debt_id, amount, note } = action.input;
  const id = String(debt_id || "").trim();
  if (!id) return "Потрібен debt_id.";
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  const debts = [...(cache.manualDebts as Debt[])];
  const idx = debts.findIndex((d) => d.id === id);
  if (idx < 0) return `Борг не знайдено (id:${id}).`;

  const debt = { ...debts[idx]! };
  if (isDebtArchived(debt)) {
    return `Борг "${debt.name}" уже закрито й перенесено в архів.`;
  }
  // Залишок рахуємо так само, як чат-контекст і UI (`txLinks` → сума).
  // Борг із нульовим залишком не погашаємо вдруге: без цього «закрий мої
  // борги» створювало б другу ручну витрату на ту саму суму.
  if (debtRemaining(debt) <= 0 && Number(debt.totalAmount) > 0) {
    return `Борг "${debt.name}" уже закрито.`;
  }
  const payAmount =
    amount != null && Number.isFinite(Number(amount))
      ? Math.abs(Number(amount))
      : // Без суми гасимо залишок, а не повну суму боргу: частково сплачений
        // борг інакше давав ручну витрату на всю суму, а борг зі зростанням
        // (`increase`) не закривався.
        debtRemaining(debt) || Number(debt.totalAmount) || 0;
  if (payAmount <= 0) return "Сума погашення має бути додатною.";
  const txId = `m_${crypto.randomUUID()}`;
  const debtId = debt.id;
  const manualExpenses: ManualExpenseRow[] = [...cache.manualExpenses];
  const payEntry = {
    id: txId,
    date: new Date().toISOString(),
    description: (note && String(note).trim()) || `Погашення: ${debt.name}`,
    amount: payAmount,
    category: "",
    type: "expense",
  };
  manualExpenses.unshift(payEntry);
  void finykChatWrite("finyk_manual_expenses_v1", manualExpenses);
  debt.linkedTxIds = [...(debt.linkedTxIds || []), txId];
  // Як у UI (`useFinykStorageMutations`): платіж пишемо знімком у `txLinks`,
  // інакше ручна `m_…` не потрапляє в залишок на банк-only транзакціях
  // чат-контексту, і «закритий» борг виглядає непогашеним.
  debt.txLinks = {
    ...(debt.txLinks ?? {}),
    [txId]: { role: "payment", amount: payAmount },
  };
  const closed = debtRemaining(debt) <= 0;
  // Борг НЕ видаляється навіть при повному погашенні: в UI погашений борг
  // рахується за залишком і лишається в списку з історією платежів
  // (logic-03). Видалення було незворотним і без підтвердження.
  debts[idx] = debt;
  void finykChatWrite("finyk_debts", debts);
  return {
    result: `Погашено ${formatNumberUk(payAmount)} грн з "${debt.name}"${closed ? ", борг закрито" : ""} (tx:${txId})`,
    // Undo знімає лише цей платіж: читає свіжий кеш (як undo createDebt),
    // тож чужі зміни між дією й відкатом не затираються. Ідемпотентний.
    undo: () => {
      const fresh = warmFinykCache();
      if (!fresh) return;
      const curExpenses = fresh.manualExpenses as ManualExpenseRow[];
      const nextExpenses = curExpenses.filter((e) => e.id !== txId);
      if (nextExpenses.length !== curExpenses.length) {
        void finykChatWrite("finyk_manual_expenses_v1", nextExpenses);
      }
      triggerManualExpenseDeleteSqliteMirror(txId);
      const curDebts = fresh.manualDebts as Debt[];
      let debtsChanged = false;
      const nextDebts = curDebts.map((d) => {
        if (d.id !== debtId || !(d.linkedTxIds || []).includes(txId)) return d;
        debtsChanged = true;
        const { [txId]: _removed, ...restLinks } = d.txLinks ?? {};
        const { txLinks: _prev, ...restDebt } = d;
        return {
          ...restDebt,
          linkedTxIds: (d.linkedTxIds || []).filter((lid) => lid !== txId),
          ...(Object.keys(restLinks).length > 0 ? { txLinks: restLinks } : {}),
        };
      });
      if (debtsChanged) void finykChatWrite("finyk_debts", nextDebts);
    },
  };
}

/**
 * Видалення боргу. Платежі (ручні витрати погашення) лишаються: це реальні
 * витрати, борг лише перестає їх тримати. Undo повертає запис боргу з усіма
 * привʼязками.
 */
export function deleteDebt(action: DeleteDebtAction): ChatActionResult {
  const id = normalizeFinykId(action.input?.debt_id);
  if (!id) return "Потрібен debt_id.";
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  const debts = cache.manualDebts as Debt[];
  const removed = debts.find((d) => d.id === id);
  if (!removed) return `Борг не знайдено (id:${id}).`;
  void finykChatWrite(
    "finyk_debts",
    debts.filter((d) => d.id !== id),
  );
  return {
    result: `Борг "${removed.name}" видалено (id:${id}). Платежі лишились у витратах.`,
    undo: () => {
      const cur = (warmFinykCache()?.manualDebts ?? []) as Debt[];
      if (cur.some((d) => d.id === id)) return;
      void finykChatWrite("finyk_debts", [...cur, removed]);
    },
  };
}

/** Видалення дебіторки: дзеркало `deleteDebt`. */
export function deleteReceivable(
  action: DeleteReceivableAction,
): ChatActionResult {
  const id = normalizeFinykId(action.input?.receivable_id);
  if (!id) return "Потрібен receivable_id.";
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  const list = cache.receivables as Receivable[];
  const removed = list.find((r) => r.id === id);
  if (!removed) return `Дебіторку не знайдено (id:${id}).`;
  void finykChatWrite(
    "finyk_recv",
    list.filter((r) => r.id !== id),
  );
  return {
    result: `Дебіторку "${removed.name}" видалено (id:${id}).`,
    undo: () => {
      const cur = (warmFinykCache()?.receivables ?? []) as Receivable[];
      if (cur.some((r) => r.id === id)) return;
      void finykChatWrite("finyk_recv", [...cur, removed]);
    },
  };
}

/**
 * Дебіторка повернена (повністю чи частково): дзеркало `markDebtPaid`, але
 * гроші приходять, тож створюємо РУЧНИЙ ДОХІД і привʼязуємо його роллю
 * `payment`. Запис не видаляється при повному поверненні: залишок рахується
 * з привʼязок, як в UI.
 */
export function settleReceivable(
  action: SettleReceivableAction,
): ChatActionResult {
  const { amount, note } = action.input || {};
  const id = normalizeFinykId(action.input?.receivable_id);
  if (!id) return "Потрібен receivable_id.";
  const cache = warmFinykCache();
  if (!cache) return FINYK_COLD_CACHE_MESSAGE;
  const list = [...(cache.receivables as Receivable[])];
  const idx = list.findIndex((r) => r.id === id);
  if (idx < 0) return `Дебіторку не знайдено (id:${id}).`;
  const recv: Receivable = { ...list[idx]! };
  if (isDebtArchived(recv)) {
    return `Дебіторку "${recv.name}" уже закрито й перенесено в архів.`;
  }
  const remaining = calcReceivableRemaining(recv as never);
  if (remaining <= 0 && Number(recv.amount) > 0) {
    return `Дебіторку "${recv.name}" уже закрито.`;
  }
  const payAmount =
    amount != null && Number.isFinite(Number(amount))
      ? Math.abs(Number(amount))
      : remaining || Number(recv.amount) || 0;
  if (payAmount <= 0) return "Сума повернення має бути додатною.";
  const txId = `m_${crypto.randomUUID()}`;
  const manualExpenses: ManualExpenseRow[] = [...cache.manualExpenses];
  manualExpenses.unshift({
    id: txId,
    date: new Date().toISOString(),
    description: (note && String(note).trim()) || `Повернення: ${recv.name}`,
    amount: payAmount,
    category: "",
    type: "income",
  });
  void finykChatWrite("finyk_manual_expenses_v1", manualExpenses);
  recv.linkedTxIds = [...(recv.linkedTxIds || []), txId];
  recv.txLinks = {
    ...(recv.txLinks ?? {}),
    [txId]: { role: "payment", amount: payAmount },
  };
  const closed = calcReceivableRemaining(recv as never) <= 0;
  list[idx] = recv;
  void finykChatWrite("finyk_recv", list);
  return {
    result: `Повернено ${formatNumberUk(payAmount)} грн по "${recv.name}"${closed ? ", дебіторку закрито" : ""} (tx:${txId})`,
    undo: () => {
      const fresh = warmFinykCache();
      if (!fresh) return;
      const curExpenses = fresh.manualExpenses as ManualExpenseRow[];
      const nextExpenses = curExpenses.filter((e) => e.id !== txId);
      if (nextExpenses.length !== curExpenses.length) {
        void finykChatWrite("finyk_manual_expenses_v1", nextExpenses);
      }
      triggerManualExpenseDeleteSqliteMirror(txId);
      const curList = fresh.receivables as Receivable[];
      let changed = false;
      const nextList = curList.map((r) => {
        if (r.id !== id || !(r.linkedTxIds || []).includes(txId)) return r;
        changed = true;
        const { [txId]: _removed, ...restLinks } = r.txLinks ?? {};
        const { txLinks: _prev, ...restRecv } = r;
        return {
          ...restRecv,
          linkedTxIds: (r.linkedTxIds || []).filter((lid) => lid !== txId),
          ...(Object.keys(restLinks).length > 0 ? { txLinks: restLinks } : {}),
        };
      });
      if (changed) void finykChatWrite("finyk_recv", nextList);
    },
  };
}
