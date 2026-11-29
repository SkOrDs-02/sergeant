/**
 * Last validated: 2026-11-19
 * Status: Active
 *
 * Аркуш «Фільтри» в «Операціях» (Ф-2 (б), рішення власника OD-26,
 * 2026-11-18; спека `docs/work/specs/finyk-operations-filters.md`). Вантажиться
 * лінивим чанком лише після тапу «Фільтри» (`TransactionsFiltersControl`).
 *
 * Аркуш редагує чернетку і нічого не застосовує, доки не натиснуто
 * «Показати N»: число рахується з того самого списку, що звужують фільтри,
 * тож людина бачить результат до того, як закрила аркуш. Над полями суми
 * чотири пресети (рішення власника 2026-11-19, `TX_AMOUNT_PRESETS`): тап
 * заповнює «від» і «до», повторний тап по активному знімає їх. Підсвітка
 * не зберігається окремо, а виводиться з полів (`matchTxAmountPreset`),
 * тож ручна правка знімає її сама, а збіг повертає.
 */
import { useId, useMemo, useState } from "react";
import type { TxTagsMap } from "@sergeant/finyk-domain/domain/tags";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { Button } from "@shared/components/ui/Button";
import { ChoiceGroup } from "@shared/components/ui/Choice";
import { Input } from "@shared/components/ui/Input";
import { Sheet } from "@shared/components/ui/Sheet";
import { formatMinorAsInput } from "@shared/lib/format/amount";
import { finykTxFiltersMessages as copy } from "@shared/i18n/uk.finykTxFilters";
import { finykOpsMessages } from "@shared/i18n/uk.finykOps";
import { getKyivDayKey } from "@shared/lib/time/kyivTime";
import { accountLabel, type LabelledAccount } from "../../lib/accountLabel";
import { formatFoundOperations } from "./TransactionsSearchField";
import {
  snapshotHasConditions,
  type SavedTxFilterRange,
  type TxFilterSnapshot,
} from "./savedTxFilters";
import {
  EMPTY_TX_ADVANCED_FILTERS,
  filterTransactionsByAdvanced,
  listAccountKeys,
  listTagOptions,
  TX_AMOUNT_PRESETS,
  formatTxAmountPresetLabel,
  matchTxAmountPreset,
  parseAmountBound,
  type TxAdvancedFilters,
  type TxAmountPresetId,
} from "./transactionAdvancedFilters";

const ALL = "__all";
const rangeCopy = finykOpsMessages.dateRange;
const savedCopy = finykOpsMessages.saved;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const MIN_DAY_KEY = "2000-01-01";

/** Діапазон дат із двох полів: обидва порожні це «без діапазону». */
type RangeDraft =
  | { ok: true; range: SavedTxFilterRange | null }
  | { ok: false; error: "invalid" | "order" | "future" };

function readRangeDraft(from: string, to: string, today: string): RangeDraft {
  if (from === "" && to === "") return { ok: true, range: null };
  if (!DAY_KEY.test(from) || !DAY_KEY.test(to) || from < MIN_DAY_KEY) {
    return { ok: false, error: "invalid" };
  }
  if (from > today || to > today) return { ok: false, error: "future" };
  if (from > to) return { ok: false, error: "order" };
  return { ok: true, range: { fromKey: from, toKey: to } };
}

export interface TransactionsFiltersSheetProps {
  value: TxAdvancedFilters;
  /** Список до фільтрів аркуша (місяць, вкладка, пошук): з нього «Показати N». */
  baseList: Transaction[];
  /** Усі операції місяця: з них варіанти рахунку й тегу. */
  monthTx: readonly Transaction[];
  tags: TxTagsMap | undefined;
  accounts: readonly LabelledAccount[];
  /** Діапазон дат, що діє зараз (`from`/`to` в URL). */
  range?: SavedTxFilterRange | null;
  /** Вкладка-тип чи категорія, що діє зараз: потрапляє у збережений фільтр. */
  tab?: string;
  onApply: (next: TxAdvancedFilters, range: SavedTxFilterRange | null) => void;
  /** Зберегти поточну чернетку під назвою; без колбека блоку збереження немає. */
  onSaveFilter?:
    ((name: string, snapshot: TxFilterSnapshot) => void) | undefined;
  onClose: () => void;
}

export function TransactionsFiltersSheet({
  value,
  baseList,
  monthTx,
  tags,
  accounts,
  range = null,
  tab = "all",
  onApply,
  onSaveFilter,
  onClose,
}: TransactionsFiltersSheetProps) {
  const fromId = useId();
  const toId = useId();
  const accountHeadingId = useId();
  const tagHeadingId = useId();
  const [fromRaw, setFromRaw] = useState(
    value.minKop === null ? "" : formatMinorAsInput(value.minKop),
  );
  const [toRaw, setToRaw] = useState(
    value.maxKop === null ? "" : formatMinorAsInput(value.maxKop),
  );
  const [accountKey, setAccountKey] = useState(value.accountKey);
  const [tagKey, setTagKey] = useState(value.tagKey);
  const todayKey = getKyivDayKey();
  const rangeFromId = useId();
  const rangeToId = useId();
  const saveNameId = useId();
  const [rangeFrom, setRangeFrom] = useState(range?.fromKey ?? "");
  const [rangeTo, setRangeTo] = useState(range?.toKey ?? "");
  const [saveName, setSaveName] = useState("");
  const rangeDraft = readRangeDraft(rangeFrom, rangeTo, todayKey);
  const rangeChanged =
    rangeDraft.ok &&
    (rangeDraft.range?.fromKey !== range?.fromKey ||
      rangeDraft.range?.toKey !== range?.toKey);

  const from = parseAmountBound(fromRaw);
  const to = parseAmountBound(toRaw);
  const orderError =
    from.ok &&
    to.ok &&
    from.minor !== null &&
    to.minor !== null &&
    from.minor > to.minor;
  const valid = from.ok && to.ok && !orderError && rangeDraft.ok;

  const draft: TxAdvancedFilters = {
    minKop: from.ok ? from.minor : null,
    maxKop: to.ok ? to.minor : null,
    accountKey,
    tagKey,
  };
  const snapshot: TxFilterSnapshot = {
    tab,
    advanced: draft,
    range: rangeDraft.ok ? rangeDraft.range : null,
  };
  const previewCount = filterTransactionsByAdvanced(
    baseList,
    draft,
    tags,
  ).length;

  const activePreset =
    from.ok && to.ok ? matchTxAmountPreset(from.minor, to.minor) : null;
  const presetItems = useMemo(
    () =>
      TX_AMOUNT_PRESETS.map((p) => ({
        value: p.id,
        label: formatTxAmountPresetLabel(p),
      })),
    [],
  );
  const applyPreset = (id: TxAmountPresetId) => {
    const p = TX_AMOUNT_PRESETS.find((x) => x.id === id);
    if (!p) return;
    setFromRaw(p.minKop === null ? "" : formatMinorAsInput(p.minKop));
    setToRaw(p.maxKop === null ? "" : formatMinorAsInput(p.maxKop));
  };

  const accountKeys = useMemo(
    () => listAccountKeys(monthTx, value.accountKey),
    [monthTx, value.accountKey],
  );
  const tagOptions = useMemo(
    () =>
      listTagOptions(
        monthTx,
        tags,
        value.tagKey === null
          ? null
          : { key: value.tagKey, label: value.tagKey },
      ),
    [monthTx, tags, value.tagKey],
  );

  return (
    <Sheet
      open
      onClose={onClose}
      title={copy.sheetTitle}
      bodyClassName="space-y-5"
      footer={
        <div className="flex gap-2">
          <Button
            variant="outline"
            className="flex-1"
            onClick={() => {
              setFromRaw("");
              setToRaw("");
              setAccountKey(null);
              setTagKey(null);
              setRangeFrom("");
              setRangeTo("");
            }}
          >
            {copy.reset}
          </Button>
          <Button
            variant="solid"
            className="flex-1"
            disabled={!valid}
            onClick={() =>
              valid && rangeDraft.ok
                ? onApply(draft, rangeDraft.range)
                : onApply(EMPTY_TX_ADVANCED_FILTERS, null)
            }
          >
            {rangeChanged
              ? rangeCopy.applyNoCount
              : copy.apply.replace(
                  "{count}",
                  formatFoundOperations(previewCount),
                )}
          </Button>
        </div>
      }
    >
      <fieldset className="space-y-2">
        <legend className="text-style-label text-text mb-2">
          {copy.amountLegend}
        </legend>
        <ChoiceGroup
          variant="tiles"
          size="sm"
          ariaLabel={copy.presetsAria}
          className="grid grid-cols-2 gap-2"
          items={presetItems}
          value={activePreset}
          onChange={applyPreset}
          onDeselect={() => {
            setFromRaw("");
            setToRaw("");
          }}
        />
        <div className="grid grid-cols-2 gap-2">
          <Input
            id={fromId}
            label={copy.amountFrom}
            inputMode="decimal"
            autoComplete="off"
            value={fromRaw}
            error={!from.ok || orderError}
            onChange={(event) => setFromRaw(event.target.value)}
          />
          <Input
            id={toId}
            label={copy.amountTo}
            inputMode="decimal"
            autoComplete="off"
            value={toRaw}
            error={!to.ok || orderError}
            onChange={(event) => setToRaw(event.target.value)}
          />
        </div>
        {(!from.ok || !to.ok || orderError) && (
          <p
            className="text-style-caption text-danger-strong dark:text-danger"
            role="alert"
          >
            {orderError ? copy.amountOrder : copy.amountInvalid}
          </p>
        )}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-style-label text-text mb-2">
          {rangeCopy.legend}
        </legend>
        <div className="grid grid-cols-2 gap-2">
          <Input
            id={rangeFromId}
            type="date"
            label={rangeCopy.from}
            max={todayKey}
            value={rangeFrom}
            error={!rangeDraft.ok}
            onChange={(event) => setRangeFrom(event.target.value)}
          />
          <Input
            id={rangeToId}
            type="date"
            label={rangeCopy.to}
            max={todayKey}
            value={rangeTo}
            error={!rangeDraft.ok}
            onChange={(event) => setRangeTo(event.target.value)}
          />
        </div>
        {!rangeDraft.ok && (
          <p
            className="text-style-caption text-danger-strong dark:text-danger"
            role="alert"
          >
            {rangeCopy[rangeDraft.error]}
          </p>
        )}
      </fieldset>

      {/* Один рахунок нічого не розрізає: секція мовчить, як «За рахунками»
          в Аналітиці. Обраний рахунок лишається видимим, щоб його зняти. */}
      {accountKeys.length > 1 || value.accountKey !== null ? (
        <section className="space-y-2">
          <h3 id={accountHeadingId} className="text-style-label text-text">
            {copy.accountLegend}
          </h3>
          <ChoiceGroup
            variant="rows"
            ariaLabelledBy={accountHeadingId}
            items={[
              { value: ALL, label: copy.accountAll },
              ...accountKeys.map((key) => ({
                value: key,
                label: accountLabel(key, accounts),
              })),
            ]}
            value={accountKey ?? ALL}
            onChange={(v) => setAccountKey(v === ALL ? null : v)}
          />
        </section>
      ) : null}

      {tagOptions.length > 0 ? (
        <section className="space-y-2">
          <h3 id={tagHeadingId} className="text-style-label text-text">
            {copy.tagLegend}
          </h3>
          <ChoiceGroup
            variant="rows"
            ariaLabelledBy={tagHeadingId}
            items={[
              { value: ALL, label: copy.tagAll },
              ...tagOptions.map((o) => ({ value: o.key, label: o.label })),
            ]}
            value={tagKey ?? ALL}
            onChange={(v) => setTagKey(v === ALL ? null : v)}
          />
        </section>
      ) : null}

      {onSaveFilter ? (
        <section className="space-y-2">
          <Input
            id={saveNameId}
            label={savedCopy.nameLabel}
            maxLength={savedCopy.nameMax}
            autoComplete="off"
            value={saveName}
            onChange={(event) => setSaveName(event.target.value)}
          />
          <Button
            variant="outline"
            disabled={!valid || !snapshotHasConditions(snapshot)}
            onClick={() => {
              if (!valid || !snapshotHasConditions(snapshot)) return;
              onSaveFilter(saveName.trim() || savedCopy.unnamed, snapshot);
              setSaveName("");
            }}
          >
            {savedCopy.save}
          </Button>
        </section>
      ) : null}
    </Sheet>
  );
}
