/**
 * Last validated: 2026-08-17
 * Status: Active
 *
 * Одне гривневе поле для review-екрана чек-скану — той самий
 * `useDecimalDraft` контракт, що `TxRowSplitEditor.tsx::SplitAmountInput`
 * (кома не зникає під пальцями, порожнє поле ≠ 0). Тут — окремий файл,
 * бо поле спільне для `ReceiptReviewForm` (сума чека) і
 * `ReceiptReviewItemRow` (ціна/сума позиції).
 *
 * Clear-to-0 round-trip (CodeRabbit round 5, PR #818): очищення поля
 * комітить `onCommitKopiykas(0)` (порожнє → `hryvnia ?? 0` → `0`), батько
 * пише `kopiykas=0` назад у стан, і БЕЗ фіксу нижче цей зовнішній `0`
 * повертається сюди як `committed=0` — а `useDecimalDraft` бачить
 * "зовнішнє 0 ≠ чернетка-null" і форсовано переписує щойно очищене поле
 * на "0" (`useDecimalDraft.ts` докстрінг: "порожнє — це НЕ 0"). Фікс:
 * `kopiykas === 0` мапиться на `null` ще ДО того, як зайде в
 * `useDecimalDraft`, — тоді зовнішнє "порожньо" і чернетка-null
 * збігаються, і синхронізація мовчить. `onCommitKopiykas` як і раніше
 * отримує справжній `0` для порожнього поля — контракт назовні
 * для старих викликів не міняється. Поле з ознакою known додатково
 * розрізняє введений нуль та порожнє значення.
 */
import { Input, type InputSize } from "@shared/components/ui/Input";
import { useDecimalDraft } from "@shared/hooks/useDecimalDraft";
import { MAX_AMOUNT_HRYVNIA } from "@shared/lib/format/amount";
import { normalizeDecimalInput } from "@shared/lib/format/numberInput";
import { cn } from "@shared/lib/ui/cn";

export interface ReceiptMoneyInputProps {
  /** Значення в копійках (домен-інваріант) — конвертується в гривні лише
   * для показу/редагування тут. */
  kopiykas: number;
  /** true зберігає явний нуль, false відрізняє порожнє поле. */
  known?: boolean | undefined;
  onCommitKopiykas: (kopiykas: number, known: boolean) => void;
  ariaLabel: string;
  /** Привʼязка до `<Label htmlFor>` — опційна: не кожен виклик має власний
   * лейбл (напр. `ReceiptReviewItemRow` покладається лише на `ariaLabel`). */
  id?: string | undefined;
  disabled?: boolean | undefined;
  /** `sm` у рядку позиції, `md` для суми чека в формі. */
  size?: InputSize | undefined;
  className?: string | undefined;
  /** Підсвітка помилки (той самий стан, що й в інших полях форм). */
  error?: boolean | undefined;
  /** Текст під полем; з `error` стає червоним і читається скрінрідером. */
  helperText?: string | undefined;
}

export function ReceiptMoneyInput({
  kopiykas,
  known,
  onCommitKopiykas,
  ariaLabel,
  id,
  disabled,
  size = "sm",
  className,
  error,
  helperText,
}: ReceiptMoneyInputProps) {
  const draft = useDecimalDraft(
    known === false || (kopiykas === 0 && !known) ? null : kopiykas / 100,
    MAX_AMOUNT_HRYVNIA,
    (hryvnia) => {
      onCommitKopiykas(Math.round((hryvnia ?? 0) * 100), hryvnia !== null);
    },
    { group: true },
  );
  return (
    // 16 px на тачі (анти-зум iOS, бета-фідбек 2026-08-18) і 44 px зону
    // дотику дають глобальне правило `base.css` і флор примітива.
    <Input
      id={id}
      size={size}
      type="text"
      inputMode="decimal"
      value={draft.value}
      onChange={(event) => {
        // Хук нормалізує хибне число до 0. Не перетворюємо помилку
        // на безкоштовний товар і не округлюємо третю десяткову цифру.
        const value = normalizeDecimalInput(event.target.value);
        if (value !== "" && !/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value))
          return;
        draft.onChange(event);
      }}
      disabled={disabled}
      aria-label={ariaLabel}
      error={error}
      helperText={helperText}
      placeholder={known === false ? undefined : "0"}
      className={cn("px-2 text-right tabular-nums", className)}
    />
  );
}
