import { memo } from "react";
import { pluralDays } from "@sergeant/shared";
import { cn } from "@shared/lib/ui/cn";
import { Icon } from "@shared/components/ui/Icon";
import { Button } from "@shared/components/ui/Button";
import { FinanceItemHeading } from "./FinanceItemHeading";
import { Money } from "@shared/components/ui/Money";
import { getKyivDateParts } from "@shared/lib/time/kyivTime";
import { formatDateShort } from "@shared/lib/time/formatDate";
import { messages } from "@shared/i18n";

const copy = messages.finyk.debtAssets;

/** Дні до терміну: від'ємне — прострочено. `null`, коли дати немає. */
function daysUntilDue(dueDate: string | null | undefined): number | null {
  if (!dueDate) return null;
  const parts = dueDate.split("-").map(Number);
  const y = parts[0] ?? 0;
  const m = parts[1] ?? 1;
  const d = parts[2] ?? 1;
  const date = new Date(y, m - 1, d);
  if (Number.isNaN(date.getTime())) return null;
  // Compare against Kyiv-local today to respect Europe/Kyiv day boundaries.
  const todayParts = getKyivDateParts();
  const today = new Date(todayParts.year, todayParts.month - 1, todayParts.day);
  return Math.round((date.getTime() - today.getTime()) / 86400000);
}

function formatDueText(days: number): string {
  if (days < 0) {
    return copy.overdue
      .replace("{n}", String(Math.abs(days)))
      .replace("{unit}", pluralDays(Math.abs(days)));
  }
  if (days === 0) return copy.dueToday;
  if (days === 1) return copy.dueTomorrow;
  return copy.dueIn
    .replace("{n}", String(days))
    .replace("{unit}", pluralDays(days));
}

function formatDueDateValue(dueDate: string | null | undefined) {
  if (!dueDate) return "";
  const parts = dueDate.split("-").map(Number);
  const y = parts[0] ?? 0;
  const m = parts[1] ?? 1;
  const d = parts[2] ?? 1;
  return formatDateShort(new Date(y, m - 1, d), { withYear: true });
}

interface DebtCardProps {
  name: string;
  emoji: string;
  remaining: number;
  paid: number;
  total: number;
  onDelete?: (() => void) | undefined;
  onEdit?: (() => void) | undefined;
  onLink?: (() => void) | undefined;
  linkedCount?: number | undefined;
  isReceivable?: boolean | undefined;
  dueDate?: string | null | undefined;
  showBalance?: boolean | undefined;
  /** «Внести платіж» / «Отримав платіж»: відкриває форму платежу. */
  onAddPayment?: (() => void) | undefined;
  /** «Перенести в архів» (лише для погашеного запису). */
  onArchive?: (() => void) | undefined;
  /** «Повернути» з архіву. */
  onRestore?: (() => void) | undefined;
  /** Запис в архіві погашених: без дій платежу й терміну. */
  archived?: boolean | undefined;
}

// Чиста картка боргу / заборгованості — рендер повністю керується пропсами,
// тому memo безпечно зрізає перерендери при оновленнях батька.
function DebtCardComponent({
  name,
  remaining,
  paid,
  total,
  onDelete,
  onEdit,
  onLink,
  linkedCount,
  isReceivable,
  dueDate,
  showBalance = true,
  onAddPayment,
  onArchive,
  onRestore,
  archived = false,
}: DebtCardProps) {
  const pct = total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0;
  const showKopecks = [remaining, paid, total, paid - total].some(
    (amount) => !Number.isInteger(amount),
  );
  const overpaid = Math.max(0, Math.round((paid - total) * 100) / 100);
  const settled = total > 0 && remaining <= 0;
  // Погашеному запису нагадування про термін не потрібне.
  const dueDays = settled ? null : daysUntilDue(dueDate);
  const dueText = dueDays === null ? null : formatDueText(dueDays);
  const isOverdue = dueDays !== null && dueDays < 0;

  return (
    <article
      aria-label={name}
      className="border-t border-line py-4 first:border-t-0 first:pt-0 last:pb-0"
    >
      <FinanceItemHeading
        title={name}
        value={
          showBalance ? (
            <Money
              amount={isReceivable ? remaining : -remaining}
              signed
              kopecks={showKopecks}
              tone="inherit"
            />
          ) : (
            "••••"
          )
        }
        actions={
          <>
            {onEdit && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                iconOnly
                onClick={onEdit}
                aria-label={`Редагувати ${name}`}
              >
                <Icon name="edit" size="md" aria-hidden />
              </Button>
            )}
            {onDelete && (
              <Button
                type="button"
                variant="ghost"
                className="text-subtle hover:text-danger"
                size="sm"
                iconOnly
                onClick={onDelete}
                aria-label={`Видалити ${name}`}
              >
                <Icon name="trash" size="md" aria-hidden />
              </Button>
            )}
          </>
        }
      />
      <div className="h-1.5 bg-line rounded-[3px] overflow-hidden">
        <div
          className={cn(
            "h-full rounded-[3px] transition-[width,background-color] duration-slower",
            isReceivable ? "bg-success" : "bg-chart-finyk",
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="text-style-caption text-subtle mt-2">
        {isReceivable ? copy.receivedLabel : copy.paidLabel}{" "}
        {showBalance ? (
          <>
            <Money amount={paid} symbol="" kopecks={showKopecks} />{" "}
            {copy.ofJoiner} <Money amount={total} kopecks={showKopecks} />
            {overpaid > 0 && (
              <>
                {" · "}
                {copy.overpaid}{" "}
                <Money amount={overpaid} kopecks={showKopecks} />
              </>
            )}
          </>
        ) : (
          "••••"
        )}
        {settled && (
          <span className="ml-2 font-medium text-success-strong dark:text-success">
            {copy.settled}
          </span>
        )}
      </div>
      {dueText && (
        <div
          className={cn(
            "text-style-caption mt-1",
            isOverdue ? "text-danger-strong dark:text-danger" : "text-muted",
          )}
        >
          {formatDueDateValue(dueDate)} · {dueText}
        </div>
      )}
      {onAddPayment && !archived && !settled && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onAddPayment}
          aria-label={(isReceivable
            ? copy.addReceiptAria
            : copy.addPaymentAria
          ).replace("{name}", name)}
          className="mt-3 w-full"
        >
          {isReceivable ? copy.addReceipt : copy.addPayment}
        </Button>
      )}
      {settled && !archived && onArchive && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onArchive}
          aria-label={copy.archiveAria.replace("{name}", name)}
          className="mt-2 w-full"
        >
          {copy.archive}
        </Button>
      )}
      {archived && onRestore && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onRestore}
          aria-label={copy.restoreAria.replace("{name}", name)}
          className="mt-2 w-full"
        >
          {copy.restore}
        </Button>
      )}
      {onLink && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onLink}
          className="mt-3 w-full"
        >
          Привʼязати операції ({linkedCount || 0})
        </Button>
      )}
    </article>
  );
}

export const DebtCard = memo(DebtCardComponent);
