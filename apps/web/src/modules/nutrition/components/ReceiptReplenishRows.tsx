/**
 * Last validated: 2026-12-04
 * Status: Active
 *
 * Рядки позицій чека з чекбоксами для аркушів поповнення комори: спільні для
 * чеків Сільпо (`SilpoPantryReplenishSheet`) і для будь-якого чека Фініка
 * (`ReceiptPantrySheet`). Виносилось із Сільпо-аркуша без зміни поведінки.
 */
import { Button } from "@shared/components/ui/Button";
import { ChoiceCheckbox } from "@shared/components/ui/Choice";
import { messages } from "@shared/i18n/uk";
import { cn } from "@shared/lib/ui/cn";
import { formatReceiptQty } from "@shared/lib/format/receiptQty";
import type { SilpoReplenishRow } from "../lib/silpoReplenish";

const COPY = messages.nutrition.pantryReplenish;

/**
 * Рядок згортання: під якою назвою позиція ляже в комору і як це скасувати.
 *
 * Показується ЛИШЕ коли згортання щось змінює — інакше він був би шумом на
 * кожному рядку чека. Кнопка живе поза `ChoiceCheckbox`: вкладений
 * інтерактив перехоплював би тап, призначений перемиканню самої позиції.
 */
function CollapseHint({
  row,
  onToggleKeepFull,
}: {
  row: SilpoReplenishRow;
  onToggleKeepFull: (itemId: number) => void;
}) {
  if (!row.genericName) return null;
  return (
    // Відступ тримає підказку під назвою позиції: позначка `ChoiceCheckbox`
    // = `px-3` (12) + 20 + `gap-3` (12) = 44px.
    <div className="flex items-center gap-2 pl-11 pr-1 pb-1">
      <span className="min-w-0 text-style-caption text-subtle truncate">
        {row.keepFull ? (
          COPY.keepFullActive
        ) : (
          <>
            {COPY.collapsedTo}{" "}
            <span className="text-text">{row.genericName}</span>
          </>
        )}
      </span>
      <Button
        type="button"
        variant="text"
        onClick={() => onToggleKeepFull(row.item.id)}
        className="shrink-0"
      >
        {row.keepFull ? COPY.shortenCta : COPY.keepFullCta}
      </Button>
    </div>
  );
}

function ReceiptItemRow({
  row,
  onToggle,
  onToggleKeepFull,
}: {
  row: SilpoReplenishRow;
  onToggle: (itemId: number) => void;
  onToggleKeepFull: (itemId: number) => void;
}) {
  const qtyLabel = formatReceiptQty(row.item.qty, row.item.unit);
  return (
    <li>
      <ChoiceCheckbox
        checked={row.checked}
        disabled={row.locked}
        onChange={() => onToggle(row.item.id)}
        label={
          <span className="flex items-center gap-2.5">
            {/* `min-w-0` і на собі, і на дітях: назви з чеків Сільпо
                («Молоко Яготинське 2,6% 900г») довгі, без нього `truncate`
                мовчить і рядок розпирає лист. */}
            <span className="grid min-w-0 flex-1">
              <span
                className={cn(
                  "min-w-0 truncate text-style-body font-semibold text-text",
                  !row.checked && "opacity-50",
                )}
              >
                {row.item.name}
              </span>
              <span className="min-w-0 truncate text-style-caption text-muted">
                {/* «Вже в коморі» переважає над «Уже є»/«Нова позиція», поки
                    взятий із чека продукт лежить у коморі (`row.locked`);
                    «Зазвичай не додаєш» пояснює зняту за замовчуванням
                    галочку. */}
                {row.locked
                  ? COPY.alreadyInPantry
                  : row.usuallySkipped && !row.checked
                    ? COPY.usuallySkipped
                    : row.matchedName
                      ? `${COPY.matchedPrefix} ${row.matchedName}`
                      : COPY.newPosition}
              </span>
            </span>
            {qtyLabel && (
              <span className="shrink-0 text-style-body font-medium tabular-nums text-text">
                {qtyLabel}
              </span>
            )}
          </span>
        }
      />
      <CollapseHint row={row} onToggleKeepFull={onToggleKeepFull} />
    </li>
  );
}

export function ReceiptRows({
  rows,
  labelledBy,
  onToggle,
  onToggleKeepFull,
}: {
  rows: readonly SilpoReplenishRow[];
  labelledBy: string;
  onToggle: (itemId: number) => void;
  onToggleKeepFull: (itemId: number) => void;
}) {
  return (
    <ul
      role="group"
      aria-labelledby={labelledBy}
      className="divide-y divide-line"
    >
      {rows.map((row) => (
        <ReceiptItemRow
          key={row.item.id}
          row={row}
          onToggle={onToggle}
          onToggleKeepFull={onToggleKeepFull}
        />
      ))}
    </ul>
  );
}
