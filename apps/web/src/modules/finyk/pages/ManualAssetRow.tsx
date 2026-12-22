/**
 * Рядок власного активу в «Активах». Для старого гривневого активу — як
 * раніше (сума вручну, редагування й видалення); для депозиту, ОВДП, фонду
 * і негривневого — вартість на сьогодні й деталі `SavingsAssetDetails`
 * (спека `docs/work/specs/finyk-savings-assets.md`). Параметри типу після
 * створення не редагуються: рух грошей і оцінки йдуть журналом.
 */
import { useState } from "react";
import { Button } from "@shared/components/ui/Button";
import { Money } from "@shared/components/ui/Money";
import {
  assetKindOf,
  assetValueMinor,
  countExcludedManualAssets,
  getManualAssetCurrencySymbol,
  isAssetMatured,
} from "@sergeant/finyk-domain/domain/assets";
import { toDomainAsset } from "../lib/manualAssetAdapter";
import { messages } from "@shared/i18n";
import { finykPagesMessages } from "@shared/i18n/uk.finykPages";
import { DisclosureRow } from "@shared/components/ui/DisclosureRow";
import type { ManualAsset } from "../hooks/useStorage";
import { SavingsAssetDetails, type AssetChange } from "./SavingsAssetDetails";

const savings = messages.finyk.savingsAssets;
const t = finykPagesMessages.assets;

export function ManualAssetRow({
  asset,
  today,
  showBalance,
  onEdit,
  onDelete,
  onChange,
}: {
  asset: ManualAsset;
  today: string;
  showBalance: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onChange: (next: AssetChange) => void;
}) {
  const a = toDomainAsset(asset);
  const kind = assetKindOf(a);
  const currency = String(a.currency ?? "UAH");
  const typed = kind !== "other";
  const valueMajor = typed ? assetValueMinor(a, today) / 100 : Number(a.amount);
  // Без курсу актив у капітал не йде: рядок каже це й веде до поля курсу.
  const excluded = countExcludedManualAssets([a]) > 0;
  const matured = typed && isAssetMatured(a, today);
  const kindLabel = savings.kinds[kind];
  const caption = excluded
    ? t.notInCapital
    : matured
      ? t.matured
      : typed && !a.name.toLowerCase().includes(kindLabel.toLowerCase())
        ? kindLabel
        : undefined;
  const [open, setOpen] = useState(false);
  const toggle = () => {
    setOpen((v) => !v);
    if (open || !excluded) return;
    requestAnimationFrame(() =>
      document.getElementById(`asset-rate-${a.id}`)?.focus(),
    );
  };
  return (
    <DisclosureRow
      title={a.name}
      caption={caption}
      captionTone={matured ? "warning" : "muted"}
      value={
        showBalance ? (
          <Money
            amount={valueMajor}
            symbol={getManualAssetCurrencySymbol(currency)}
            tone="inherit"
          />
        ) : (
          "••••"
        )
      }
      prompt={excluded ? t.setRate : undefined}
      open={open}
      onToggle={toggle}
    >
      {(typed || currency !== "UAH") && (
        <SavingsAssetDetails
          asset={asset}
          today={today}
          showBalance={showBalance}
          onChange={onChange}
        />
      )}
      <div className="-ml-2 flex gap-2">
        {!typed && (
          <Button
            type="button"
            variant="text"
            size="sm"
            onClick={onEdit}
            aria-label={`Редагувати актив ${a.name}`}
          >
            {t.edit}
          </Button>
        )}
        <Button
          type="button"
          variant="text"
          size="sm"
          onClick={onDelete}
          aria-label={`Видалити актив ${a.name}`}
        >
          {t.remove}
        </Button>
      </div>
    </DisclosureRow>
  );
}
