/** Status: Active */
import { useState, useMemo } from "react";
import { messages } from "@shared/i18n/uk";
import { Button } from "@shared/components/ui/Button";
import { Money } from "@shared/components/ui/Money";
import { formatTimeHm, KYIV_TIME_ZONE } from "@shared/lib/time/formatDate";
import { txTimeMs } from "@sergeant/finyk-domain/lib/transactions";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { accountLabel, transferLegDate } from "./transferSuggestionParts";
import { availablePairs, type TransferDetails } from "./manualTransferPairs";

const copy = messages.finyk.transactionDetails;
export function TransferPartner({
  transaction,
  data,
  hideAmount,
}: {
  transaction: Transaction;
  data: TransferDetails;
  hideAmount: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const pairs = useMemo(
    () => availablePairs(transaction.id, data),
    [transaction.id, data],
  );
  if (!pairs.length) return null;
  const leg = transaction.amount < 0 ? "incoming" : "outgoing";
  const match = pairs.find((pair) => pair[leg].id === selected);
  const peer = match?.[leg];
  const fee = match ? -match.outgoing.amount - match.incoming.amount : 0;
  const label = (tx: Transaction) =>
    [
      accountLabel(tx.accountId ?? tx._accountId, data.accounts),
      transferLegDate(tx),
      formatTimeHm(new Date(txTimeMs(tx.time)), { timeZone: KYIV_TIME_ZONE }),
    ].join(" · ");
  const amount = (minor: number) =>
    hideAmount ? (
      "••••"
    ) : (
      <Money amount={minor / 100} kopecks signed tone="inherit" />
    );
  return (
    <div className="space-y-2">
      <Button
        variant="outline"
        size="sm"
        aria-expanded={open}
        onClick={() => {
          setSelected(null);
          setOpen(!open);
        }}
      >
        {open ? copy.transferClose : copy.transferPick}
      </Button>
      {open &&
        (!match || !peer ? (
          <>
            <p className="text-style-label text-muted">
              {transaction.amount < 0
                ? copy.transferCredit
                : copy.transferDebit}
            </p>
            {pairs.map((pair) => {
              const tx = pair[leg];
              return (
                <button
                  key={tx.id}
                  type="button"
                  className="block w-full min-h-11 rounded-lg border border-line p-3 text-left text-style-label text-text focus-visible:ring-2 focus-visible:ring-text"
                  onClick={() => setSelected(tx.id)}
                >
                  <span className="block break-words">{tx.description}</span>
                  <span className="block text-style-caption text-muted">
                    {label(tx)}
                  </span>
                  {amount(tx.amount)}
                </button>
              );
            })}
          </>
        ) : (
          <div className="space-y-2 text-style-label text-text">
            {[match.outgoing, match.incoming].map((tx) => (
              <div
                className="flex flex-wrap items-baseline justify-between gap-x-2"
                key={tx.id}
              >
                <span className="min-w-0 break-words">{tx.description}</span>
                {amount(tx.amount)}
                <span className="w-full text-style-caption text-muted">
                  {label(tx)}
                </span>
              </div>
            ))}
            {fee > 0 && (
              <p>
                {copy.transferFee} · {amount(-fee)}
              </p>
            )}
            <p>{copy.transferBoth}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setSelected(null)}
              >
                {copy.transferBack}
              </Button>
              <Button
                size="sm"
                variant="solid"
                onClick={() => data.confirm(match)}
              >
                {copy.transferConfirm}
              </Button>
            </div>
          </div>
        ))}
    </div>
  );
}
