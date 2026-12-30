import { useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { Money } from "@shared/components/ui/Money";
import { FinykSectionAdd } from "../components/FinykSectionAdd";
import { messages as copy } from "@shared/i18n/uk";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { useToast } from "@shared/hooks/useToast";
import { messages } from "@shared/i18n";
import { finykPagesMessages } from "@shared/i18n/uk.finykPages";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { localTodayKey } from "@sergeant/finyk-domain/domain/assets";
import { AssetsCashOnHand } from "./AssetsCashOnHand";
import { AssetForm } from "./AssetsForm";
import { AssetsMonoCards } from "./AssetsMonoCards";
import { AssetsMonoJars } from "./AssetsMonoJars";
import { ManualAssetRow } from "./ManualAssetRow";
import type { useAssetsState } from "./useAssetsState";

type State = ReturnType<typeof useAssetsState>;

const t = finykPagesMessages.assets;
const VISIBLE = 6;

/** «Що є»: рахунки, активи й готівка рядками; деталі за тапом. */
export function AssetsAssetsSection({ state }: { state: State }) {
  const toast = useToast();
  const [allAssetsVisible, setAllAssetsVisible] = useState(false);
  const {
    accounts,
    jars,
    transactions,
    hiddenAccounts,
    toggleHideAccount,
    manualAssets,
    setManualAssets,
    showAssetForm,
    setShowAssetForm,
    newAsset,
    setNewAsset,
    editingAssetId,
    setEditingAssetId,
    showBalance,
    cashBalanceMinor,
    createCashOnHand,
    setCashActualAmount,
    switchAssetKind,
    cashFlowOptions,
    cashDepositTxIds,
    toggleCashIgnoreDeposit,
    setCashFlowOption,
    fxRates,
  } = state;

  // Закриті рахунки-активи (спека finyk-savings-assets) — окремою
  // згорнутою групою; видалення й правка йдуть за id, не за індексом.
  const [closedVisible, setClosedVisible] = useState(false);
  const today = localTodayKey();
  const activeAssets = manualAssets.filter((a) => a["status"] !== "closed");
  const closedAssets = manualAssets.filter((a) => a["status"] === "closed");
  const renderAssetRow = (a: (typeof manualAssets)[number]) => (
    <ManualAssetRow
      key={a.id}
      asset={a}
      today={today}
      showBalance={showBalance}
      onEdit={() => {
        setEditingAssetId(a.id);
        setNewAsset({
          name: a.name ?? "",
          amount: String(a.amount ?? ""),
          currency: a.currency ?? "UAH",
          emoji: a.emoji ?? "",
        });
        setShowAssetForm(true);
      }}
      onChange={(next) =>
        setManualAssets((as) =>
          as.map((item) =>
            item.id === a.id
              ? typeof next === "function"
                ? next(item)
                : next
              : item,
          ),
        )
      }
      onDelete={() => {
        const removed = a;
        const removedIdx = manualAssets.findIndex((x) => x.id === a.id);
        setManualAssets((as) => as.filter((x) => x.id !== a.id));
        showUndoToast(toast, {
          msg: `Видалено актив «${removed.name}»`,
          onUndo: () =>
            setManualAssets((as) => {
              const next = [...as];
              next.splice(Math.max(0, removedIdx), 0, removed);
              return next;
            }),
        });
      }}
    />
  );

  // «Мені винні» входять у капітал, але стоять нижче, у «Боргах».
  const have = state.totalAssets - state.totalReceivable;
  // Без боргів ця сума дорівнює капіталу, який уже стоїть угорі сторінки.
  const sameAsNetworth =
    Math.round(have * 100) === Math.round(state.networth * 100);

  return (
    <section>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <SectionHeading as="h2" size="lg">
            {t.have}
          </SectionHeading>{" "}
          {!sameAsNetworth && (
            <span className="text-style-label text-muted tabular-nums">
              {showBalance ? <Money amount={have} tone="inherit" /> : "••••"}
            </span>
          )}
        </div>
        {state.totalAssets + state.totalDebt !== 0 && !showAssetForm && (
          <FinykSectionAdd
            label={copy.finyk.quickActions.addAsset}
            onClick={state.openAssetForm}
          />
        )}
      </div>
      <div className="mt-1">
        {showAssetForm && (
          <AssetForm
            onKindChange={switchAssetKind}
            newAsset={newAsset}
            setNewAsset={setNewAsset}
            setManualAssets={setManualAssets}
            setShowAssetForm={(next) => {
              setShowAssetForm(next);
              if (!next) setEditingAssetId(null);
            }}
            editingId={editingAssetId}
            onUpdate={(id, value) => {
              setManualAssets((as) =>
                as.map((item) =>
                  item.id === id ? { ...item, ...value } : item,
                ),
              );
              setEditingAssetId(null);
            }}
          />
        )}
        <AssetsMonoCards
          accounts={accounts}
          hiddenAccounts={hiddenAccounts}
          toggleHideAccount={toggleHideAccount}
          showBalance={showBalance}
          fxRates={fxRates}
        />
        <AssetsMonoJars
          jars={jars}
          showBalance={showBalance}
          fxRates={fxRates}
        />
        {activeAssets
          .slice(0, allAssetsVisible ? undefined : VISIBLE)
          .map((a) => renderAssetRow(a))}
        {activeAssets.length > VISIBLE && (
          <Button
            variant="text"
            onClick={() => setAllAssetsVisible((visible) => !visible)}
            aria-expanded={allAssetsVisible}
          >
            {allAssetsVisible
              ? "Показати менше"
              : `Показати всі (${activeAssets.length})`}
          </Button>
        )}
        {closedAssets.length > 0 && (
          <Button
            variant="text"
            onClick={() => setClosedVisible((visible) => !visible)}
            aria-expanded={closedVisible}
          >
            {messages.finyk.savingsAssets.closedGroup.replace(
              "{n}",
              String(closedAssets.length),
            )}
          </Button>
        )}
        {closedVisible && closedAssets.map((a) => renderAssetRow(a))}
        {createCashOnHand && setCashActualAmount && (
          <AssetsCashOnHand
            balanceMinor={cashBalanceMinor}
            onCreate={createCashOnHand}
            onSetActual={setCashActualAmount}
            showBalance={showBalance}
            flowOptions={cashFlowOptions}
            onToggleOption={setCashFlowOption}
            deposits={[...(cashDepositTxIds ?? [])].flatMap((id) => {
              const tx = transactions.find((x) => x.id === id);
              return tx
                ? [
                    {
                      id,
                      amountMinor: Math.abs(tx.amount),
                      description: tx.description,
                    },
                  ]
                : [];
            })}
            onIgnoreDeposit={toggleCashIgnoreDeposit}
          />
        )}
      </div>
    </section>
  );
}
