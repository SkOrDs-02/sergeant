/**
 * Last validated: 2026-07-28
 * Status: Active
 *
 * Canonical editor for imported bank transactions. Bank facts stay read-only;
 * user-owned overlays (category, note, split and visibility flags) are edited
 * in one place instead of being spread across row-level icon actions.
 */
import { useMemo, useState } from "react";
import { TransferPartner } from "../pages/transactions/TransferPartner";
import {
  markedTransfer,
  type TransferDetails,
} from "../pages/transactions/manualTransferPairs";
import { AssetLinkSection } from "./AssetLinkSection";
import type { AssetLinkApi } from "../pages/transactions/useAssetLinks";
import type {
  Transaction,
  TxSplit,
  TxSplitsMap,
} from "@sergeant/finyk-domain/domain/types";
import type { CustomCategoryInput } from "@sergeant/finyk-domain/constants";
import type { FinykTxTagsSlice } from "../hooks/useFinykTxTags";
import type {
  Debt,
  LinkedTxRole,
} from "@sergeant/finyk-domain/domain/debtEngine";
import { Button } from "@shared/components/ui/Button";
import { MaskedAmount } from "@shared/components/ui/MaskedAmount";
import { Money } from "@shared/components/ui/Money";
import { Sheet } from "@shared/components/ui/Sheet";
import { TxTagsField } from "./TxTagsField";
import { Switch } from "@shared/components/ui/Switch";
import { messages } from "@shared/i18n/uk";
import {
  CURRENCY_SYMBOL,
  INTERNAL_TRANSFER_ID,
  MCC_CATEGORIES,
  mergeExpenseCategoryDefinitions,
  mergeIncomeCategoryDefinitions,
} from "../constants";
import {
  getExpenseCategoryForTransaction,
  getIncomeCategoryForTransaction,
} from "../utils";
import { merchantModelKeyOfTransaction } from "@sergeant/finyk-domain/lib/merchantModelCategory";
import {
  findMerchantRule,
  type MerchantRule,
  type MerchantRuleIndex,
} from "@sergeant/finyk-domain/lib/merchantRules";
import { DebtTxLinkSection } from "./DebtTxLinkSection";
import { MerchantRuleOffer } from "./MerchantRuleOffer";
import { SilpoReceiptSection } from "./SilpoReceiptSection";
import { TxRowCategoryPicker } from "./TxRowCategoryPicker";
import { MerchantModelHint } from "./MerchantModelHint";
import {
  dismissMerchantModelHint,
  useMerchantModelVerdict,
} from "../lib/merchantCategoryDecisions";
import { trackModelCategoryReviewed } from "../lib/merchantModelAnalytics";
import { TxRowSplitEditor } from "./TxRowSplitEditor";
import { ReceiptItemsSection } from "./ReceiptItemsSection";
import { fxConversion } from "./txRowHelpers";
import { foreignAccountCurrencyCode } from "@sergeant/finyk-domain/lib/foreignAccountTx";
import {
  KYIV_TIME_ZONE,
  formatDateTimeShort,
} from "@shared/lib/time/formatDate";

interface BankTransactionAccount {
  id?: string | undefined;
  type?: string | undefined;
  _source?: string | undefined;
}

export interface BankTransactionDetailsSheetProps {
  transaction: Transaction;
  accounts?: readonly BankTransactionAccount[] | undefined;
  hidden: boolean;
  excludedFromStats: boolean;
  transferDetails?: TransferDetails | undefined;
  overrideCatId?: string | null | undefined;
  note?: string | undefined;
  txSplits: TxSplitsMap;
  customCategories?: readonly CustomCategoryInput[] | undefined;
  /**
   * Правила «Завжди так для цього магазину»: категорія операції без явного
   * override-а береться з правила, а після зміни категорії нижче зʼявляється
   * пропозиція закріпити її за мерчантом.
   */
  merchantRules?: MerchantRuleIndex | undefined;
  onCreateMerchantRule?:
    ((transaction: Transaction, categoryId: string) => void) | undefined;
  onRemoveMerchantRule?: ((rule: MerchantRule) => void) | undefined;
  /** Device-local чек, привʼязаний до цієї транзакції (спека § Розгортка)
   * — `null` коли цей пристрій про чек не знає (`useFinykReceiptLinks`). */
  receiptId?: number | null | undefined;
  /** Операцію обʼєднано з витратою чека: «Це дві різні покупки». */
  onSplitReceipt?: (() => void) | undefined;
  hideAmount?: boolean | undefined;
  /** Пасиви + мутатори для мостика «Борг → пасив» (спека finyk-observations,
   * PR-3; узагальнено 2026-09-11 на обидва напрямки) — потрібні для
   * надходження з категорією `debt-income` (роль `source`) і для витрати
   * з категорією `debt` (роль `payment`). */
  manualDebts: readonly Debt[];
  setManualDebts: (updater: (debts: Debt[]) => Debt[]) => void;
  setLinkedTxRole: (
    id: string,
    txId: string,
    type: "debt" | "receivable",
    role: LinkedTxRole | null,
    amountUAH?: number,
  ) => void;
  onCategoryChange: (id: string, categoryId: string | null) => void;
  onNoteChange: (id: string, note: string | null) => void;
  /** Теги операції (Р6.2); без `setTxTags` поле не показується. */
  tagsApi?: FinykTxTagsSlice | undefined;
  onSplitChange: (id: string, splits: TxSplit[] | null) => void;
  onToggleHidden: (id: string) => void;
  onToggleExcludedFromStats: (id: string) => void;
  /**
   * Зняття готівки після створення «Готівки на руках» (ADR-0076): видима
   * підказка «переказ на готівку» з перемикачем «Рахувати як витрату».
   */
  cashWithdrawal?:
    { countedAsExpense: boolean; onToggle: () => void } | undefined;
  /** «Відкладення»: привʼязка до рахунку-активу (спека finyk-savings-assets). */
  assetLink?: AssetLinkApi | undefined;
  onClose: () => void;
}

const ACCOUNT_LABELS: Readonly<Record<string, string>> = {
  black: "Чорна картка",
  white: "Біла картка",
  platinum: "Platinum",
  iron: "Iron",
  fop: "ФОП",
  yellow: "Жовта картка",
};

function formatTransactionDate(transaction: Transaction): string {
  const milliseconds = Number(transaction.time) * 1000;
  if (Number.isFinite(milliseconds) && milliseconds > 0) {
    // `withYear` збігається байт-у-байт із `dateStyle:"medium"` +
    // `timeStyle:"short"` — закріплено тестом у `formatDate.test.ts`.
    return formatDateTimeShort(new Date(milliseconds), {
      withYear: true,
      timeZone: KYIV_TIME_ZONE,
    });
  }
  return transaction.date || "Дата не вказана";
}

/**
 * Дата операції в ISO для пікера «Прикріпити чек» — він сортує чеки за
 * близькістю до неї. `time` (epoch-секунди) точніший, `date` — запасний
 * варіант для legacy-блобів, які часу не мають.
 */
function transactionIso(transaction: Transaction): string {
  const milliseconds = Number(transaction.time) * 1000;
  if (Number.isFinite(milliseconds) && milliseconds > 0) {
    return new Date(milliseconds).toISOString();
  }
  return transaction.date || "";
}

function getSourceLabel(source: string | undefined): string {
  if (source === "privatbank") return "ПриватБанк";
  if (source === "mono" || source === "monobank") return "Monobank";
  return "Банківська операція";
}

export function BankTransactionDetailsSheet({
  transaction,
  accounts = [],
  hidden,
  excludedFromStats,
  transferDetails,
  overrideCatId,
  note,
  txSplits,
  customCategories = [],
  merchantRules,
  onCreateMerchantRule,
  onRemoveMerchantRule,
  receiptId = null,
  onSplitReceipt,
  hideAmount = false,
  manualDebts,
  setManualDebts,
  setLinkedTxRole,
  onCategoryChange,
  onNoteChange,
  tagsApi,
  onSplitChange,
  onToggleHidden,
  onToggleExcludedFromStats,
  cashWithdrawal,
  assetLink,
  onClose,
}: BankTransactionDetailsSheetProps) {
  const copy = messages.finyk.transactionDetails;
  const isIncome = transaction.amount > 0;
  const modelVerdict = useMerchantModelVerdict(
    transaction,
    overrideCatId,
    merchantRules,
    customCategories as readonly unknown[],
  );
  const modelAutoId = modelVerdict?.auto ? modelVerdict.categoryId : null;
  const category = isIncome
    ? getIncomeCategoryForTransaction(
        transaction,
        overrideCatId ?? modelAutoId,
        customCategories,
        merchantRules,
      )
    : getExpenseCategoryForTransaction(
        transaction,
        overrideCatId ?? modelAutoId,
        customCategories as readonly unknown[],
        merchantRules,
      );
  const merchantRule = findMerchantRule(
    merchantRules,
    transaction,
    isIncome ? "income" : "expense",
  );
  const categoryOptions = useMemo(() => {
    if (isIncome) return mergeIncomeCategoryDefinitions(customCategories);
    const merged = mergeExpenseCategoryDefinitions(
      customCategories as readonly unknown[],
    );
    const internal = MCC_CATEGORIES.find(
      (item) => item.id === INTERNAL_TRANSFER_ID,
    );
    return internal ? [...merged, internal] : merged;
  }, [customCategories, isIncome]);
  const existingSplits = txSplits[transaction.id] ?? [];
  // `DebtTxLinkSection` бере дату одним рядком — зводимо обидві форми
  // (ISO-поле і unix-секунди) тут, де вони обидві видні.
  const txDateIso =
    transaction.date || new Date(Number(transaction.time) * 1000).toISOString();
  const totalAmount = Math.abs(transaction.amount / 100);
  // CodeRabbit finding #1 (PR #1103): a split transaction can carry only a
  // PART of its total under category `debt` (e.g. 1000 ₴ tx split into
  // 300 ₴ debt + 700 ₴ other). `DebtTxLinkSection` payment link must use
  // that portion, not the full `totalAmount` — else linking overstates the
  // payment and the liability's remaining balance drops too far. `null`
  // (no splits) tells the section to fall back to the full amount.
  // Рівно `0` — окремий випадок, НЕ «взяти повну суму»: транзакція
  // розділена, і людина не віднесла до боргу нічого. Тоді секції
  // привʼязки взагалі немає (гейт нижче) — привʼязка на 0 ₴ була б
  // мовчазним хибним числом, тим самим класом бага, що й завищення.
  const debtPaymentSplitAmountUAH =
    existingSplits.length > 0
      ? existingSplits
          .filter((split) => split.categoryId === "debt")
          .reduce((sum, split) => sum + (Number(split.amount) || 0), 0)
      : null;
  const [showSplitEditor, setShowSplitEditor] = useState(false);
  const [splitCategoryPicker, setSplitCategoryPicker] = useState<number | null>(
    null,
  );
  const [draftSplits, setDraftSplits] = useState<TxSplit[]>([]);
  const splitTotal = draftSplits.reduce(
    (sum, split) => sum + (Number(split.amount) || 0),
    0,
  );
  const remaining = Math.round((totalAmount - splitTotal) * 100) / 100;
  const account = accounts.find((item) => item.id === transaction._accountId);
  // До перерахунку amount у валюті картки. Розподіл, борги й чеки
  // приймають лише копійки, тому чекають на гривневу суму.
  const foreignCode = foreignAccountCurrencyCode(transaction);
  const hasUahAmount = foreignCode === null;
  // Курс НБУ тут видимим текстом: у рядку списку він лише в `title`, а
  // на сенсорному екрані підказки немає.
  const conversion =
    hasUahAmount && !hideAmount
      ? fxConversion({
          accountAmount: transaction["accountAmount"],
          accountCurrencyCode: transaction["accountCurrencyCode"],
          amountUah: transaction["amountUah"],
          fxRate: transaction["fxRate"],
        })
      : null;
  const accountLabel = account?.type
    ? (ACCOUNT_LABELS[account.type] ?? account.type)
    : null;

  const openSplitEditor = () => {
    setDraftSplits(
      existingSplits.length > 0
        ? existingSplits.map((split) => ({ ...split }))
        : [
            { categoryId: category.id, amount: totalAmount },
            { categoryId: INTERNAL_TRANSFER_ID, amount: 0 },
          ],
    );
    setSplitCategoryPicker(null);
    setShowSplitEditor(true);
  };

  const validDraftSplits = draftSplits.filter(
    (split) => split.categoryId && (Number(split.amount) || 0) > 0,
  );

  const saveSplits = () => {
    onSplitChange(
      transaction.id,
      validDraftSplits.length >= 2 ? validDraftSplits : null,
    );
    setShowSplitEditor(false);
  };

  // Категорія й нотатка тут зберігаються одразу, тож «Готово» читається як
  // «зберегти все»: зведений розподіл не має зникати мовчки.
  const handleDone = () => {
    if (
      showSplitEditor &&
      Math.abs(remaining) < 0.01 &&
      validDraftSplits.length >= 2
    ) {
      saveSplits();
    }
    onClose();
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={copy.title}
      description={`${getSourceLabel(transaction._source)} · ${copy.bankFactsReadonly}`}
      panelClassName="finyk-sheet"
      bodyClassName="px-4 pb-6"
      footer={
        <Button
          variant="solid"

          onClick={handleDone}
          className="w-full"
          tone="ink"
        >
          {copy.done}
        </Button>
      }
    >
      <div className="space-y-5">
        <div>
          <section className="rounded-panel bg-panel p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-style-label text-text break-words">
                  {transaction.description || copy.bankTransactionFallback}
                </p>
                <p className="mt-1 text-style-caption text-muted">
                  {formatTransactionDate(transaction)}
                </p>
                {accountLabel && (
                  <p className="mt-1 text-style-caption text-subtle">
                    {accountLabel}
                  </p>
                )}
              </div>
              <p className="shrink-0 text-style-title tabular-nums text-text">
                <MaskedAmount masked={hideAmount}>
                  <Money
                    amount={transaction.amount / 100}
                    signed
                    kopecks
                    {...(foreignCode !== null
                      ? { symbol: CURRENCY_SYMBOL[foreignCode] ?? "¤" }
                      : {})}
                  />
                </MaskedAmount>
              </p>
            </div>
            {conversion && (
              <p
                data-testid="finyk-tx-fx-rate"
                className="mt-2 text-style-caption text-muted tabular-nums"
              >
                <MaskedAmount masked={hideAmount}>
                  <Money
                    amount={conversion.amount / 100}
                    signed
                    kopecks
                    symbol={conversion.symbol}
                  />
                </MaskedAmount>
                {conversion.rateNote && <>, {conversion.rateNote}</>}
              </p>
            )}
          </section>
        </div>

        {receiptId != null && <ReceiptItemsSection receiptId={receiptId} />}
        {onSplitReceipt && (
          <Button
            variant="outline"
            onClick={() => {
              onSplitReceipt();
              onClose();
            }}
          >
            {messages.finyk.receiptBank.split}
          </Button>
        )}

        <section aria-labelledby="bank-transaction-category-title">
          <h3
            id="bank-transaction-category-title"
            className="mb-2 px-2 text-style-label text-text"
          >
            {copy.categoryAndNote}
          </h3>
          <TxRowCategoryPicker
            categories={categoryOptions}
            currentCatId={category.id}
            overrideCatId={overrideCatId}
            txId={transaction.id}
            onCatChange={(id, catId) => {
              trackModelCategoryReviewed(modelVerdict, catId, "picker");
              onCategoryChange(id, catId);
            }}
            note={note}
            onNoteChange={onNoteChange}
            onClose={() => undefined}
          />
          {modelVerdict && (
            <MerchantModelHint
              verdict={modelVerdict}
              customCategories={customCategories as readonly unknown[]}
              onAccept={(id) => {
                trackModelCategoryReviewed(modelVerdict, id, "hint");
                onCategoryChange(transaction.id, id);
              }}
              onDismiss={() => {
                trackModelCategoryReviewed(modelVerdict, null, "dismiss");
                dismissMerchantModelHint(
                  merchantModelKeyOfTransaction(transaction),
                  Date.now(),
                );
              }}
            />
          )}
        </section>

        {tagsApi?.setTxTags && (
          <TxTagsField
            tags={tagsApi.txTags?.[transaction.id] ?? []}
            known={tagsApi.tagList ?? []}
            onChange={(next) => tagsApi.setTxTags?.(transaction.id, next)}
          />
        )}

        {(onCreateMerchantRule || onRemoveMerchantRule) && (
          <MerchantRuleOffer
            transaction={transaction}
            isIncome={isIncome}
            overrideCatId={overrideCatId}
            rule={merchantRule}
            customCategories={customCategories}
            onCreate={
              onCreateMerchantRule
                ? (categoryId) => onCreateMerchantRule(transaction, categoryId)
                : undefined
            }
            onRemove={onRemoveMerchantRule}
          />
        )}

        {hasUahAmount && isIncome && category.id === "debt-income" && (
          <DebtTxLinkSection
            txId={transaction.id}
            txAmountKop={transaction.amount}
            txDateIso={txDateIso}
            manualDebts={manualDebts}
            setManualDebts={setManualDebts}
            setLinkedTxRole={setLinkedTxRole}
            txRole="source"
          />
        )}

        {hasUahAmount &&
          !isIncome &&
          category.id === "debt" &&
          debtPaymentSplitAmountUAH !== 0 && (
            <DebtTxLinkSection
              txId={transaction.id}
              txAmountKop={transaction.amount}
              txDateIso={txDateIso}
              manualDebts={manualDebts}
              setManualDebts={setManualDebts}
              setLinkedTxRole={setLinkedTxRole}
              txRole="payment"
              splitAmountUAH={debtPaymentSplitAmountUAH}
            />
          )}

        {hasUahAmount && !isIncome && (
          <section className="rounded-panel border border-line bg-panel p-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-style-label text-text">
                  {copy.splitTitle}
                </h3>
                <p className="mt-0.5 text-style-caption text-muted">
                  {existingSplits.length > 0
                    ? `${existingSplits.length} ${copy.splitPartsSuffix}`
                    : copy.splitHint}
                </p>
              </div>
              <Button
                variant="outline"

                size="xs"
                onClick={openSplitEditor}
              >
                {existingSplits.length > 0
                  ? copy.changeSplit
                  : copy.createSplit}
              </Button>
            </div>
            {showSplitEditor && (
              <div className="mt-3 border-t border-line pt-3">
                <TxRowSplitEditor
                  totalAmt={totalAmount}
                  draftSplits={draftSplits}
                  setDraftSplits={setDraftSplits}
                  splitCategoryPicker={splitCategoryPicker}
                  setSplitCategoryPicker={setSplitCategoryPicker}
                  splitCategoryOptions={categoryOptions}
                  remaining={remaining}
                  existingSplitsCount={existingSplits.length}
                  onSave={saveSplits}
                  onDelete={() => {
                    onSplitChange(transaction.id, null);
                    setShowSplitEditor(false);
                  }}
                  onClose={() => setShowSplitEditor(false)}
                />
              </div>
            )}
          </section>
        )}

        {hasUahAmount && !isIncome && (
          <SilpoReceiptSection
            transactionId={transaction.id}
            transactionDescription={transaction.description}
            // `Transaction.amount` — signed копійки (ціле); сплітам потрібен
            // додатний total у копійках. `Math.round` — лише страховка від
            // не-цілого значення з legacy-блобів.
            transactionAmountKop={Math.round(Math.abs(transaction.amount))}
            transactionDateIso={transactionIso(transaction)}
            onSplitChange={onSplitChange}
            customCategories={customCategories}
            existingSplitsCount={existingSplits.length}
          />
        )}

        {cashWithdrawal && (
          <section
            data-testid="finyk-cash-withdrawal"
            className="rounded-panel border border-line bg-panel p-3"
          >
            <Switch
              checked={cashWithdrawal.countedAsExpense}
              onChange={(next) => {
                if (next !== cashWithdrawal.countedAsExpense) {
                  cashWithdrawal.onToggle();
                }
              }}
              label={messages.finyk.cashOnHand.countAsExpense}
              description={messages.finyk.cashOnHand.countAsExpenseHint}
              className="w-full"
            />
          </section>
        )}

        {assetLink && (
          <AssetLinkSection transaction={transaction} api={assetLink} />
        )}

        <section className="space-y-2 rounded-panel border border-line bg-panel p-3">
          {markedTransfer(transaction, overrideCatId) ? (
            <div className="space-y-1 text-style-label">
              <p>{copy.transferAuto}</p>
              <p className="text-muted">
                {copy.transferBalance}
                {excludedFromStats && " " + copy.transferManual}
              </p>
            </div>
          ) : (
            <>
              {transferDetails &&
                !hidden &&
                !excludedFromStats &&
                !overrideCatId &&
                !existingSplits.length && (
                  <TransferPartner
                    key={transaction.id}
                    transaction={transaction}
                    data={transferDetails}
                    hideAmount={!!hideAmount}
                  />
                )}
              <Switch
                checked={excludedFromStats}
                onChange={(next) => {
                  if (next !== excludedFromStats) {
                    onToggleExcludedFromStats(transaction.id);
                  }
                }}
                label={copy.excludeLabel}
                description={copy.excludeDescription}
                className="w-full"
              />
            </>
          )}
          <Switch
            checked={hidden}
            onChange={(next) => {
              if (next !== hidden) onToggleHidden(transaction.id);
            }}
            label={copy.hideLabel}
            description={copy.hideDescription}
            className="w-full"
          />
        </section>
      </div>
    </Sheet>
  );
}
