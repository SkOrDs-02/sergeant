/**
 * Last validated: 2026-12-14
 * Status: Active
 *
 * Стан і дії шторки рядка підписки в «Найближчих платежах» (спека
 * `docs/work/specs/finyk-subscription-charge-matching.md`): кандидати на
 * оплату, підказка «схоже, вже сплачено» на рядку, привʼязка операції,
 * видалення й запит на редагування.
 */
import { useMemo, useState } from "react";
import { formatNumberUk } from "@sergeant/shared";
import { findSubscriptionChargeCandidates } from "@sergeant/finyk-domain/domain/subscriptionCandidates";
import { useToast } from "@shared/hooks/useToast";
import { finykUpcomingMessages } from "@shared/i18n/uk.finykUpcoming";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { notifyFinykRoutineCalendarSync } from "../../hubRoutineSync";
import type {
  Subscription,
  TxCategoriesMap,
} from "../../hooks/useStorage.types";
import type { SheetCandidateTx } from "./UpcomingSubscriptionSheet";

const t = finykUpcomingMessages;

/** Категорія, яку отримує підтверджена оплата підписки. */
export const SUBSCRIPTION_CATEGORY_ID = "subscriptions";

export interface UpcomingFlowLike {
  id: string;
  title: string;
  hint?: string;
  dueDate: Date;
  amount: number | null;
  currency: string;
}

interface Params<F extends UpcomingFlowLike> {
  plannedFlows: F[];
  subscriptions: Subscription[];
  transactions: readonly SheetCandidateTx[];
  nowMs: number;
  updateSubscription: (subId: string, patch: Record<string, unknown>) => void;
  setSubscriptions: (fn: (prev: Subscription[]) => Subscription[]) => void;
  txCategories?: TxCategoriesMap | undefined;
  overrideCategory?:
    ((txId: string, catId: string | null | undefined) => void) | undefined;
  /** «Редагувати»: розгорнути список підписок і відкрити картку. */
  onRequestEdit: (subId: string) => void;
}

const subIdOf = (flowId: string) =>
  flowId.startsWith("sub-") ? flowId.slice(4) : null;

export function useUpcomingSubscriptionSheet<F extends UpcomingFlowLike>({
  plannedFlows,
  subscriptions,
  transactions,
  nowMs,
  updateSubscription,
  setSubscriptions,
  txCategories,
  overrideCategory,
  onRequestEdit,
}: Params<F>) {
  const toast = useToast();
  const [openFlowId, setOpenFlowId] = useState<string | null>(null);

  const candidatesBySub = useMemo(() => {
    const map = new Map<
      string,
      ReturnType<typeof findSubscriptionChargeCandidates<SheetCandidateTx>>
    >();
    for (const f of plannedFlows) {
      const subId = subIdOf(f.id);
      const sub = subId && subscriptions.find((s) => String(s.id) === subId);
      if (!sub) continue;
      map.set(
        subId,
        findSubscriptionChargeCandidates(sub, transactions, nowMs),
      );
    }
    return map;
  }, [plannedFlows, subscriptions, transactions, nowMs]);

  // Підказка лише текстом рядка: розклад не змінюється, поки людина не
  // підтвердить операцію.
  const flowsWithHints = useMemo(
    () =>
      plannedFlows.map((f) => {
        const subId = subIdOf(f.id);
        const likely = subId && candidatesBySub.get(subId)?.[0]?.likely;
        return likely ? { ...f, hint: `${f.hint ?? ""} · ${t.paidHint}` } : f;
      }),
    [plannedFlows, candidatesBySub],
  );

  const openSubId = openFlowId ? subIdOf(openFlowId) : null;
  const openSub = openSubId
    ? (subscriptions.find((s) => String(s.id) === openSubId) ?? null)
    : null;
  const openFlow = openFlowId
    ? (plannedFlows.find((f) => f.id === openFlowId) ?? null)
    : null;
  const close = () => setOpenFlowId(null);

  const pick = (tx: SheetCandidateTx, keyword: string | null) => {
    if (!openSub) return;
    const subId = String(openSub.id);
    const prev = {
      linkedTxId: openSub.linkedTxId ?? null,
      keyword: openSub.keyword ?? null,
    };
    updateSubscription(subId, {
      linkedTxId: tx.id,
      ...(keyword ? { keyword } : {}),
    });
    // Ручну категорію людини не перезаписуємо.
    const setCategory = !!overrideCategory && !txCategories?.[tx.id];
    if (setCategory) overrideCategory(tx.id, SUBSCRIPTION_CATEGORY_ID);
    close();
    showUndoToast(toast, {
      msg: t.linkedToast.replace("{name}", openSub.name || ""),
      onUndo: () => {
        updateSubscription(subId, prev);
        if (setCategory) overrideCategory?.(tx.id, null);
      },
    });
  };

  const remove = () => {
    if (!openSub) return;
    const removed = openSub;
    const idx = subscriptions.findIndex((s) => s.id === removed.id);
    setSubscriptions((ss) => ss.filter((s) => s.id !== removed.id));
    notifyFinykRoutineCalendarSync();
    close();
    showUndoToast(toast, {
      msg: t.deletedToast.replace("{name}", removed.name || ""),
      onUndo: () => {
        setSubscriptions((ss) => {
          if (ss.some((s) => s.id === removed.id)) return ss;
          const next = [...ss];
          next.splice(idx < 0 ? next.length : idx, 0, removed);
          return next;
        });
        notifyFinykRoutineCalendarSync();
      },
    });
  };

  const edit = () => {
    if (!openSub) return;
    onRequestEdit(String(openSub.id));
    close();
  };

  return {
    flowsWithHints,
    open: (flowId: string) => setOpenFlowId(flowId),
    sheet: {
      open: !!openSub && !!openFlow,
      onClose: close,
      name: openSub?.name || openFlow?.title || "",
      amountText:
        openFlow && openFlow.amount !== null && openFlow.currency
          ? `${formatNumberUk(openFlow.amount, { maximumFractionDigits: 2 })} ${openFlow.currency}`
          : null,
      dueHint: openFlow?.hint ?? "",
      dueDateLabel: openFlow
        ? openFlow.dueDate.toLocaleDateString("uk-UA", {
            day: "numeric",
            month: "short",
          })
        : "",
      candidates: openSubId ? (candidatesBySub.get(openSubId) ?? []) : [],
      canRemember: !(openSub?.keyword ?? "").trim(),
      onPick: pick,
      onEdit: edit,
      onDelete: remove,
    },
  };
}
