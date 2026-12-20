import { messages } from "@shared/i18n/uk";
/** Status: Active. Звіряємо знімок банку з останніми фінальними операціями. */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { reconcileAccount } from "@sergeant/finyk-domain/domain/balanceReconciliation";
import { monoWebhookApi, type MonoTransactionDto } from "@shared/api";
import { finykKeys } from "@shared/lib/api/queryKeys";
import { KYIV_TIME_ZONE } from "@shared/lib/time/formatDate";
import { Money } from "@shared/components/ui/Money";
import { Button } from "@shared/components/ui/Button";
import { Sheet } from "@shared/components/ui/Sheet";

const copy = messages.finyk.balanceReview;
const stamp = new Intl.DateTimeFormat("uk-UA", {
  timeZone: KYIV_TIME_ZONE,
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
type Entry = Pick<
  MonoTransactionDto,
  | "monoAccountId"
  | "monoTxId"
  | "time"
  | "balance"
  | "currencyCode"
  | "hold"
  | "description"
>;

// API сортує за часом спадно. Не відсікаємо операції з однаковим часом
// на межі сторінки: одна з них може пояснювати баланс (див. pickAnchor).
async function readAnchorRows(
  accountCurrencyCode: number,
  accountId: string,
  signal: AbortSignal,
): Promise<Entry[]> {
  let cursor: string | undefined;
  const rows: Entry[] = [];
  let latest: number | undefined;
  do {
    const page = await monoWebhookApi.transactions(
      { accountId, limit: 20, ...(cursor ? { cursor } : {}) },
      { signal },
    );
    for (const tx of page.data) {
      if (
        tx.monoAccountId !== accountId ||
        tx.currencyCode !== accountCurrencyCode ||
        tx.hold ||
        tx.balance == null
      )
        continue;
      const time = Date.parse(tx.time);
      if (!Number.isFinite(time)) continue;
      if (latest != null && time < latest) return rows;
      latest = time;
      const {
        monoAccountId,
        monoTxId,
        balance,
        currencyCode,
        hold,
        description,
      } = tx;
      rows.push({
        monoAccountId,
        monoTxId,
        time: tx.time,
        balance,
        currencyCode,
        hold,
        description,
      });
    }
    if (page.nextCursor && cursor === page.nextCursor) return [];
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return rows;
}

export function BalanceReview({
  accountId,
  currencyCode,
  symbol,
  balance,
  seen,
  showBalance,
}: {
  accountId: string;
  currencyCode: number;
  symbol: string;
  balance: number;
  seen: string;
  showBalance: boolean;
}) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  const query = useQuery({
    queryKey: finykKeys.monoWebhookTransactions(
      "anchor:" + currencyCode + ":" + accountId,
    ),
    queryFn: ({ signal }) => readAnchorRows(currencyCode, accountId, signal),
    retry: 1,
    staleTime: 0,
    gcTime: 0,
  });
  const rows = query.data ?? [];
  const result = reconcileAccount({
    accountBalance: balance,
    transactions: rows.map((tx) => ({
      id: tx.monoTxId,
      time: tx.time,
      hold: tx.hold,
      balance: tx.balance,
    })),
  });
  const anchor = rows.find((t) => t.monoTxId === result.anchorTxId);
  if (
    !anchor ||
    anchor.balance == null ||
    result.diffMinor == null ||
    (!open && result.status !== "mismatch")
  )
    return null;
  const refresh = async () => {
    setRefreshing(true);
    try {
      await client.invalidateQueries(
        { queryKey: finykKeys.monoWebhookAccounts },
        { throwOnError: true },
      );
      await query.refetch({ throwOnError: true });
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setRefreshing(false);
    }
  };
  return (
    <>
      {result.status === "mismatch" && (
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          {copy.action}
        </Button>
      )}
      <Sheet open={open} title={copy.title} onClose={() => setOpen(false)}>
        <div className="space-y-3 text-style-label text-text">
          <p>{copy.explanation}</p>
          <p>
            {copy.snapshot}{" "}
            {Number.isFinite(Date.parse(seen)) && stamp.format(new Date(seen))}{" "}
            ·{" "}
            {showBalance ? (
              <Money symbol={symbol} amount={balance / 100} kopecks />
            ) : (
              "••••"
            )}
          </p>
          <p>
            {copy.lastTransaction} {stamp.format(new Date(anchor.time))} ·{" "}
            {showBalance ? (
              <Money symbol={symbol} amount={anchor.balance / 100} kopecks />
            ) : (
              "••••"
            )}
          </p>
          {showBalance && anchor.description && (
            <p className="break-words">{anchor.description}</p>
          )}
          <p role="status">
            {refreshing ? (
              copy.refreshing
            ) : failed || query.isError ? (
              copy.error
            ) : result.status === "ok" ? (
              copy.matched
            ) : (
              <>
                {copy.difference} ·{" "}
                {showBalance ? (
                  <Money
                    symbol={symbol}
                    amount={result.diffMinor / 100}
                    signed
                    kopecks
                  />
                ) : (
                  "••••"
                )}
              </>
            )}
          </p>
          <Button onClick={() => void refresh()} disabled={refreshing}>
            {copy.refresh}
          </Button>
        </div>
      </Sheet>
    </>
  );
}
