/** Status: Active */
import { useEffect, useRef, useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { useToast } from "@shared/hooks/useToast";
import { messages } from "@shared/i18n";
import { finykPagesMessages } from "@shared/i18n/uk.finykPages";
import { motionScrollBehavior } from "@shared/lib/ui/motion";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { localTodayKey } from "@sergeant/finyk-domain/domain/assets";
import { DebtCard } from "../components/DebtCard";
import { isArchived, withArchived, withoutArchived } from "../lib/debtArchive";
import {
  calcReceivableRemaining,
  getReceivableEffectiveTotal,
  getRecvPaid,
} from "../utils";
import { ReceivableForm } from "./AssetsForm";
import { DebtGroupHeader } from "./DebtGroupHeader";
import { useDebtPaymentFlow } from "./useDebtPaymentFlow";
import type { useAssetsState } from "./useAssetsState";

type State = ReturnType<typeof useAssetsState>;

const t = finykPagesMessages.assets;
const VISIBLE = 6;

/** «Мені винні»: рядки боргів, форма, архів погашених. */
export function AssetsReceivables({ state }: { state: State }) {
  const toast = useToast();
  const payment = useDebtPaymentFlow(state);
  const [archivedRecvOpen, setArchivedRecvOpen] = useState(false);
  const [allReceivablesVisible, setAllReceivablesVisible] = useState(false);
  const {
    transactions,
    receivables,
    setReceivables,
    showRecvForm,
    setShowRecvForm,
    newRecv,
    setNewRecv,
    editingRecvId,
    setEditingRecvId,
    setTxPicker,
    showBalance,
    switchAssetKind,
  } = state;

  const activeReceivables = receivables.filter((r) => !isArchived(r));
  const archivedReceivables = receivables.filter(isArchived);
  const setRecvArchived = (id: string, archived: boolean, name: string) => {
    const day = localTodayKey();
    const apply = (on: boolean) =>
      setReceivables((rs) =>
        rs.map((x) =>
          x.id === id ? (on ? withArchived(x, day) : withoutArchived(x)) : x,
        ),
      );
    apply(archived);
    showUndoToast(toast, {
      msg: (archived
        ? messages.finyk.debtAssets.archivedToast
        : messages.finyk.debtAssets.restoredToast
      ).replace("{name}", name),
      onUndo: () => apply(!archived),
    });
  };

  // Після перемикання типу у формі активу ця форма зʼявляється нижче за екран.
  const recvFormRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!showRecvForm) return;
    const frame = requestAnimationFrame(() =>
      recvFormRef.current?.scrollIntoView?.({
        behavior: motionScrollBehavior(),
        block: "start",
      }),
    );
    return () => cancelAnimationFrame(frame);
  }, [showRecvForm]);

  const renderRecv = (r: (typeof receivables)[number], archived: boolean) => (
    <DebtCard
      key={r.id}
      name={r.name ?? ""}
      emoji={r.emoji ?? ""}
      remaining={calcReceivableRemaining(r, transactions)}
      paid={getRecvPaid(r, transactions)}
      total={getReceivableEffectiveTotal(r, transactions)}
      dueDate={r.dueDate}
      isReceivable
      onEdit={() => {
        setEditingRecvId(r.id);
        setNewRecv({
          name: r.name ?? "",
          emoji: r.emoji ?? "",
          amount: String(r.amount ?? ""),
          note: String(r["note"] ?? ""),
          dueDate: r.dueDate ?? "",
        });
        setShowRecvForm(true);
      }}
      showBalance={showBalance}
      onDelete={() => {
        const removed = r;
        setReceivables((rs) => rs.filter((x) => x.id !== removed.id));
        showUndoToast(toast, {
          msg: `Видалено «${removed.name}» зі списку «Мені винні»`,
          onUndo: () => setReceivables((rs) => [...rs, removed]),
        });
      }}
      onLink={() => setTxPicker({ id: r.id, type: "recv" })}
      linkedCount={r.linkedTxIds?.length || 0}
      archived={archived}
      onAddPayment={
        payment.available
          ? () => payment.open({ kind: "receivable", item: r })
          : undefined
      }
      onArchive={() => setRecvArchived(r.id, true, r.name ?? "")}
      onRestore={() => setRecvArchived(r.id, false, r.name ?? "")}
    />
  );

  return (
    <div>
      <DebtGroupHeader
        title={t.owedToMe}
        total={receivables.length === 0 ? null : state.totalReceivable}
        showBalance={showBalance}
        onAdd={state.openRecvForm}
        addAria={t.addReceivableAria}
      />
      {showRecvForm && (
        <div ref={recvFormRef}>
          <ReceivableForm
            onKindChange={switchAssetKind}
            newRecv={newRecv}
            setNewRecv={setNewRecv}
            setReceivables={setReceivables}
            setShowRecvForm={(next) => {
              setShowRecvForm(next);
              if (!next) setEditingRecvId(null);
            }}
            editingId={editingRecvId}
            onUpdate={(id, value) => {
              setReceivables((rs) =>
                rs.map((item) =>
                  item.id === id
                    ? {
                        ...item,
                        ...value,
                        id,
                        linkedTxIds: item.linkedTxIds ?? [],
                      }
                    : item,
                ),
              );
              setEditingRecvId(null);
            }}
          />
        </div>
      )}
      {activeReceivables
        .slice(0, allReceivablesVisible ? undefined : VISIBLE)
        .map((r) => renderRecv(r, false))}
      {activeReceivables.length > VISIBLE && (
        <Button
          variant="text"
          onClick={() => setAllReceivablesVisible((visible) => !visible)}
          aria-expanded={allReceivablesVisible}
        >
          {allReceivablesVisible
            ? t.showLess
            : t.showAll.replace("{n}", String(activeReceivables.length))}
        </Button>
      )}
      {archivedReceivables.length > 0 && (
        <Button
          variant="text"
          onClick={() => setArchivedRecvOpen((v) => !v)}
          aria-expanded={archivedRecvOpen}
        >
          {messages.finyk.debtAssets.archivedGroup.replace(
            "{n}",
            String(archivedReceivables.length),
          )}
        </Button>
      )}
      {archivedRecvOpen && archivedReceivables.map((r) => renderRecv(r, true))}
      {payment.sheet}
    </div>
  );
}
