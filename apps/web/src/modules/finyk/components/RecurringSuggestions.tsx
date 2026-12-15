/**
 * Last validated: 2026-05-14
 * Status: Active
 */
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { MorphChevron } from "@shared/components/ui/MorphChevron";
import { useInCardGroup } from "@shared/components/ui/CardGroup";
import { useMemo, useState } from "react";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { cn } from "@shared/lib/ui/cn";
import { Button } from "@shared/components/ui/Button";

import { Money } from "@shared/components/ui/Money";
import { HIDDEN_AMOUNT_MASK, useBalanceHidden } from "../lib/balanceVisibility";
import {
  detectRareRecurring,
  detectRecurring,
} from "@sergeant/finyk-domain/lib/recurringDetect";
import { messages } from "@shared/i18n";
import { finykOpsMessages } from "@shared/i18n/uk.finykOps";
import {
  SUBSCRIPTION_PERIOD_LABEL,
  formatSecondsDate,
} from "../lib/subscriptionDisplay";

const tPlan = messages.finyk.subscriptionPlan;

type Cadence = "weekly" | "biweekly" | "monthly" | "quarterly" | "yearly";
type Confidence = "high" | "medium" | "low";

const CADENCE_LABEL: Record<Cadence, string> = {
  weekly: "щотижня",
  biweekly: "раз на 2 тижні",
  monthly: "щомісяця",
  quarterly: "щокварталу",
  yearly: "щороку",
};

const CONFIDENCE_LABEL: Record<Confidence, string> = {
  high: "висока",
  medium: "середня",
  low: "низька",
};

const CONFIDENCE_DOT: Record<Confidence, string> = {
  high: "bg-success",
  medium: "bg-warning",
  low: "bg-muted",
};

type RecurringCandidate = {
  key: string;
  displayName?: string;
  cadence: Cadence;
  confidence: Confidence;
  avgAmount: number;
  currency?: string;
  occurrences: number;
  billingDay?: number;
  /** Лише для рідких кандидатів (`detectRareRecurring`): квартал чи рік. */
  period?: "quarterly" | "yearly";
  /** Київський місяць (1-12) останнього списання; лише для рідких. */
  billingMonth?: number;
  /** Очікуване наступне списання, unix-секунди. */
  nextExpectedTime?: number;
  /** Лише два списання: показуємо під розкриттям «Ще N можливих». */
  weakEvidence?: boolean;
};

type SubscriptionLite = {
  id: string;
  keyword?: string;
  [extra: string]: unknown;
};

interface RecurringSuggestionsProps {
  transactions?: readonly Transaction[];
  subscriptions?: readonly SubscriptionLite[];
  dismissedRecurring?: readonly string[];
  excludedTxIds?: ReadonlySet<string> | readonly string[];
  onAdd?: (candidate: RecurringCandidate) => void;
  onDismiss?: (key: string) => void;
  /**
   * Розкрити список одразу на монтуванні. Використовує deep-link із
   * хаб-інсайту «Знайшов повторення» (`?section=recurring`): інакше юзер
   * приїжджає на згорнутий акордеон і не бачить, що саме знайдено.
   */
  defaultOpen?: boolean;
}

/**
 * Сума кандидата в підписки. Копійки тут увімкнені: це СЕРЕДНЄ по
 * кількох списаннях, і рівна гривня в ньому — рідкість; округливши,
 * ми показали б точніше число, ніж насправді знаємо.
 */
function AmountValue({
  amount,
  currency,
}: {
  amount: number;
  currency: string | undefined;
}) {
  // Листовий компонент без `showBalance` у пропсах: читає режим сам.
  const hidden = useBalanceHidden();
  if (hidden) return <>{HIDDEN_AMOUNT_MASK}</>;
  return (
    <Money
      amount={Math.round(amount * 100) / 100}
      kopecks
      symbol={currency === "USD" ? "$" : "₴"}
    />
  );
}

/**
 * Блок пропозицій можливих підписок, знайдених у транзакціях.
 * Рендериться лише, якщо detectRecurring повернув ≥1 кандидата.
 */
export function RecurringSuggestions({
  transactions,
  subscriptions,
  dismissedRecurring,
  excludedTxIds,
  onAdd,
  onDismiss,
  defaultOpen = false,
}: RecurringSuggestionsProps) {
  const [open, setOpen] = useState(defaultOpen);
  const inGroup = useInCardGroup();
  const [showWeak, setShowWeak] = useState(false);

  const candidates = useMemo<RecurringCandidate[]>(() => {
    if (!transactions || !transactions.length) return [];
    const excluded: string[] =
      excludedTxIds instanceof Set
        ? Array.from(excludedTxIds)
        : Array.isArray(excludedTxIds)
          ? [...excludedTxIds]
          : [];
    const options = {
      subscriptions: (subscriptions || []) as SubscriptionLite[],
      dismissedKeys: (dismissedRecurring || []) as string[],
      excludedTxIds: excluded,
    };
    // Рідкий прохід сам пропускає мерчантів, яких уже знайшов місячний, тож
    // списки просто склеюються. Обидва проходи важкі: мемо нижче тримає їх
    // на стабільних залежностях, а не на кожному рендері.
    return [
      ...detectRecurring(transactions as Transaction[], options),
      ...detectRareRecurring(transactions as Transaction[], options),
    ] as RecurringCandidate[];
  }, [transactions, subscriptions, dismissedRecurring, excludedTxIds]);

  if (!candidates.length) return null;

  // Кандидати лише з двох списань (`weakEvidence`) ховаємо за розкриттям.
  const strong = candidates.filter((c) => !c.weakEvidence);
  const weak = candidates.filter((c) => c.weakEvidence);

  const renderCandidate = (c: RecurringCandidate) => (
    <li key={c.key} className="px-4 py-3 border-b border-line last:border-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span
              className={cn(
                "inline-block w-2.5 h-2.5 rounded-[3px] shrink-0",
                CONFIDENCE_DOT[c.confidence],
              )}
              title={`Впевненість: ${CONFIDENCE_LABEL[c.confidence]}`}
            />
            <div className="text-style-label text-text truncate">
              {c.displayName}
            </div>
          </div>
          <div className="text-style-caption text-muted mt-1 space-x-2">
            <span>
              ~
              <AmountValue amount={c.avgAmount} currency={c.currency} />
            </span>
            <span>·</span>
            <span>
              {c.period
                ? SUBSCRIPTION_PERIOD_LABEL[c.period]
                : CADENCE_LABEL[c.cadence] || c.cadence}
            </span>
            {c.period && c.nextExpectedTime ? (
              <>
                <span>·</span>
                <span>
                  {tPlan.rareNext.replace(
                    "{date}",
                    formatSecondsDate(c.nextExpectedTime),
                  )}
                </span>
              </>
            ) : null}
            <span>·</span>
            <span>{c.occurrences}×</span>
            {c.cadence === "monthly" && (
              <>
                <span>·</span>
                <span>{c.billingDay} числа</span>
              </>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-1 shrink-0">
          <Button
            size="sm"
            onClick={() => onAdd?.(c)}
            className="whitespace-nowrap"
            tone="ink"
            variant="solid"
          >
            + Підписка
          </Button>
          <button
            onClick={() => onDismiss?.(c.key)}
            className="text-style-caption text-muted hover:text-text transition-colors px-2 py-1"
          >
            Приховати
          </button>
        </div>
      </div>
    </li>
  );

  return (
    <section className={inGroup ? "border-t border-line" : "mb-4"}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        // Картка верхнього рівня «Плану», як «План на місяць» і «Підписки»:
        // панель без рамки й заголовок 20 / 700 (рішення власника 2026-12-14).
        className={cn(
          "w-full flex items-center justify-between gap-3 px-5 py-3 text-left transition-colors hover:bg-panelHi",
          inGroup ? "bg-transparent" : "bg-panel rounded-lg",
        )}
      >
        <div className="flex items-center gap-2 min-w-0">
          <div className="min-w-0">
            <SectionHeading as="span" size="lg" variant="text">
              Можливі підписки
              {strong.length > 0 && (
                <>
                  {" "}
                  <span className="ml-1 text-style-label font-normal text-muted tabular-nums">
                    {strong.length}
                  </span>
                </>
              )}
            </SectionHeading>
            <div className="text-style-caption text-muted mt-0.5">
              Повторювані витрати, можна додати як підписки
            </div>
          </div>
        </div>
        <MorphChevron open={open} className="ml-2 text-subtle" />
      </button>

      {open && (
        <ul className="mt-2 space-y-2">
          {strong.map(renderCandidate)}
          {weak.length > 0 && (
            <li className="px-4 py-2">
              <button
                type="button"
                onClick={() => setShowWeak((v) => !v)}
                aria-expanded={showWeak}
                className="text-style-caption text-muted hover:text-text transition-colors"
              >
                {showWeak
                  ? finykOpsMessages.recurring.weakLess
                  : finykOpsMessages.recurring.weakMore.replace(
                      "{count}",
                      String(weak.length),
                    )}
              </button>
            </li>
          )}
          {showWeak && weak.map(renderCandidate)}
        </ul>
      )}
    </section>
  );
}
