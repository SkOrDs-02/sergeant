import { getExpenseCategoryForTransaction } from "@sergeant/finyk-domain/lib/categories";
import type { MerchantRuleIndex } from "@sergeant/finyk-domain/lib/merchantRules";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { Button } from "@shared/components/ui/Button";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { Icon } from "@shared/components/ui/Icon";
import { Money } from "@shared/components/ui/Money";
import { messages } from "@shared/i18n";
import { formatTimeHm } from "@shared/lib/time/formatDate";
import { isExpenseDayPlaceholder } from "../../components/manualExpenseForm";
import { txEpochMs } from "../../lib/monthWindow";

const VISIBLE = 3;

interface TodayOperationsProps {
  transactions: Transaction[];
  txCategories: Record<string, string | undefined>;
  customCategories: readonly unknown[];
  merchantRules?: MerchantRuleIndex | undefined;
  showBalance: boolean;
  /** Тап по операції: список операцій цього дня. */
  onOpenToday: () => void;
  onOpenAll: () => void;
}

function nameOf(tx: Transaction): string {
  const copy = messages.finykRedesign;
  if (!tx._manual) return copy.operation;
  return tx.amount > 0 ? copy.manualIncome : copy.manualExpense;
}

/**
 * Останні операції дня відразу під hero (рішення власника 2026-12-22).
 * Суму витрат за день каже hero, тож тут її не повторюємо.
 */
export function TodayOperations({
  transactions,
  txCategories,
  customCategories,
  merchantRules,
  showBalance,
  onOpenToday,
  onOpenAll,
}: TodayOperationsProps) {
  const copy = messages.finykRedesign;
  const detailOf = (tx: Transaction): string => {
    const ms = txEpochMs(tx) ?? 0;
    // Запис, що несе лише день, години не має: вигадану не показуємо.
    const time =
      tx._manual && isExpenseDayPlaceholder(ms)
        ? ""
        : formatTimeHm(new Date(ms), { timeZone: "Europe/Kyiv" });
    if (tx.amount >= 0) return time;
    const { label } = getExpenseCategoryForTransaction(
      tx,
      txCategories[tx.id] ?? null,
      customCategories,
      merchantRules,
    );
    return [label.replace(/^[^\p{L}\p{N}]+/u, "").trim(), time]
      .filter(Boolean)
      .join(" · ");
  };
  return (
    <section aria-labelledby="finyk-today-heading">
      {/* `h2`, не дефолтний `h3`: на Огляді над секцією стоїть лише `h1`
          сторінки, і стрибок h1 → h3 axe рахує `heading-order`
          (світ `finyk-month`, прогін `full-2026-11-19`). */}
      <SectionHeading as="h2" size="lg" id="finyk-today-heading">
        {copy.today}
      </SectionHeading>
      {transactions.length === 0 ? (
        <p className="mt-2 text-style-label text-muted">
          {copy.noTodayOperations}
        </p>
      ) : (
        <ul className="mt-1 divide-y divide-line">
          {[...transactions]
            .sort((a, b) => (txEpochMs(b) ?? 0) - (txEpochMs(a) ?? 0))
            .slice(0, VISIBLE)
            .map((tx) => (
              <li key={tx.id}>
                <button
                  type="button"
                  onClick={onOpenToday}
                  className="flex min-h-14 w-full items-center gap-3 rounded-lg py-2 text-left text-text focus-ring"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-style-body font-semibold">
                      {tx.description.trim() || nameOf(tx)}
                    </span>
                    <span className="block text-style-label text-muted">
                      {detailOf(tx)}
                    </span>
                  </span>
                  <span className="shrink-0 text-style-body font-semibold">
                    {showBalance ? (
                      <Money
                        amount={tx.amount / 100}
                        signed
                        kopecks={tx.amount % 100 !== 0}
                        tone="inherit"
                      />
                    ) : (
                      "••••"
                    )}
                  </span>
                  <Icon
                    name="chevron-right"
                    size="sm"
                    className="text-muted"
                    aria-hidden
                  />
                </button>
              </li>
            ))}
        </ul>
      )}
      <Button variant="text" size="sm" className="-ml-2" onClick={onOpenAll}>
        {copy.allOperations}
        <Icon name="chevron-right" size="sm" aria-hidden />
      </Button>
    </section>
  );
}
