/**
 * Last validated: 2026-12-30
 * Status: Active
 *
 * «Розібрати «Інше»» (спека `docs/work/specs/finyk-smart-categorization.md`,
 * етап 4): вхід над списком «Операцій» і аркуш із продавцями без категорії.
 * Вибір для продавця створює правило мерчанта, тож закриває всі його
 * операції; невпевнена підказка моделі стоїть просто під продавцем.
 *
 * Платіжні шлюзи правилом не розібрати (під однією назвою різні покупки),
 * тому фільтр «лише без категорії» лишається доступним знизу аркуша.
 */
import { useMemo, useRef, useState } from "react";
import { pluralUa } from "@sergeant/shared";
import type {
  Transaction,
  TxSplitsMap,
} from "@sergeant/finyk-domain/domain/types";
import {
  buildOtherQueue,
  type OtherQueueGroup,
} from "@sergeant/finyk-domain/lib/otherQueue";
import type { MerchantRuleIndex } from "@sergeant/finyk-domain/lib/merchantRules";
import { txTimeMs } from "@sergeant/finyk-domain/lib/transactions";
import { Button } from "@shared/components/ui/Button";
import { ContentGroup, ContentRow } from "@shared/components/ui/ContentGroup";
import { MaskedAmount } from "@shared/components/ui/MaskedAmount";
import { Money } from "@shared/components/ui/Money";
import { Sheet } from "@shared/components/ui/Sheet";
import { messages } from "@shared/i18n/uk";
import { formatDateShort, KYIV_TIME_ZONE } from "@shared/lib/time/formatDate";
import { CategoryPickerSheet } from "../../components/CategoryPickerSheet";
import { MerchantModelHint } from "../../components/MerchantModelHint";
import { trackTxCategorized } from "../../components/TxRowCategoryPicker";
import { mergeExpenseCategoryDefinitions } from "../../constants";
import {
  dismissMerchantModelHint,
  useMerchantModelDecisions,
  useMerchantModelVerdict,
} from "../../lib/merchantCategoryDecisions";
import { trackModelCategoryReviewed } from "../../lib/merchantModelAnalytics";
import { fillRuleCopy } from "../../lib/merchantRuleCopy";
import { ReviewToggle } from "./TransactionsHeader";

const OPERATION_FORMS = {
  one: "операція",
  few: "операції",
  many: "операцій",
};

const NO_CATEGORIES: readonly unknown[] = [];

interface OtherQueueProps {
  filters: {
    poolTx: readonly Transaction[];
    reviewCount: number;
    reviewOnly: boolean;
    setReviewOnly: (active: boolean) => void;
  };
  txCategories: Readonly<Record<string, string | undefined>>;
  txSplits: TxSplitsMap;
  excludedTxIds: ReadonlySet<string>;
  merchantRules: MerchantRuleIndex | undefined;
  customCategories: readonly unknown[] | undefined;
  showBalance: boolean;
  /** `false`, якщо правило не створено (ліміт). */
  onCreateRule: (transaction: Transaction, categoryId: string) => boolean;
}

export function OtherQueue({
  filters,
  txCategories,
  txSplits,
  excludedTxIds,
  merchantRules,
  customCategories = NO_CATEGORIES,
  showBalance,
  onCreateRule,
}: OtherQueueProps) {
  const copy = messages.finyk.otherQueue;
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState<OtherQueueGroup | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const modelDecisions = useMerchantModelDecisions();
  const { poolTx } = filters;
  const groups = useMemo(
    () =>
      buildOtherQueue({
        transactions: poolTx,
        txCategories,
        txSplits,
        excludedTxIds,
        merchantRules,
        customCategories,
        modelDecisions,
      }),
    [
      poolTx,
      txCategories,
      txSplits,
      excludedTxIds,
      merchantRules,
      customCategories,
      modelDecisions,
    ],
  );
  const categories = useMemo(
    () => mergeExpenseCategoryDefinitions(customCategories),
    [customCategories],
  );

  const applyCategory = (group: OtherQueueGroup, categoryId: string) => {
    if (!onCreateRule(group.latest, categoryId)) return false;
    trackTxCategorized(categoryId);
    // Рядок із фокусом зникає разом із групою.
    bodyRef.current?.focus();
    return true;
  };

  const showEntry = groups.length > 0 && !filters.reviewOnly;
  return (
    <>
      {showEntry ? (
        <button
          type="button"
          aria-haspopup="dialog"
          className="min-h-11 text-style-caption text-text underline focus-ring"
          onClick={() => setOpen(true)}
        >
          {copy.title} · {groups.length}
        </button>
      ) : (
        <ReviewToggle filters={filters} />
      )}
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={copy.title}
        description={groups.length > 0 ? copy.description : undefined}
        panelClassName="finyk-sheet"
        // Мінімальна висота: заголовок із «Закрити» лишається над тостом
        // скасування, і аркуш не стрибає, коли продавці зникають.
        bodyClassName="px-5 pb-6 min-h-[45dvh]"
      >
        <div ref={bodyRef} tabIndex={-1} className="outline-none">
          {groups.length === 0 ? (
            <p className="py-6 text-center text-style-body text-muted">
              {copy.empty}
            </p>
          ) : (
            <ContentGroup as="ul" aria-label={copy.listAria}>
              {groups.map((group) => (
                <OtherQueueRow
                  key={group.merchantKey}
                  group={group}
                  txCategories={txCategories}
                  merchantRules={merchantRules}
                  customCategories={customCategories}
                  showBalance={showBalance}
                  onPick={() => setPicking(group)}
                  onApply={(categoryId) => applyCategory(group, categoryId)}
                />
              ))}
            </ContentGroup>
          )}
          {filters.reviewCount > 0 && (
            <Button
              variant="text"
              size="md"
              className="mt-3 -ml-2"
              onClick={() => {
                filters.setReviewOnly(true);
                setOpen(false);
              }}
            >
              {copy.showList}
            </Button>
          )}
        </div>
      </Sheet>
      <CategoryPickerSheet
        open={open && picking !== null}
        onClose={() => setPicking(null)}
        categories={categories}
        selectedId=""
        description={
          picking
            ? fillRuleCopy(copy.pickFor, { merchant: picking.label })
            : undefined
        }
        onSelect={(categoryId) => {
          if (picking) applyCategory(picking, categoryId);
        }}
        returnFocusFallback={() => bodyRef.current}
      />
    </>
  );
}

interface OtherQueueRowProps {
  group: OtherQueueGroup;
  txCategories: OtherQueueProps["txCategories"];
  merchantRules: MerchantRuleIndex | undefined;
  customCategories: readonly unknown[];
  showBalance: boolean;
  onPick: () => void;
  onApply: (categoryId: string) => boolean;
}

function OtherQueueRow({
  group,
  txCategories,
  merchantRules,
  customCategories,
  showBalance,
  onPick,
  onApply,
}: OtherQueueRowProps) {
  const { latest } = group;
  const verdict = useMerchantModelVerdict(
    latest,
    txCategories[latest.id],
    merchantRules,
    customCategories,
  );
  const date = formatDateShort(new Date(txTimeMs(latest.time)), {
    timeZone: KYIV_TIME_ZONE,
  });
  return (
    <ContentRow as="li">
      <button
        type="button"
        aria-haspopup="dialog"
        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg text-left focus-ring"
        onClick={onPick}
      >
        <span className="min-w-0">
          <span className="block truncate text-style-body text-text">
            {group.label}
          </span>
          <span className="block text-style-caption text-muted">
            {group.count} {pluralUa(group.count, OPERATION_FORMS)} · {date}
          </span>
        </span>
        {group.totalMinor > 0 && (
          <MaskedAmount
            masked={!showBalance}
            interactive={false}
            className="shrink-0 text-style-label text-text"
          >
            <Money amount={group.totalMinor / 100} tone="inherit" />
          </MaskedAmount>
        )}
      </button>
      {verdict && (
        <MerchantModelHint
          verdict={verdict}
          customCategories={customCategories}
          onAccept={(categoryId) => {
            if (onApply(categoryId))
              trackModelCategoryReviewed(verdict, categoryId, "hint");
          }}
          onDismiss={() => {
            trackModelCategoryReviewed(verdict, null, "dismiss");
            dismissMerchantModelHint(group.merchantKey, Date.now());
          }}
        />
      )}
    </ContentRow>
  );
}
