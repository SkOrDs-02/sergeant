import { FinykContentEnd } from "../components/FinykAddAction";
import { messages } from "@shared/i18n";
import { useAssetsState, type AssetsProps } from "./useAssetsState";
import { AssetsTxPickerView } from "./AssetsTxPickerView";
import { AssetsTable } from "./AssetsTable";
import { AssetsMonthlySaved } from "./AssetsMonthlySaved";
import { AssetsInflows } from "./AssetsInflows";

export function Assets({
  mono,
  storage,
  showBalance = true,
  initialOpenDebt = false,
  initialOpenSubscriptions = false,
  onConnectBank,
}: AssetsProps) {
  const state = useAssetsState({
    mono,
    storage,
    showBalance,
    initialOpenDebt,
    initialOpenSubscriptions,
  });

  if (state.txPicker) {
    return (
      <AssetsTxPickerView
        txPicker={state.txPicker}
        setTxPicker={state.setTxPicker}
        accounts={state.accounts as never}
        transactions={state.transactions}
        loading={state.loadingTx}
        error={state.transactionsError}
        onRetry={state.refetchTransactions}
        monoDebtLinkedTxIds={state.monoDebtLinkedTxIds}
        toggleMonoDebtTx={state.toggleMonoDebtTx}
        subscriptions={state.subscriptions}
        updateSubscription={state.updateSubscription}
        manualDebts={state.manualDebts}
        receivables={state.receivables}
        setLinkedTxRole={state.setLinkedTxRole}
        showBalance={state.showBalance}
        customCategories={state.customCategories}
      />
    );
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="relative max-w-4xl mx-auto px-5 pt-4 page-tabbar-pad space-y-7">
        <FinykContentEnd />
        <h1 className="text-style-headline text-text">
          {messages.finykRedesign.assetsTitle}
        </h1>
        <AssetsMonthlySaved
          manualAssets={state.manualAssets}
          jars={state.jars}
          transactions={state.transactions}
          showBalance={state.showBalance}
        />
        <AssetsInflows
          manualAssets={state.manualAssets}
          showBalance={state.showBalance}
        />
        <AssetsTable state={state} onConnectBank={onConnectBank} />
      </div>
    </div>
  );
}
