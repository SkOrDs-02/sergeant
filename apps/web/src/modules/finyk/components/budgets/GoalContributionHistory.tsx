/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { formatMoney } from "@sergeant/shared";
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import { Money } from "@shared/components/ui/Money";
import { messages } from "@shared/i18n";
import {
  formatContributionDate,
  isWithdrawal,
} from "../../lib/goalContributions";

const t = messages.finyk.goalPlan;

export interface GoalHistoryEntry {
  id: string;
  amountUah: number;
  date: string;
  note?: string | undefined;
}

interface GoalContributionHistoryProps {
  contributions: readonly GoalHistoryEntry[];
  showBalance: boolean;
  /** `YYYY-MM-DD` сьогодні (Київ): рік у підписі дати лише для інших років. */
  todayIso: string;
  onDelete?: ((id: string) => void) | undefined;
}

/** Історія внесків цілі: поповнення й зняття з різними підписами. */
export function GoalContributionHistory({
  contributions,
  showBalance,
  todayIso,
  onDelete,
}: GoalContributionHistoryProps) {
  return (
    <ul className="mt-2 space-y-1">
      {[...contributions].reverse().map((c) => {
        const withdrawal = isWithdrawal(c);
        const date = formatContributionDate(c.date, todayIso);
        // Суму в доступній назві кнопки озвучує скрінрідер: у режимі
        // приховування її там немає.
        const aria = showBalance
          ? (withdrawal
              ? t.deleteWithdrawalAriaAmount
              : t.deleteDepositAriaAmount
            )
              .replace("{amount}", formatMoney(Math.abs(c.amountUah)))
              .replace("{date}", date)
          : (withdrawal ? t.deleteWithdrawalAria : t.deleteDepositAria).replace(
              "{date}",
              date,
            );
        return (
          <li
            key={c.id}
            className="flex items-center justify-between gap-2 text-style-caption text-subtle"
          >
            <span>
              {date} · {withdrawal ? t.historyWithdrawal : t.historyDeposit}
              {c.note ? ` · ${c.note}` : ""}
            </span>
            <span className="flex items-center gap-1">
              {showBalance ? <Money amount={c.amountUah} /> : "••••"}
              <Button
                type="button"
                variant="ghost"
                size="xs"
                iconOnly
                onClick={() => onDelete?.(c.id)}
                aria-label={aria}
                className="text-subtle hover:text-danger-strong dark:hover:text-danger"
              >
                <Icon name="trash" size="sm" aria-hidden />
              </Button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
