/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { messages } from "@shared/i18n/uk";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import { formatDayMonth } from "@shared/lib/time/formatDate";
import {
  formatRecordPace,
  formatRecordValue,
  recordCaption,
} from "../../lib/measureRecordFormat";
import type { MeasureRecordRow } from "../../lib/measureRecordRows";
import { fmtLoose } from "../../lib/numberFmt";
import { PrDot, PrRow } from "./PrRow";

interface MeasureRecordsBoardProps {
  rows: readonly MeasureRecordRow[];
  onSelect: (id: string) => void;
}

/**
 * Група «Час і дистанція» PR-борду: рекорди вправ на час, дистанцію й лише
 * повтори. Рядок — той самий `PrRow`, що в силових. Порожню групу не
 * показуємо взагалі: силовий борд не змінюється, а «Рекордів на час поки
 * немає» людині, яка так не тренується, нічого не дає.
 */
export function MeasureRecordsBoard({
  rows,
  onSelect,
}: MeasureRecordsBoardProps) {
  if (rows.length === 0) return null;
  return (
    <section aria-label={fizrukPagesMessages.progress.otherRecords}>
      <h2 className="text-style-title text-text">
        {fizrukPagesMessages.progress.otherRecords}
      </h2>
      <ul className="divide-y divide-line">
        {rows.map(({ id, name, record }) => (
          <PrRow
            key={id}
            name={name}
            value={formatRecordValue(record)}
            onSelect={() => onSelect(id)}
            facts={
              <>
                {recordCaption(record)}
                {record.at && (
                  <span>
                    <PrDot />
                    {formatDayMonth(new Date(record.at))}
                  </span>
                )}
                {record.bestPaceSecPerKm != null && (
                  <span className="tabular-nums">
                    <PrDot />
                    {messages.fizruk.records.paceFact}{" "}
                    {formatRecordPace(record.bestPaceSecPerKm)}
                  </span>
                )}
                {record.weightKg > 0 && (
                  <span className="tabular-nums">
                    <PrDot />
                    {fmtLoose(record.weightKg)} {messages.fizruk.kgUnit}
                  </span>
                )}
              </>
            }
          />
        ))}
      </ul>
    </section>
  );
}
