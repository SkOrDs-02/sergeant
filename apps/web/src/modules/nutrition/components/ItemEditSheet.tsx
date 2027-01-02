/**
 * Last validated: 2026-12-24
 * Status: Active
 */
import { cn } from "@shared/lib/ui/cn";
import { useState, type Dispatch, type SetStateAction } from "react";
import { Input, FIELD_LABEL } from "@shared/components/ui/Input";
import { DisclosureRow } from "@shared/components/ui/DisclosureRow";
import { Icon } from "@shared/components/ui/Icon";
import { Button } from "@shared/components/ui/Button";
import { Sheet } from "@shared/components/ui/Sheet";
import { normalizeUnit } from "../lib/pantryTextParser";
import { normalizeAmountInput } from "@shared/lib/format/amount";
import { keepFieldFocusProps } from "@shared/lib/ui/keepFieldFocus";
import { NAME_MAX_LEN } from "@shared/lib/text/limits";
import { failedCopy } from "@shared/i18n/failedCopy";
import { nutritionPagesMessages } from "@shared/i18n/uk.nutritionPages";
import { SelectRow } from "./SelectRow";
import type { Pantry } from "@sergeant/nutrition-domain";

const t = nutritionPagesMessages.item;

/** Абсурдна кількість позиції — межа проти зайвого нуля, не дієтологія. */
const MAX_ITEM_QTY = 100_000;

export interface ItemEditState {
  open: boolean;
  idx: number;
  name: string;
  qty: string;
  unit: string;
  err: string;
  /** Місце, у якому позиція лежить зараз. Порожньо — легасі-шлях тексту. */
  pantryId: string;
  /** Стабільний id позиції на момент відкриття; порожньо - легасі без id. */
  itemId: string;
}

/** Крок «−» і «+» за одиницею: 500 г по одному граму не гортають. */
function stepFor(unit: string): number {
  const u = normalizeUnit(unit);
  if (u === "г" || u === "мл") return 50;
  if (u === "кг" || u === "л") return 0.5;
  return 1;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
/** Число назад у поле: десяткова кома, як усюди в інтерфейсі. */
const toField = (n: number) => String(round2(n)).replace(".", ",");
/** Введена кількість або `null`, якщо поле порожнє чи не число. */
function parseQty(raw: string): number | null {
  const str = String(raw || "").trim();
  const n = str === "" ? NaN : Number(normalizeAmountInput(str));
  return Number.isFinite(n) ? n : null;
}

interface ItemEditSheetProps {
  itemEdit: ItemEditState;
  setItemEdit: Dispatch<SetStateAction<ItemEditState>>;
  onClose: () => void;
  onSave: (
    idx: number,
    name: string | null,
    qty: number | null,
    unit: string | null,
    pantryId: string | null,
  ) => void;
  /** «Прибрати з комори»; скасування дає тост. */
  onRemove: () => void;
  /**
   * «Закінчилось»: прибирає позицію, аркуш лишається відкритим і пропонує
   * покупки. Повертає відкат або `null`, якщо прибирати вже нічого.
   */
  onFinish: () => (() => void) | null;
  /** Додати назву в список покупок; false лишає аркуш відкритим. */
  onAddToShopping?: ((name: string) => boolean | void) | undefined;
  /** «Знайти страву»; без значення страв із цим продуктом немає. */
  onFindRecipe?: (() => void) | undefined;
  /** Збережено половину: власник показує тост із відкатом. */
  onHalved: (left: string) => void;
  /** Місця зберігання — для перемикача нижче. */
  places: readonly Pantry[];
  /** Фокус після закриття, коли рядка, що відкрив аркуш, уже немає. */
  returnFocusFallback?: (() => HTMLElement | null) | undefined;
}

export function ItemEditSheet({
  itemEdit,
  setItemEdit,
  onClose,
  onSave,
  onRemove,
  onFinish,
  onAddToShopping,
  onFindRecipe,
  onHalved,
  places,
  returnFocusFallback,
}: ItemEditSheetProps) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  // Після «Закінчилось»: відкат уже прибраної позиції.
  const [finished, setFinished] = useState<{ undo: () => void } | null>(null);
  const [shoppingRejected, setShoppingRejected] = useState(false);

  const close = () => {
    setFinished(null);
    setShoppingRejected(false);
    setDetailsOpen(false);
    onClose();
  };
  const patch = (next: Partial<ItemEditState>) =>
    setItemEdit((s) => ({ ...s, err: "", ...next }));

  const qty = parseQty(itemEdit.qty);
  const step = stepFor(itemEdit.unit);
  const setQty = (n: number) =>
    patch({ qty: toField(Math.min(MAX_ITEM_QTY, Math.max(0, n))) });

  /** Зберігає поля аркуша; `false`, якщо щось не заповнено. */
  const save = (qtyOverride?: number): boolean => {
    const nameStr = String(itemEdit.name || "").trim();
    if (!nameStr) {
      setDetailsOpen(true);
      setItemEdit((s) => ({ ...s, err: t.nameRequired }));
      return false;
    }
    const unitStr = String(itemEdit.unit || "").trim();
    const nextQty = qtyOverride ?? qty;
    // Кома — норма на UA-клавіатурі, тож `parseQty` нормалізує так само, як
    // усюди; відʼємне й абсурдну кількість відсікаємо тут (спека
    // beta-input-boundaries).
    if (
      (nextQty === null && String(itemEdit.qty || "").trim() !== "") ||
      (nextQty !== null && (nextQty < 0 || nextQty > MAX_ITEM_QTY))
    ) {
      setItemEdit((s) => ({ ...s, err: t.qtyInvalid }));
      return false;
    }
    // Місце їде разом зі «Зберегти», а не одразу при виборі: закритий без
    // збереження аркуш не мусить лишати переїзд, який уже стався.
    onSave(
      itemEdit.idx,
      nameStr,
      nextQty,
      unitStr === "" ? null : normalizeUnit(unitStr),
      itemEdit.pantryId || null,
    );
    setDetailsOpen(false);
    return true;
  };

  if (finished) {
    return (
      <Sheet
        open={!!itemEdit.open}
        onClose={close}
        title={itemEdit.name}
        panelClassName="nutrition-sheet"
        zIndex={120}
        returnFocusFallback={returnFocusFallback}
        footer={
          <div className="grid gap-2">
            {onAddToShopping && (
              <Button
                className="w-full"
                onClick={() => {
                  if (onAddToShopping(itemEdit.name) === false) {
                    setShoppingRejected(true);
                    return;
                  }
                  close();
                }}
              >
                {t.toShopping}
              </Button>
            )}
            <Button variant="outline" className="w-full" onClick={close}>
              {t.done}
            </Button>
            <Button
              variant="text"
              className="w-full"
              onClick={() => {
                finished.undo();
                close();
              }}
            >
              {t.undo}
            </Button>
          </div>
        }
      >
        <p role="status" className="text-style-body text-text">
          {t.gone}
        </p>
        {shoppingRejected && (
          <p role="alert" className="mt-2 text-style-label text-danger-strong">
            {failedCopy("додати в покупки")}
          </p>
        )}
      </Sheet>
    );
  }

  return (
    <Sheet
      open={!!itemEdit.open}
      onClose={close}
      title={itemEdit.name}
      panelClassName="nutrition-sheet"
      zIndex={120}
      returnFocusFallback={returnFocusFallback}
    >
      <div className="flex items-center justify-between gap-3">
        <Button
          variant="outline"
          iconOnly
          className="size-14 shrink-0"
          aria-label={t.less}
          disabled={!qty}
          {...keepFieldFocusProps}
          onClick={() => setQty((qty ?? 0) - step)}
        >
          <Icon name="minus" size="md" aria-hidden />
        </Button>
        {/* Число саме є полем: тап ставить курсор, підпис одиниці поруч. */}
        <div className="flex min-w-0 flex-1 items-baseline justify-center gap-1.5">
          <div className="min-w-0 max-w-full w-fit">
            <Input
              variant="ghost"
              className="text-style-display text-[40px]! h-14 max-w-full px-1 text-center tabular-nums"
              style={{ width: `${Math.max(2, itemEdit.qty.length) + 0.5}ch` }}
              value={itemEdit.qty}
              onChange={(e) => patch({ qty: e.target.value })}
              inputMode="decimal"
              placeholder="0"
              maxLength={12}
              aria-label={t.qty}
              showCharCount={false}
            />
          </div>
          {itemEdit.unit && (
            <span className="shrink-0 text-style-body text-muted">
              {itemEdit.unit}
            </span>
          )}
        </div>
        <Button
          variant="outline"
          iconOnly
          className="size-14 shrink-0"
          aria-label={t.more}
          {...keepFieldFocusProps}
          onClick={() => setQty((qty ?? 0) + step)}
        >
          <Icon name="plus" size="md" aria-hidden />
        </Button>
      </div>

      {itemEdit.err ? (
        <div
          role="alert"
          className="mt-2 text-center text-style-label text-danger-strong"
        >
          {itemEdit.err}
        </div>
      ) : null}

      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button
          variant="outline"
          className="px-2"
          disabled={!qty}
          {...keepFieldFocusProps}
          onClick={() => {
            const half = round2((qty ?? 0) / 2);
            if (save(half))
              onHalved(
                [toField(half), itemEdit.unit].filter(Boolean).join(" "),
              );
          }}
        >
          {t.half}
        </Button>
        <Button
          variant="outline"
          {...keepFieldFocusProps}
          onClick={() => {
            const undo = onFinish();
            if (undo) setFinished({ undo });
            else close();
          }}
        >
          {t.out}
        </Button>
        {onFindRecipe && qty !== 0 && (
          <Button
            variant="outline"
            className="col-span-2"
            {...keepFieldFocusProps}
            onClick={onFindRecipe}
          >
            {nutritionPagesMessages.findRecipe.open}
          </Button>
        )}
      </div>

      <div className="mt-4">
        {/* Місце живе тут, а не в рядку списку: список відповідає на «що в
            мене є», а «де воно лежить» це вже про одну позицію (звіт
            власника 2026-09-02). */}
        {itemEdit.pantryId && places.length > 1 && (
          <SelectRow
            id="pantry-item-place"
            label={t.place}
            value={itemEdit.pantryId}
            options={places.map((p) => ({
              value: p.id,
              label: p.name || nutritionPagesMessages.menu.pantry,
            }))}
            onChange={(pantryId) => patch({ pantryId })}
          />
        )}
        <DisclosureRow
          title={t.nameAndUnit}
          {...(itemEdit.unit && {
            value: (
              <span className="font-normal text-muted">{itemEdit.unit}</span>
            ),
          })}
          open={detailsOpen}
          onToggle={() => setDetailsOpen((v) => !v)}
        >
          <div>
            <div className={cn(FIELD_LABEL, "mb-1")}>{t.name}</div>
            <Input
              value={itemEdit.name}
              onChange={(e) => patch({ name: e.target.value })}
              placeholder={t.name}
              maxLength={NAME_MAX_LEN}
              showCharCount={false}
              aria-label={t.name}
            />
          </div>
          <div>
            <div className={cn(FIELD_LABEL, "mb-1")}>{t.unit}</div>
            <Input
              value={itemEdit.unit}
              onChange={(e) => patch({ unit: e.target.value })}
              placeholder={t.unitPlaceholder}
              maxLength={16}
              showCharCount={false}
              aria-label={t.unit}
            />
          </div>
        </DisclosureRow>
      </div>

      <Button
        className="mt-5 h-12 w-full"
        {...keepFieldFocusProps}
        onClick={() => save()}
      >
        {t.save}
      </Button>
      <Button
        variant="text"
        className="mt-2 w-full text-danger-strong hover:text-danger-strong dark:text-danger dark:hover:text-danger"
        {...keepFieldFocusProps}
        onClick={onRemove}
      >
        {nutritionPagesMessages.pantry.remove}
      </Button>
    </Sheet>
  );
}
