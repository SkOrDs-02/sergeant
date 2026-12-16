/**
 * Last validated: 2026-08-18
 * Status: Active
 *
 * «У кошик Сільпо» зі списку покупок — екран підтвердження (Silpo
 * integration трек G, спека
 * `docs/work/specs/silpo-mcp-integration.md` §
 * «Cart (MCP write path)»).
 *
 * Стадії: preview (search-only, `cartPreview()` — нічого не пише) →
 * підтвердження (людина відмічає позиції, обирає альтернативу, крутить
 * степер) → apply (`cartApply()` пише РІВНО відмічене) → success
 * (підтвердження + посилання на кошик Сільпо, якщо є). Помилки ніколи не
 * пропускаємо нагору — список покупок і решта сторінки лишаються
 * робочими, навіть якщо Сільпо зараз недоступне.
 */
import { useState } from "react";
import { Select } from "@shared/components/ui/Select";
import { formatMoneyFromKopecks, safeSilpoHref } from "@sergeant/shared";
import { Sheet } from "@shared/components/ui/Sheet";
import { Notice } from "@shared/components/ui/Notice";
import { Button } from "@shared/components/ui/Button";
import { ChoiceCheckbox } from "@shared/components/ui/Choice";
import { ConfirmDialog } from "@shared/components/ui/ConfirmDialog";
import { Icon } from "@shared/components/ui/Icon";
import { Money } from "@shared/components/ui/Money";
import { messages } from "@shared/i18n/uk";
import { cn } from "@shared/lib/ui/cn";
import type { SilpoCartDto, SilpoCartMatchDto } from "@shared/api";
import {
  useSilpoCart,
  type SilpoCartErrorKind,
  type SilpoCartRow as SilpoCartRowData,
} from "../hooks/useSilpoCart";
import {
  toSilpoPreviewItems,
  type SilpoCartSourceItem,
} from "../lib/silpoCartItems";
import {
  formatCartLineQty,
  formatCartQty,
  isWeightedMatch,
  minQty,
  qtyStep,
} from "../lib/silpoCartQty";

export interface SilpoCartSheetProps {
  open: boolean;
  onClose: () => void;
  /** Невідмічені позиції списку покупок — вже обчислені викликачем. */
  items: SilpoCartSourceItem[];
}

const COPY = messages.nutrition.silpoCart;

function errorCopy(kind: SilpoCartErrorKind): string | null {
  switch (kind) {
    case "not_connected":
      return COPY.errorNotConnected;
    case "reauth_required":
      return COPY.errorReauthRequired;
    case "unavailable":
      return COPY.errorUnavailable;
    case "unknown":
      return COPY.errorUnknown;
    default:
      return null;
  }
}

function ErrorBanner({
  kind,
  onRetry,
}: {
  kind: SilpoCartErrorKind;
  onRetry: () => void;
}) {
  const text = errorCopy(kind);
  if (!text) return null;
  return (
    <Notice
      tone="ink"
      role="alert"
      aria-live="assertive"
      className="flex items-start gap-2.5"
    >
      <div className="min-w-0 flex-1">
        <p className="text-style-body text-text">{text}</p>
        {/* not_connected/reauth_required вирішуються в Налаштуваннях, не
            повтором того самого запиту — там "спробувати ще раз" лише
            повторив би той самий 409. */}
        {(kind === "unavailable" || kind === "unknown") && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-1.5 touch-target text-style-label font-semibold text-text underline underline-offset-2 focus-ring rounded-lg"
          >
            {COPY.retryCta}
          </button>
        )}
      </div>
    </Notice>
  );
}

function QtyStepper({
  qty,
  match,
  onChange,
  disabled,
}: {
  qty: number;
  /** Обраний товар: від нього залежить крок і одиниця (кг для вагового). */
  match: SilpoCartMatchDto | undefined;
  onChange: (qty: number) => void;
  disabled: boolean;
}) {
  const step = qtyStep(match);
  return (
    <div className="flex items-center gap-1 shrink-0">
      <button
        type="button"
        aria-label={COPY.decreaseQty}
        disabled={disabled || qty <= minQty(match)}
        onClick={() => onChange(qty - step)}
        className="w-9 h-9 min-h-[44px] min-w-[44px] rounded-lg border border-border-strong flex items-center justify-center text-text hover:bg-line/40 disabled:opacity-40 transition-colors focus-ring"
      >
        <Icon name="minus" size="sm" aria-hidden />
      </button>
      <span className="min-w-6 text-center text-style-label tabular-nums text-text whitespace-nowrap">
        {formatCartQty(match, qty)}
      </span>
      <button
        type="button"
        aria-label={COPY.increaseQty}
        disabled={disabled}
        onClick={() => onChange(qty + step)}
        className="w-9 h-9 min-h-[44px] min-w-[44px] rounded-lg border border-border-strong flex items-center justify-center text-text hover:bg-line/40 disabled:opacity-40 transition-colors focus-ring"
      >
        <Icon name="plus" size="sm" aria-hidden />
      </button>
    </div>
  );
}

function MatchPicker({
  matches,
  selectedLagerId,
  onSelect,
  disabled,
}: {
  matches: SilpoCartMatchDto[];
  selectedLagerId: string | null;
  onSelect: (lagerId: string) => void;
  disabled: boolean;
}) {
  if (matches.length < 2) return null;
  return (
    <div className="text-style-caption text-subtle flex items-center gap-1.5">
      <Select
        size="sm"
        value={selectedLagerId ?? ""}
        disabled={disabled}
        onChange={(e) => onSelect(e.target.value)}
        aria-label={COPY.altPickerLabel}
        className="text-style-caption"
      >
        {matches.map((m) => (
          <option key={m.lagerId} value={m.lagerId}>
            {m.name}:{" "}
            {formatMoneyFromKopecks(m.priceKop, {
              minFractionDigits: 2,
            })}
          </option>
        ))}
      </Select>
    </div>
  );
}

function NeedLine({ need }: { need: string | undefined }) {
  if (!need) return null;
  return (
    <span className="min-w-0 truncate text-style-caption text-subtle">
      {COPY.needFromList} {need}
    </span>
  );
}

function CartRow({
  row,
  need,
  index,
  disabled,
  onToggle,
  onQty,
  onSelectMatch,
}: {
  row: SilpoCartRowData;
  /** Кількість зі списку покупок ("360 г"), якщо вона не голе число. */
  need: string | undefined;
  index: number;
  disabled: boolean;
  onToggle: (index: number) => void;
  onQty: (index: number, qty: number) => void;
  onSelectMatch: (index: number, lagerId: string) => void;
}) {
  if (row.unmatched) {
    return (
      <li className="flex items-start gap-2.5 py-2">
        <div className="min-w-0 flex-1">
          <div className="text-style-label text-text truncate">{row.query}</div>
          <div className="grid text-style-caption text-subtle">
            <NeedLine need={need} />
            <span>{COPY.unmatched}</span>
          </div>
        </div>
      </li>
    );
  }

  const selected = row.matches.find((m) => m.lagerId === row.selectedLagerId);

  return (
    <li className="grid gap-2 py-2">
      <div className="flex items-center gap-2.5">
        <ChoiceCheckbox
          checked={row.checked}
          disabled={disabled}
          onChange={() => onToggle(index)}
          className="min-w-0 flex-1"
          label={
            // `min-w-0` на кожній дитині grid: трек інакше має
            // `min-width: auto` і `truncate` не спрацьовує.
            <span className="grid min-w-0">
              <span
                className={cn(
                  "min-w-0 truncate text-style-body font-semibold text-text",
                  !row.checked && "opacity-50",
                )}
              >
                {selected?.name ?? row.query}
              </span>
              {selected && (
                <span className="min-w-0 truncate text-style-caption text-subtle">
                  <Money amount={selected.priceKop / 100} kopecks />
                  {` ${COPY.pricePer} `}
                  {/* Ваговому Сільпо дає ціну за кг, а `displayRatio`
                      («100г») лише одиниця показу на сайті. */}
                  {isWeightedMatch(selected)
                    ? COPY.perKg
                    : (selected.displayRatio ?? selected.unit)}
                  {/* Стара ціна поруч, а не замість: сам по собі значок
                      «-14%» не каже, скільки це в гривнях, а перекреслена
                      сума робить вигоду видимою без арифметики. Сервер уже
                      гарантує, що вона строго більша (`normalizeCartMatch`). */}
                  {selected.oldPriceKop != null && (
                    <>
                      {" "}
                      <s className="opacity-60">
                        <Money amount={selected.oldPriceKop / 100} kopecks />
                      </s>{" "}
                      <span className="text-text font-semibold">
                        −
                        {Math.round(
                          (1 - selected.priceKop / selected.oldPriceKop) * 100,
                        )}
                        %
                      </span>
                    </>
                  )}
                  {!selected.available && (
                    <span className="ml-1 text-text font-semibold">
                      {COPY.outOfStock}
                    </span>
                  )}
                </span>
              )}
              <NeedLine need={need} />
            </span>
          }
        />
        <QtyStepper
          qty={row.qty}
          match={selected}
          disabled={disabled || !row.checked}
          onChange={(qty) => onQty(index, qty)}
        />
      </div>
      <div className="pl-11">
        <MatchPicker
          matches={row.matches}
          selectedLagerId={row.selectedLagerId}
          disabled={disabled || !row.checked}
          onSelect={(lagerId) => onSelectMatch(index, lagerId)}
        />
      </div>
    </li>
  );
}

function SuccessView({
  cart,
  onClose,
  onClear,
  clearPending,
  cleared,
  clearErrorKind,
}: {
  cart: SilpoCartDto;
  onClose: () => void;
  onClear: () => void;
  clearPending: boolean;
  cleared: boolean;
  clearErrorKind: SilpoCartErrorKind;
}) {
  // sec-29: `cartUrl` приходить з upstream Сільпо. Сервер уже відсікає
  // не-https і чужі хости, тут друга лінія: посилання без перевірки дало б
  // open redirect (або `javascript:`) з довірою Sergeant. Невалідне — кнопку
  // ховаємо, як і для порожнього кошика.
  const cartHref = safeSilpoHref(cart.cartUrl);
  return (
    // `grid-cols-[minmax(0,1fr)]`: трек grid за замовчуванням не вужчий за
    // min-content дітей, і довга назва товару розпирала аркуш ширше за екран
    // (горизонтальний скрол, iPhone 2026-12-16).
    <div
      role="status"
      aria-live="polite"
      className="grid grid-cols-[minmax(0,1fr)] gap-4"
    >
      <div className="flex items-center gap-2.5">
        <p className="text-style-label text-text">{COPY.successTitle}</p>
      </div>
      <ul className="divide-y divide-line border-y border-line">
        {cart.items.map((item, i) => (
          <li
            key={`${i}:${item.name}`}
            className="flex items-start justify-between gap-3 py-2 text-style-body text-text"
          >
            {/* Переносимо, а не обрізаємо: у кінці рядка кількість («× 0,75»),
                і `truncate` ховав саме її. */}
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {item.name} × {formatCartLineQty(item.quantity)}
            </span>
            <Money
              amount={item.subtotalKop / 100}
              kopecks
              className="shrink-0"
            />
          </li>
        ))}
      </ul>
      {cart.totalKop != null && (
        <div className="flex items-center justify-between text-style-label text-text">
          <span>{COPY.totalLabel}</span>
          <Money amount={cart.totalKop / 100} kopecks />
        </div>
      )}
      {cartHref && (
        <a
          href={cartHref}
          target="_blank"
          rel="noopener noreferrer"
          className="min-h-[44px] rounded-lg border border-border-strong text-text flex items-center justify-center text-style-label font-semibold hover:bg-line/40 transition-colors focus-ring"
        >
          {COPY.successCartLink}
        </a>
      )}
      <Button type="button" variant="solid" className="h-12" onClick={onClose}>
        {COPY.closeCta}
      </Button>
      {/* Помилився списком — прибрати все одним тапом дешевше, ніж знімати
          позиції по одній у чужому застосунку. Після очищення кнопка
          зникає: чистити порожній кошик нема сенсу. */}
      {/* Збій очищення мусить бути видимим: без банера спінер просто гас,
          кнопка поверталась у вихідний стан, і людина читала це як «нічого
          не сталось», хоча кошик у Сільпо лишався повним. */}
      <ErrorBanner kind={clearErrorKind} onRetry={onClear} />
      {cleared ? (
        <p className="text-style-caption text-subtle text-center">
          {COPY.cleared}
        </p>
      ) : (
        <Button
          type="button"
          variant="text"
          size="sm"
          className="min-h-[44px] text-danger-strong hover:text-danger-strong"
          onClick={onClear}
          disabled={clearPending}
          loading={clearPending}
        >
          {clearPending ? COPY.clearing : COPY.clearCta}
        </Button>
      )}
    </div>
  );
}

export function SilpoCartSheet({ open, onClose, items }: SilpoCartSheetProps) {
  // `need` лише для показу: у тіло й ключ preview-запиту він не йде. Без
  // useMemo: викликач і так щоразу дає новий масив, а ключ хешується за вмістом.
  const previewItems = toSilpoPreviewItems(items);
  const {
    isLoading,
    previewErrorKind,
    refetchPreview,
    rows,
    checkedCount,
    totalKop,
    toggleRow,
    setQty,
    selectMatch,
    apply,
    applyResult,
    applyPending,
    applyErrorKind,
    clear,
    clearResult,
    clearPending,
    clearErrorKind,
    reset,
  } = useSilpoCart({
    enabled: open,
    items: previewItems,
    needs: items.map((item) => item.need),
  });

  const [confirmClear, setConfirmClear] = useState(false);

  // Sheet закрився → локальний вибір скидається (той самий render-phase-
  // reset idiom, що `SilpoPantryReplenishSheet.tsx`).
  const [prevOpen, setPrevOpen] = useState(open);
  if (!open && prevOpen) {
    setPrevOpen(false);
    setConfirmClear(false);
    reset();
  } else if (open && !prevOpen) {
    setPrevOpen(true);
  }

  const busy = applyPending;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={COPY.sheetTitle}
      description={applyResult ? undefined : COPY.sheetDescription}
      panelClassName="nutrition-sheet"
      zIndex={100}
      footer={
        applyResult ? undefined : (
          <div className="flex gap-2 p-4">
            <Button
              type="button"
              variant="outline"
              className="flex-1 h-12"
              onClick={onClose}
              disabled={busy}
            >
              {COPY.cancelCta}
            </Button>
            <Button
              type="button"
              variant="solid"
              className="flex-1 h-12"
              disabled={busy || checkedCount === 0}
              loading={busy}
              onClick={apply}
            >
              {busy ? COPY.applying : `${COPY.applyCta} (${checkedCount})`}
            </Button>
          </div>
        )
      }
    >
      {applyResult ? (
        <>
          <SuccessView
            cart={clearResult ?? applyResult}
            onClose={onClose}
            onClear={() => setConfirmClear(true)}
            clearPending={clearPending}
            cleared={clearResult != null}
            clearErrorKind={clearErrorKind}
          />
          <ConfirmDialog
            open={confirmClear}
            title={COPY.clearConfirmTitle}
            description={COPY.clearConfirmBody}
            confirmLabel={COPY.clearConfirmCta}
            cancelLabel={COPY.cancelCta}
            danger
            onConfirm={() => {
              setConfirmClear(false);
              clear();
            }}
            onCancel={() => setConfirmClear(false)}
          />
        </>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          {isLoading && (
            <p className="text-style-caption text-subtle">{COPY.loading}</p>
          )}
          {previewErrorKind && (
            <ErrorBanner kind={previewErrorKind} onRetry={refetchPreview} />
          )}
          {!isLoading && !previewErrorKind && rows.length === 0 && (
            <p className="text-style-caption text-subtle">{COPY.emptyList}</p>
          )}
          {!isLoading && !previewErrorKind && rows.length > 0 && (
            <>
              <ul
                role="group"
                aria-label={COPY.listAria}
                className="divide-y divide-line"
              >
                {rows.map((row, i) => (
                  <CartRow
                    key={`${i}:${row.query}`}
                    row={row}
                    need={items[i]?.need}
                    index={i}
                    disabled={busy}
                    onToggle={toggleRow}
                    onQty={setQty}
                    onSelectMatch={selectMatch}
                  />
                ))}
              </ul>
              <div className="flex items-center justify-between border-t border-line pt-3 text-style-label text-text">
                <span>{COPY.totalLabel}</span>
                <Money amount={totalKop / 100} kopecks />
              </div>
              {/* Нагадування приватності перед записом у зовнішній кошик —
                  повний текст обіцянки живе на картці Сільпо в
                  Налаштуваннях (`SilpoPrivacyPromise`). */}
              <p className="text-style-body text-subtle">
                {COPY.privacyReminder}
              </p>
              {applyErrorKind && (
                <ErrorBanner kind={applyErrorKind} onRetry={apply} />
              )}
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}
