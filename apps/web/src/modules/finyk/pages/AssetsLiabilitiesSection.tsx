import { DebtCard } from "../components/DebtCard";
import {
  getMonoDebt,
  getDebtPaid,
  calcDebtRemaining,
  getDebtEffectiveTotal,
} from "../utils";
import { sumMonoCardPaid } from "@sergeant/finyk-domain/domain/monoCardDebt";
import { monoMinorToUahMinor } from "@sergeant/finyk-domain/lib/accounts";
import { getAccountVisual } from "../lib/accountVisual";
import { useToast } from "@shared/hooks/useToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { DebtForm } from "./AssetsForm";
import { Button } from "@shared/components/ui/Button";
import { messages } from "@shared/i18n";
import { localTodayKey } from "@sergeant/finyk-domain/domain/assets";
import { isArchived, withArchived, withoutArchived } from "../lib/debtArchive";
import { useDebtPaymentFlow } from "./useDebtPaymentFlow";
import { useState } from "react";
import type { useAssetsState } from "./useAssetsState";

type State = ReturnType<typeof useAssetsState>;

const t = messages.finyk.debtAssets;

export function AssetsLiabilitiesSection({ state }: { state: State }) {
  const toast = useToast();
  const payment = useDebtPaymentFlow(state);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const {
    transactions,
    manualDebts,
    setManualDebts,
    monoDebtAccounts,
    monoDebtLinkedTxIds,
    showDebtForm,
    setShowDebtForm,
    newDebt,
    setNewDebt,
    editingDebtId,
    setEditingDebtId,
    debtFormRef,
    debtNameInputRef,
    setTxPicker,
    showBalance,
    fxRates,
  } = state;

  const activeDebts = manualDebts.filter((d) => !isArchived(d));
  const archivedDebts = manualDebts.filter(isArchived);
  const setArchived = (id: string, archived: boolean, name: string) => {
    const day = localTodayKey();
    setManualDebts((ds) =>
      ds.map((x) =>
        x.id === id
          ? archived
            ? withArchived(x, day)
            : withoutArchived(x)
          : x,
      ),
    );
    showUndoToast(toast, {
      msg: (archived ? t.archivedToast : t.restoredToast).replace(
        "{name}",
        name,
      ),
      onUndo: () =>
        setManualDebts((ds) =>
          ds.map((x) =>
            x.id === id
              ? archived
                ? withoutArchived(x)
                : withArchived(x, day)
              : x,
          ),
        ),
    });
  };

  const liabilitiesEmpty =
    monoDebtAccounts.length === 0 && manualDebts.length === 0 && !showDebtForm;

  const renderDebt = (d: (typeof manualDebts)[number], archived: boolean) => (
    <DebtCard
      key={d.id}
      name={d.name ?? ""}
      emoji={d.emoji ?? ""}
      onEdit={() => {
        setEditingDebtId(d.id);
        setNewDebt({
          name: d.name ?? "",
          emoji: d.emoji ?? "",
          totalAmount: String(d.totalAmount ?? d.amount ?? ""),
          dueDate: d.dueDate ?? "",
          autoLinkKeyword: d.autoLinkKeyword ?? "",
        });
        setShowDebtForm(true);
      }}
      remaining={calcDebtRemaining(d, transactions)}
      paid={getDebtPaid(d, transactions)}
      total={getDebtEffectiveTotal(d, transactions)}
      dueDate={d.dueDate}
      showBalance={showBalance}
      onDelete={() => {
        const removed = d;
        setManualDebts((ds) => ds.filter((x) => x.id !== removed.id));
        showUndoToast(toast, {
          msg: `Видалено пасив «${removed.name}»`,
          onUndo: () => setManualDebts((ds) => [...ds, removed]),
        });
      }}
      onLink={() => setTxPicker({ id: d.id, type: "debt" })}
      linkedCount={d.linkedTxIds?.length || 0}
      archived={archived}
      onAddPayment={
        payment.available
          ? () => payment.open({ kind: "debt", item: d })
          : undefined
      }
      onArchive={() => setArchived(d.id, true, d.name ?? "")}
      onRestore={() => setArchived(d.id, false, d.name ?? "")}
    />
  );

  return (
    <div className="mb-3 space-y-0">
      {liabilitiesEmpty && (
        <div className="space-y-2 mb-3">
          <p className="text-style-body text-muted px-1">
            Кредити, розстрочки, позики, комунальні борги, додавай з датою
            повернення, привʼязуй операції-платежі, і картка сама покаже прогрес
            «Сплачено N з M».
          </p>
          <div className="flex flex-wrap gap-1.5 px-1">
            {["Кредит", "Розстрочка", "Позика", "Комуналка"].map((chip) => (
              <span
                key={chip}
                className="inline-flex items-center text-style-caption text-muted"
              >
                {chip}
              </span>
            ))}
          </div>
        </div>
      )}
      {/* Вхід у форму — quick-action «+ Пасив» угорі сторінки; власна
          кнопка секції дублювала його (звіт власника 2026-09-03). */}
      {showDebtForm && (
        <DebtForm
          newDebt={newDebt}
          setNewDebt={setNewDebt}
          setManualDebts={setManualDebts}
          setShowDebtForm={(next) => {
            setShowDebtForm(next);
            if (!next) setEditingDebtId(null);
          }}
          debtFormRef={debtFormRef}
          debtNameInputRef={debtNameInputRef}
          editingId={editingDebtId}
          editingDebt={manualDebts.find((debt) => debt.id === editingDebtId)}
          transactions={transactions}
          onUpdate={(id, value) => {
            setManualDebts((ds) =>
              ds.map((item) =>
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
            setEditingDebtId(null);
          }}
        />
      )}
      {monoDebtAccounts.map((a, i) => {
        const linkedIds = (a.id ? monoDebtLinkedTxIds[a.id] : []) || [];
        // Правило погашення — канонічне в `@sergeant/finyk-domain`; раніше
        // воно жило двома копіями (тут і в пікері) й розійшлося.
        const paidFromLinked = sumMonoCardPaid(
          transactions,
          linkedIds,
          a.id ?? "",
        );
        // Гривнями, як у підсумку пасивів: борг валютної картки за курсом НБУ.
        const remaining =
          (monoMinorToUahMinor(
            Math.round(getMonoDebt(a) * 100),
            a.currencyCode,
            fxRates,
          ) ?? 0) / 100;
        const volatileTotal = paidFromLinked + remaining;
        const visual = getAccountVisual(a);
        return (
          <DebtCard
            key={i}
            name={visual.name}
            emoji={"\u{1F4B3}"}
            remaining={remaining}
            paid={paidFromLinked}
            total={volatileTotal}
            showBalance={showBalance}
            onLink={() => setTxPicker({ id: a.id ?? "", type: "monoDebt" })}
            linkedCount={linkedIds.length}
          />
        );
      })}
      {activeDebts.map((d) => renderDebt(d, false))}
      {archivedDebts.length > 0 && (
        <Button
          variant="text"
          onClick={() => setArchivedOpen((v) => !v)}
          aria-expanded={archivedOpen}
        >
          {t.archivedGroup.replace("{n}", String(archivedDebts.length))}
        </Button>
      )}
      {archivedOpen && archivedDebts.map((d) => renderDebt(d, true))}
      {payment.sheet}
    </div>
  );
}
