import { Card } from "@shared/components/ui/Card";
import { FirstCloudPullGate } from "@shared/components/ui/EmptyState";
import { formatNumberUk } from "@sergeant/shared";

import { Button } from "@shared/components/ui/Button";
import { Money } from "@shared/components/ui/Money";
import { messages } from "@shared/i18n/uk";
import { finykPagesMessages } from "@shared/i18n/uk.finykPages";
import { cn } from "@shared/lib/ui/cn";
import type { useAssetsState } from "./useAssetsState";

const debtAssets = messages.finyk.debtAssets;
const t = finykPagesMessages.assets;

type State = ReturnType<typeof useAssetsState>;

export function AssetsNetworthCard({
  networth,
  totalAssets,
  totalDebt,
  showBalance,
  excluded = [],
  onAddAsset,
}: Pick<State, "networth" | "totalAssets" | "totalDebt" | "showBalance"> & {
  /** Валютні активи без курсу: у капітал не входять, картка їх називає. */
  excluded?: State["excludedAssets"];
  /** «Додати актив» під рядком-поясненням для порожнього капіталу. */
  onAddAsset?: (() => void) | undefined;
}) {
  const isEmpty = totalAssets + totalDebt === 0;
  const body = (
    <div className="relative">
      <p className="text-style-overline text-finyk-tint-label">{t.capital}</p>
      {/* H.2: число й підписи на тинті чорнилом; ієрархію несуть розмір і вага. */}
      <div
        className={cn(
          "mt-1 text-style-display tnum flex items-center gap-1.5",
          "text-text",
          !showBalance && "tracking-widest",
        )}
      >
        {showBalance ? (
          /*
              AI-CONTEXT: до 2026-08-06 тут стояла САМОРОБНА обробка тирів —
              одометр для цілого плюс окремий `span` із власним кеглем і
              власним приглушеним кольором для ₴. Тобто дубль того, що
              робить `Money`, на найпомітнішому числі застосунку: свої
              пропорції, свій тон, без вузького нерозривного перед символом.

              Одометр пішов не заради спрощення, а за рішенням власника по
              П5 (варіант C): рух читає СТРУКТУРУ числа — у тирного числа
              каскад, у без-тирного відлік. Капітал має тири, отже каскад.
              Лічильник тут був найсильнішим аргументом «виглядає однаково
              в будь-якому дашборді».

              Заразом зник `role="img"` з `aria-label`: він існував лише
              тому, що барабани одометра доводилось ховати від скрінрідера
              (цифри, що крутяться, читались би як шум). Каскад — звичайний
              текст, і його читають як текст.
            */
          <Money amount={networth} animate tone="inherit" />
        ) : (
          "\u2022\u2022\u2022\u2022\u2022\u2022"
        )}
      </div>
      {excluded.length > 0 && (
        <p className="mt-1 text-style-label font-medium">
          {showBalance
            ? t.excluded.replace(
                "{amounts}",
                excluded
                  .map((x) => `${formatNumberUk(x.amount)} ${x.symbol}`)
                  .join(` ${t.and} `),
              )
            : t.excludedHidden}
        </p>
      )}
      {isEmpty && onAddAsset && (
        <div className="mt-2 space-y-1">
          <p className="text-style-caption text-text">
            {debtAssets.networthExplain}
          </p>
          <Button variant="outline" size="sm" onClick={onAddAsset}>
            {debtAssets.networthAddAsset}
          </Button>
        </div>
      )}
      {isEmpty || showBalance ? null : (
        <p className="text-style-caption text-text mt-3">Суми приховано</p>
      )}
    </div>
  );
  return (
    <Card
      prominence={isEmpty ? "panel" : "hero"}
      tone="finyk"
      padding="md"
      className="text-text"
    >
      {/* bv-first-pull-gaps: «0 ₴ Загальний капітал» на новому пристрої
          виглядав як правдивий нуль, поки рахунки ще їдуть з хмари. */}
      {isEmpty ? <FirstCloudPullGate compact>{body}</FirstCloudPullGate> : body}
    </Card>
  );
}
