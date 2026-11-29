/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { Card } from "@shared/components/ui/Card";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { messages } from "@shared/i18n/uk";
import { formatShortDate } from "../../lib/dateFmt";
import {
  formatRecordPace,
  formatRecordValue,
  recordCaption,
} from "../../lib/measureRecordFormat";
import type { MeasureRecordRow } from "../../lib/measureRecordRows";
import { fmtLoose } from "../../lib/numberFmt";
import { recordsCopy } from "../../lib/recordsCopy";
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
    <Card padding="lg">
      <SectionHeading size="xs" variant="fizruk" className="mb-3">
        {recordsCopy.boardHeading} · {rows.length}
      </SectionHeading>
      <div className="space-y-2">
        {rows.map(({ id, name, record }) => (
          <PrRow
            key={id}
            name={name}
            value={formatRecordValue(record)}
            caption={recordCaption(record)}
            onSelect={() => onSelect(id)}
            facts={
              <>
                {record.at && <span>{formatShortDate(record.at)}</span>}
                {record.bestPaceSecPerKm != null && (
                  <span className="tabular-nums">
                    {record.at && <PrDot />}
                    {recordsCopy.paceFact}{" "}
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
      </div>
    </Card>
  );
}
