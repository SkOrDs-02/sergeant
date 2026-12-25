/**
 * Status: Active
 *
 * Аркуші «Що буде в архіві» і «Зберегти частину» розділу «Дані та
 * приватність» (макет погоджено власником 2026-12-25).
 */
import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@shared/components/ui/Button";
import { Label } from "@shared/components/ui/FormField";
import { Select } from "@shared/components/ui/Select";
import { Sheet } from "@shared/components/ui/Sheet";
import { dataArchiveMessages as t } from "@shared/i18n/uk.dataArchive";
import { formatMonthYear } from "@shared/lib/time/formatDate";
import { dayKeyFromTx } from "@finyk/pages/transactions/transactionsLib";
import { countFinykSections } from "../hub/dataArchive";
import { buildHubBackupPayload } from "../hub/hubBackup";
import type { DataArchive } from "./useDataArchive";

function Line({
  title,
  hint,
  value,
}: {
  title: string;
  hint?: string;
  value: ReactNode;
}) {
  return (
    <li className="flex min-h-[52px] items-center gap-3 border-b border-line py-2">
      <span className="min-w-0 flex-1">
        <span className="block text-style-body font-semibold text-text">
          {title}
        </span>
        {hint && (
          <span className="block text-style-caption text-muted">{hint}</span>
        )}
      </span>
      <span className="shrink-0 text-style-label tabular-nums text-muted">
        {value}
      </span>
    </li>
  );
}

interface SheetProps {
  open: boolean;
  onClose: () => void;
  archive: DataArchive;
}

export function ArchiveContentsSheet({
  signedOut,
  ...props
}: SheetProps & { signedOut: boolean }) {
  const { open, onClose, archive } = props;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t.contentsTitle}
      footer={
        <Button
          type="button"
          variant="solid"
          className="w-full"
          disabled={archive.busy}
          onClick={() => {
            onClose();
            void archive.saveArchive("all");
          }}
        >
          {t.saveAll}
        </Button>
      }
    >
      {open && <Contents archive={archive} signedOut={signedOut} />}
    </Sheet>
  );
}

function Contents({
  archive,
  signedOut,
}: {
  archive: DataArchive;
  signedOut: boolean;
}) {
  const counts = useMemo(
    () =>
      countFinykSections(buildHubBackupPayload({ includeChat: false }).finyk),
    [],
  );
  return (
    <>
      <ul>
        <Line
          title={t.operations}
          hint={t.operationsHint}
          value={archive.transactions.length.toLocaleString("uk-UA")}
        />
        <Line title={t.plans} value={counts.plans} />
        <Line title={t.assets} value={counts.assets} />
        <Line title={t.own} value={counts.own} />
        <Line title={t.modules} value={t.allRecords} />
      </ul>
      <h3 className="pb-1 pt-6 text-style-label-lg font-semibold text-text">
        {t.excludedTitle}
      </h3>
      <p className="text-style-body text-muted">{t.excluded}</p>
      {signedOut && (
        <p className="mt-3 text-style-body text-muted">{t.localOnly}</p>
      )}
    </>
  );
}

export function ArchivePartSheet({
  open,
  onClose,
  archive,
  children,
}: SheetProps & { children: ReactNode }) {
  const byMonth = useMemo(() => {
    const out = new Map<string, DataArchive["transactions"]>();
    if (!open) return out;
    for (const tx of archive.transactions) {
      const month = dayKeyFromTx(tx.time).slice(0, 7);
      const bucket = out.get(month);
      if (bucket) bucket.push(tx);
      else out.set(month, [tx]);
    }
    return out;
  }, [open, archive.transactions]);
  const months = [...byMonth.keys()].sort().reverse();
  const [picked, setPicked] = useState("");
  const month = byMonth.has(picked) ? picked : (months[0] ?? "");

  return (
    <Sheet open={open} onClose={onClose} title={t.partTitle}>
      <section className="flex items-center gap-3 border-b border-line pb-4">
        <div className="min-w-0 flex-1">
          <h3 className="text-style-body font-semibold text-text">
            {t.onlyFinyk}
          </h3>
          <p className="text-style-caption text-muted">{t.onlyFinykHint}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={archive.busy}
          aria-label={`${t.save}: ${t.onlyFinyk}`}
          onClick={() => void archive.saveArchive("finyk")}
        >
          {t.save}
        </Button>
      </section>
      <section className="border-b border-line py-4">
        <h3 className="text-style-body font-semibold text-text">{t.month}</h3>
        <p className="text-style-caption text-muted">
          {month ? t.monthHint : t.monthEmpty}
        </p>
        {month && (
          <div className="mt-3 flex items-end gap-3">
            <div className="min-w-0 flex-1">
              <Label htmlFor="archive-month">{t.monthLabel}</Label>
              <Select
                id="archive-month"
                value={month}
                onChange={(e) => setPicked(e.target.value)}
              >
                {months.map((m) => (
                  <option key={m} value={m}>
                    {formatMonthYear(new Date(`${m}-15T12:00:00`), {
                      capitalize: true,
                    })}
                  </option>
                ))}
              </Select>
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={archive.busy}
              aria-label={`${t.save}: ${t.month}`}
              onClick={() =>
                void archive.saveOperations(byMonth.get(month) ?? [], month)
              }
            >
              {t.save}
            </Button>
          </div>
        )}
      </section>
      <div className="py-4">{children}</div>
    </Sheet>
  );
}
