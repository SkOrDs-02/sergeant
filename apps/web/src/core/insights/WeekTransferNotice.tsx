/** Status: Active */
import { Link } from "react-router-dom";
import { maskAmount, useBalanceHidden } from "@finyk/lib/balanceVisibility";
import { formatMoney } from "@sergeant/shared";
import { messages } from "@shared/i18n/uk";
import { shiftDayKey } from "@sergeant/finyk-domain/domain/weekSlices";
import { useWeekTransferHint } from "./weekTransferHint";

const copy = messages.sergeant.weekTransfers;

export function WeekTransferNotice({ weekKey }: { weekKey: string }) {
  const amount = useWeekTransferHint(weekKey);
  const hidden = useBalanceHidden();
  if (amount <= 0) return null;
  return (
    <div className="border-b border-line px-3 pt-2.5 text-style-caption text-muted">
      <p>
        {copy.found}{" "}
        <span className="whitespace-nowrap">
          {maskAmount(formatMoney(amount), hidden)}.
        </span>{" "}
        {copy.counted}
      </p>
      <Link
        className="focus-ring inline-flex min-h-[44px] items-center underline"
        to={`/finyk/transactions?from=${weekKey}&to=${shiftDayKey(weekKey, 6)}`}
      >
        {copy.open}
      </Link>
    </div>
  );
}
