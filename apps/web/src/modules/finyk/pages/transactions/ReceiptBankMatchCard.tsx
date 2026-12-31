/** @status Active */
import type { ReceiptBankMatch } from "@sergeant/api-client";
import { Button } from "@shared/components/ui/Button";
import { Card } from "@shared/components/ui/Card";
import { Money } from "@shared/components/ui/Money";
import { messages } from "@shared/i18n/uk";
import {
  formatDateShort,
  formatTimeHm,
  KYIV_TIME_ZONE,
} from "@shared/lib/time/formatDate";
import { formatMoneyFromKopecks } from "@sergeant/shared";
import type { useReceiptBankMatches } from "./useReceiptBankMatches";

const copy = messages.finyk.receiptBank;
const zone = { timeZone: KYIV_TIME_ZONE };

function when(iso: string, withTime = true): string {
  const date = new Date(iso);
  const day = formatDateShort(date, zone);
  return withTime ? `${day}, ${formatTimeHm(date, zone)}` : day;
}

interface ReceiptBankMatchCardProps {
  match: ReceiptBankMatch;
  api: ReturnType<typeof useReceiptBankMatches>;
  showBalance: boolean;
}

/** Один кандидат: дві кнопки. Кілька: перелік за часом, вибір у рядку. */
export function ReceiptBankMatchCard({
  match,
  api,
  showBalance,
}: ReceiptBankMatchCardProps) {
  const { candidates, totalKopiykas } = match;
  const only = candidates.length === 1 ? candidates[0] : undefined;
  const amount = showBalance ? (
    <Money amount={totalKopiykas / 100} kopecks={totalKopiykas % 100 !== 0} />
  ) : (
    "••••"
  );
  const operations = candidates
    .map((c) => ({
      key: c.monoTxId,
      time: c.time,
      source: copy.bank,
      name: c.description || copy.bank,
      at: when(c.time),
      monoTxId: c.monoTxId,
    }))
    .sort((a, b) => a.time.localeCompare(b.time));
  // Та сама назва й хвилина: рядки розрізняє лише рахунок.
  const bankRows = operations.map((row) => {
    const twins = operations.filter(
      (o) => o.key !== row.key && o.name === row.name && o.at === row.at,
    );
    const account = twins.length > 0 ? api.accountOf(row.monoTxId) : null;
    // Дві картки з однаковим підписом він не розрізнить.
    const unique = twins.every((o) => api.accountOf(o.monoTxId) !== account);
    return account && unique ? { ...row, at: `${row.at} · ${account}` } : row;
  });
  const rows = [
    {
      key: "receipt",
      source: copy.receipt,
      name: match.store,
      at: when(match.purchasedAt, match.timeKnown),
      monoTxId: null,
    },
    ...bankRows,
  ];

  return (
    <Card tone="finyk" prominence="panel" className="space-y-3">
      <p className="text-style-label text-text">
        {only ? copy.title : copy.titleMany}
      </p>
      <ul className="space-y-2">
        {rows.map((row) => (
          <li
            key={row.key}
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-style-label text-text"
          >
            <div className="min-w-0 flex-1 basis-28 [overflow-wrap:anywhere]">
              <p>{row.name}</p>
              <p className="text-style-caption text-muted">
                {row.source} · {row.at}
              </p>
            </div>
            {row.monoTxId === null && (
              <span className="tabular-nums">{amount}</span>
            )}
            {!only && row.monoTxId !== null && (
              <Button
                size="sm"
                variant="outline"
                disabled={api.busy}
                aria-label={copy.sameThisAria
                  .replace("{name}", row.name)
                  .replace("{when}", row.at)}
                onClick={() => api.same(match, row.monoTxId)}
              >
                {copy.sameThis}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <p className="text-style-caption leading-snug text-muted">
        {showBalance
          ? copy.hint.replace(
              "{amount}",
              formatMoneyFromKopecks(totalKopiykas, {
                minFractionDigits: totalKopiykas % 100 === 0 ? 0 : 2,
              }),
            )
          : copy.hintHidden}
      </p>
      <div className="flex flex-wrap gap-2">
        {only && (
          <Button
            size="sm"
            variant="solid"
            tone="ink"
            disabled={api.busy}
            onClick={() => api.same(match, only.monoTxId)}
          >
            {copy.same}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={api.busy}
          onClick={() => api.different(match)}
        >
          {only ? copy.different : copy.differentMany}
        </Button>
        <Button
          size="sm"
          variant="text"
          disabled={api.busy}
          onClick={() => api.snooze(match)}
        >
          {copy.later}
        </Button>
      </div>
    </Card>
  );
}
