import { formatTimeHm } from "@shared/lib/time/formatDate";
import { txEpochMs } from "../lib/monthWindow";
import { isExpenseDayPlaceholder } from "./manualExpenseForm";
import { memo, useMemo } from "react";
import {
  getExpenseCategoryForTransaction,
  getIncomeCategoryForTransaction,
  getMerchantRuleCategoryId,
} from "../utils";
import type { MerchantRuleIndex } from "@sergeant/finyk-domain/lib/merchantRules";
import { CURRENCY, CURRENCY_SYMBOL } from "../constants";
import type { CustomCategoryInput } from "@sergeant/finyk-domain/constants";
import type { MonoAccount } from "@sergeant/finyk-domain/lib/accounts";
import type { TxSplitsMap } from "@sergeant/finyk-domain/domain/types";
import { foreignAccountCurrencyCode } from "@sergeant/finyk-domain/lib/foreignAccountTx";
import { txSplitsFor } from "@sergeant/finyk-domain/domain/debtLinkKeys";
import { cn } from "@shared/lib/ui/cn";
import {
  fxConversion,
  getAccountShortName,
  type TxRowTx,
} from "./txRowHelpers";
import { TxRowMetaChips } from "./TxRowMetaChips";
import { useMerchantModelVerdict } from "../lib/merchantCategoryDecisions";
import { MaskedAmount } from "@shared/components/ui/MaskedAmount";
import { Money } from "@shared/components/ui/Money";

export type { TxRowTx };

interface TxRowProps {
  tx: TxRowTx;
  onClick?: ((() => void) | null) | undefined;
  highlighted?: boolean | undefined;
  hidden?: boolean | undefined;
  /** «Не враховувати у статистиці» (PR-F4) — рендерить маркер у мета-рядку. */
  isExcludedFromStats?: boolean | undefined;
  /** Нога скасованого платежу — маркер «скасовано» в мета-рядку. */
  isCancelled?: boolean | undefined;
  overrideCatId?: string | null | undefined;
  /**
   * Правила «Завжди так для цього магазину»: категорія банківської операції
   * без явного override-а береться з правила, а рядок несе мітку «за
   * правилом» замість мітки «визначив Сержант».
   */
  merchantRules?: MerchantRuleIndex | undefined;
  /** User's own free-text annotation for this transaction. */
  note?: string | undefined;
  accounts?: readonly MonoAccount[] | undefined;
  hideAmount?: boolean | undefined;
  txSplits?: TxSplitsMap | undefined;
  customCategories?: readonly CustomCategoryInput[] | undefined;
  /** Чи знає цей пристрій про привʼязаний чек — індикатор розгортки
   * (спека § Розгортка, `useFinykReceiptLinks`). */
  hasReceipt?: boolean | undefined;
  maybeDoubled?: boolean | undefined;
  /**
   * Draw the built-in bottom hairline. Defaults to `true` for the Assets
   * pickers that stack rows directly. The transaction list (#13) sets this
   * to `false` and paints its own inset dividers at the group-card level so
   * the last row doesn't collide with the card's rounded bottom edge.
   */
  divider?: boolean | undefined;
}

function TxRowImpl({
  tx,
  onClick,
  highlighted,
  hidden,
  isExcludedFromStats = false,
  isCancelled = false,
  overrideCatId,
  merchantRules,
  note,
  accounts,
  hideAmount = false,
  txSplits,
  customCategories = [],
  hasReceipt = false,
  maybeDoubled = false,
  divider = true,
}: TxRowProps) {
  const isIncome = tx.amount > 0;
  // Картка не в гривні без курсу НБУ: `amount` там у валюті рахунку (центи),
  // тож показуємо його з символом рахунку, а не з ₴, і поза підсумками.
  const foreignCode = foreignAccountCurrencyCode(tx);
  // Картка не в гривні з курсом НБУ: `amount` уже гривневий еквівалент
  // (`normalizeTransaction`), а валютна сума їде підписом (finyk-fx-nbu.md).
  const converted = foreignCode === null ? fxConversion(tx) : null;
  // Крок 5 каскаду: впевнена відповідь моделі ставить категорію сама, і
  // рядок показує її з тією самою позначкою «визначив Сержант», що й MCC.
  const modelVerdict = useMerchantModelVerdict(
    tx,
    overrideCatId,
    merchantRules,
    customCategories as readonly unknown[],
  );
  const modelAutoId = modelVerdict?.auto ? modelVerdict.categoryId : null;
  const cat = isIncome
    ? getIncomeCategoryForTransaction(
        tx,
        overrideCatId ?? modelAutoId,
        customCategories as readonly unknown[],
        merchantRules,
      )
    : getExpenseCategoryForTransaction(
        tx,
        overrideCatId ?? modelAutoId,
        customCategories as readonly unknown[],
        merchantRules,
      );
  // Рядок діє «за правилом», лише коли явного override-а немає: явний вибір
  // сильніший, і тоді мітка лишається «змін.».
  const fromMerchantRule =
    !overrideCatId &&
    getMerchantRuleCategoryId(
      tx,
      merchantRules,
      isIncome ? "income" : "expense",
      customCategories as readonly unknown[],
    ) !== null;
  const catName = cat.label.replace(/^[^\p{L}\p{N}]+/u, "").trim();
  const rawDescription = tx.description?.trim() ?? "";
  // До 2026-08-13 форма підставляла підпис вибраної категорії в порожню
  // необовʼязкову назву. На старих ручних записах не дублюємо цей
  // згенерований текст над таким самим чипом категорії. Власні назви, які
  // відрізняються від підпису категорії, лишаються без змін.
  const hasLegacyGeneratedDescription =
    tx._manual === true &&
    rawDescription.localeCompare(catName, "uk-UA", {
      sensitivity: "accent",
    }) === 0;
  const displayDescription = hasLegacyGeneratedDescription
    ? ""
    : rawDescription;

  const account: MonoAccount | undefined = accounts?.find(
    (a) => a.id === tx._accountId,
  );
  const isCreditCard = (account?.creditLimit ?? 0) > 0;
  const accountName = getAccountShortName(account);

  // useMemo — стабілізуємо масив сплітів, щоб `openSplitEditor` (useCallback
  // нижче) не перестворювався, коли `txSplits` — той самий обʼєкт.
  const existingSplits = useMemo(
    () => txSplitsFor(txSplits, tx.id) ?? [],
    [txSplits, tx.id],
  );
  const mainRowInner = (
    <>
      <div className="min-w-0">
        <div
          className={cn(
            "text-style-body font-semibold text-text truncate",
            hidden && "line-through",
          )}
        >
          {displayDescription ||
            (tx._manual
              ? isIncome
                ? "Ручне надходження"
                : "Ручна витрата"
              : "Операція")}
        </div>
        <TxRowMetaChips
          tx={tx}
          catId={cat.id}
          catName={catName}
          isIncome={isIncome}
          overrideCatId={overrideCatId}
          fromMerchantRule={fromMerchantRule}
          existingSplitsCount={existingSplits.length}
          isCreditCard={isCreditCard}
          account={account}
          accountName={accountName}
          isExcludedFromStats={isExcludedFromStats}
          isCancelled={isCancelled}
          showAccount={(accounts?.length ?? 0) > 1}
          hasReceipt={hasReceipt}
          maybeDoubled={maybeDoubled}
          note={note}
        />
      </div>
    </>
  );

  return (
    <div
      className={cn(
        divider && "border-b border-line last:border-0",
        highlighted && "bg-line/40 rounded-panel border-0 my-0.5",
      )}
    >
      {/* Main row */}
      <div
        className={cn(
          "flex flex-wrap items-center gap-x-2 gap-y-1 py-3",
          highlighted && "px-2",
          hidden && "opacity-35",
        )}
      >
        {onClick ? (
          <button
            type="button"
            onClick={onClick}
            className={cn(
              "flex items-center gap-3 flex-[1_1_7rem] min-w-0 cursor-pointer text-left",
              "border-0 bg-transparent p-0 font-inherit",
            )}
          >
            {mainRowInner}
          </button>
        ) : (
          <div className="flex items-center gap-3 flex-[1_1_7rem] min-w-0">
            {mainRowInner}
          </div>
        )}

        <div className="shrink-0 ml-auto max-w-full text-right [overflow-wrap:break-word]">
          {/* Запис заднім числом несе лише день (штамп 12:00 UTC): вигаданий
              час «14:00» не показуємо. */}
          {tx.time != null &&
            !(
              tx._manual === true && isExpenseDayPlaceholder(txEpochMs(tx) ?? 0)
            ) && (
              <time className="block text-style-caption text-subtle">
                {formatTimeHm(new Date(txEpochMs(tx) ?? 0), {
                  timeZone: "Europe/Kyiv",
                })}
              </time>
            )}
          <div
            className={cn(
              "text-style-body font-medium tabular-nums",
              "text-text",
            )}
          >
            {/* AI-CONTEXT: `fmtAmt` тут замінено на `Money` (анти-слоп П4).
                Значення те саме — обидва ділять копійки на 100 і показують
                дві дробові цифри, — але набір інший: знак, копійки й символ
                стають окремими приглушеними тирами. Заразом зникає давня
                вада `fmtAmt`: він клеїв символ до суми без пробілу
                (`1 234,56₴`), бо шаблон рядка не мав розділювача. `Money`
                ставить вузький нерозривний. `tone="inherit"` — бо колонка
                доходу забарвлена, і тири мають брати її колір, а не сірий. */}
            <MaskedAmount masked={hideAmount}>
              <Money
                className="whitespace-normal"
                amount={tx.amount / 100}
                signed
                // Цілі суми без «,00»; копійки, коли вони є, видно завжди:
                // список звіряють із випискою (канон finyk § 6.1).
                kopecks={tx.amount % 100 !== 0}
                tone={isIncome ? "inherit" : "muted"}
                {...(foreignCode !== null
                  ? { symbol: CURRENCY_SYMBOL[foreignCode] ?? "¤" }
                  : {})}
              />
            </MaskedAmount>
          </div>
          {foreignCode !== null && (
            <div className="text-style-caption text-muted">
              Сума у валюті картки: курс ще завантажується
            </div>
          )}
          {converted !== null && (
            <div
              className="text-style-caption text-muted tabular-nums"
              title={converted.rateNote ?? undefined}
            >
              <MaskedAmount masked={hideAmount}>
                <Money
                  className="whitespace-normal"
                  amount={converted.amount / 100}
                  signed
                  kopecks
                  symbol={converted.symbol}
                />
              </MaskedAmount>
              {converted.rateNote !== null && (
                <span className="sr-only">, {converted.rateNote}</span>
              )}
            </div>
          )}
          {foreignCode === null &&
            converted === null &&
            tx.currencyCode !== CURRENCY.UAH &&
            tx.operationAmount && (
              <div className="text-style-caption text-muted tabular-nums">
                <MaskedAmount masked={hideAmount}>
                  <Money
                    className="whitespace-normal"
                    amount={tx.operationAmount / 100}
                    signed
                    kopecks
                    // `?? CURRENCY.UAH` відтворює дефолт параметра `fmtAmt`,
                    // який тут був: `currencyCode` опційний у `TxRowTx`, і
                    // гілка `!== CURRENCY.UAH` не звужує `undefined`.
                    symbol={
                      CURRENCY_SYMBOL[tx.currencyCode ?? CURRENCY.UAH] ?? "₴"
                    }
                  />
                </MaskedAmount>
              </div>
            )}
        </div>
      </div>
    </div>
  );
}

export const TxRow = memo(TxRowImpl);
