/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { Select } from "@shared/components/ui/Select";
import { messages } from "@shared/i18n";
import { formatMonthYear } from "@shared/lib/time/formatDate";
import type { SubscriptionPeriod } from "@sergeant/finyk-domain/domain/subscriptionUtils";
import { SUBSCRIPTION_PERIOD_LABEL } from "../lib/subscriptionDisplay";

const t = messages.finyk.subscriptionPlan;

/** Назви місяців у називному відмінку з великої літери (за `Intl`, не з копії). */
const MONTH_NAMES: readonly string[] = Array.from({ length: 12 }, (_, i) => {
  // «березень 2026 р.» → «Березень»: рік відрізаємо, місяць лишається в називному.
  const name = formatMonthYear(new Date(Date.UTC(2026, i, 15)), {
    timeZone: "UTC",
    capitalize: true,
  });
  return name.replace(/\s*\d.*$/, "");
});

const PERIODS: readonly SubscriptionPeriod[] = [
  "monthly",
  "quarterly",
  "yearly",
];

interface SubscriptionPeriodFieldsProps {
  period: SubscriptionPeriod;
  /** 1-12; `undefined` = місяць ще не вибрано. */
  billingMonth: number | undefined;
  onChange: (next: {
    period: SubscriptionPeriod;
    billingMonth: number | undefined;
  }) => void;
}

/**
 * Вибір періодичності підписки. Для кварталу й року додає вибір місяця
 * списання. Спільний для редагування картки й (за потреби) форми створення.
 */
export function SubscriptionPeriodFields({
  period,
  billingMonth,
  onChange,
}: SubscriptionPeriodFieldsProps) {
  const monthLabel =
    period === "quarterly" ? t.monthLabelQuarterly : t.monthLabelYearly;
  return (
    <div className="flex gap-2">
      <div className="flex-1">
        <Select
          aria-label={t.periodLabel}
          value={period}
          onChange={(e) =>
            onChange({
              period: e.target.value as SubscriptionPeriod,
              billingMonth,
            })
          }
        >
          {PERIODS.map((p) => (
            <option key={p} value={p}>
              {SUBSCRIPTION_PERIOD_LABEL[p]}
            </option>
          ))}
        </Select>
      </div>
      {period !== "monthly" && (
        <div className="flex-1">
          <Select
            aria-label={monthLabel}
            value={billingMonth ? String(billingMonth) : ""}
            onChange={(e) =>
              onChange({
                period,
                billingMonth: e.target.value
                  ? Number(e.target.value)
                  : undefined,
              })
            }
          >
            <option value="">{monthLabel}</option>
            {MONTH_NAMES.map((name, i) => (
              <option key={name} value={String(i + 1)}>
                {name}
              </option>
            ))}
          </Select>
        </div>
      )}
    </div>
  );
}
