/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * «Найближчі надходження» від активів (IW3 п.4): купони й погашення ОВДП,
 * кінець депозиту (`buildAssetInflowSchedule`). Порожній блок не
 * показується. У денну норму ці надходження НЕ входять (рішення власника
 * окремо, див. докблок `inflowSchedule.ts`).
 */
import { useMemo, useState } from "react";
import { pluralDays } from "@sergeant/shared";
import {
  buildAssetInflowSchedule,
  type AssetInflowKind,
} from "@sergeant/finyk-domain/domain/assets";
import { Button } from "@shared/components/ui/Button";
import { Card } from "@shared/components/ui/Card";
import { Money } from "@shared/components/ui/Money";
import { messages } from "@shared/i18n";
import { formatDateShort } from "@shared/lib/time/formatDate";
import { toDomainAsset } from "../lib/manualAssetAdapter";
import { HIDDEN_AMOUNT_MASK } from "../lib/balanceVisibility";
import type { ManualAsset } from "../hooks/useStorage";

const t = messages.finyk.debtAssets;
const VISIBLE = 4;

const KIND_LABEL: Record<AssetInflowKind, string> = {
  ovdp_coupon: t.inflowCoupon,
  ovdp_principal: t.inflowMaturity,
  deposit_end: t.inflowDepositEnd,
};

export function AssetsInflows({
  manualAssets,
  showBalance,
}: {
  manualAssets: readonly ManualAsset[];
  showBalance: boolean;
}) {
  const [all, setAll] = useState(false);
  const flows = useMemo(
    () => buildAssetInflowSchedule((manualAssets ?? []).map(toDomainAsset)),
    [manualAssets],
  );
  if (flows.length === 0) return null;
  const shown = all ? flows : flows.slice(0, VISIBLE);
  return (
    <Card padding="md" className="space-y-2" data-testid="finyk-asset-inflows">
      <h2 className="text-style-label text-text">{t.inflowsTitle}</h2>
      <ul className="space-y-1.5">
        {shown.map((flow) => (
          <li
            key={flow.id}
            className="flex items-baseline justify-between gap-3 text-style-body"
          >
            <span className="min-w-0">
              <span className="text-text">{flow.name}</span>{" "}
              <span className="text-style-caption text-muted">
                {KIND_LABEL[flow.kind]} ·{" "}
                {formatDateShort(flow.dueDate, { withYear: true })} ·{" "}
                {t.inflowDaysLeft
                  .replace("{n}", String(flow.daysLeft))
                  .replace("{unit}", pluralDays(flow.daysLeft))}
              </span>
            </span>
            <span className="shrink-0 tabular-nums text-text">
              {showBalance ? (
                <Money amount={flow.amount} signed kopecks tone="inherit" />
              ) : (
                HIDDEN_AMOUNT_MASK
              )}
            </span>
          </li>
        ))}
      </ul>
      {flows.length > VISIBLE && (
        <Button
          variant="text"
          size="sm"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
        >
          {all ? "Показати менше" : `Показати всі (${flows.length})`}
        </Button>
      )}
    </Card>
  );
}
