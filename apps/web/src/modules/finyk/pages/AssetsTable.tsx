import { Button } from "@shared/components/ui/Button";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { messages } from "@shared/i18n";
import { finykPagesMessages } from "@shared/i18n/uk.finykPages";
import { FinykAddAction } from "../components/FinykAddAction";
import { AssetsAssetsSection } from "./AssetsAssetsSection";
import { AssetsLiabilitiesSection } from "./AssetsLiabilitiesSection";
import { AssetsNetworthCard } from "./AssetsNetworthCard";
import { AssetsReceivables } from "./AssetsReceivables";
import type { useAssetsState } from "./useAssetsState";

type State = ReturnType<typeof useAssetsState>;

const t = finykPagesMessages.assets;

/** «Активи»: капітал, що є, борги, підключення банку. */
export function AssetsTable({
  state,
  onConnectBank,
}: {
  state: State;
  onConnectBank?: (() => void) | undefined;
}) {
  return (
    <>
      <AssetsNetworthCard
        networth={state.networth}
        totalAssets={state.totalAssets}
        totalDebt={state.totalDebt}
        showBalance={state.showBalance}
        excluded={state.excludedAssets}
        onAddAsset={state.openAssetForm}
      />

      <FinykAddAction
        hidden={state.showAssetForm || state.showDebtForm || state.showRecvForm}
        sources={[
          {
            id: "asset",
            label: t.sourceAsset,
            hint: t.sourceAssetHint,
            onSelect: state.openAssetForm,
          },
          {
            id: "debt",
            label: t.sourceDebt,
            hint: t.sourceDebtHint,
            onSelect: state.openDebtForm,
          },
        ]}
      />

      <AssetsAssetsSection state={state} />

      <section>
        <SectionHeading as="h2" size="lg">
          {t.debts}
        </SectionHeading>
        <AssetsLiabilitiesSection state={state} />
        <AssetsReceivables state={state} />
      </section>

      {state.accounts.length === 0 && onConnectBank && (
        <div className="flex min-h-[60px] items-center gap-3 border-y border-line py-1.5">
          <div className="min-w-0 flex-1">
            <p className="text-style-body font-semibold text-text">
              {messages.finyk.monoCards.sectionTitle}
            </p>
            <p className="text-style-caption text-muted">{t.connectHint}</p>
          </div>
          <Button
            variant="text"
            size="sm"
            className="-mr-2 shrink-0 text-style-label"
            onClick={onConnectBank}
            aria-label={messages.finykRedesign.connectMonobank}
          >
            {t.connect}
          </Button>
        </div>
      )}
    </>
  );
}
