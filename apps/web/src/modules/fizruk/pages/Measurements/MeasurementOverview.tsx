/**
 * Last validated: 2026-12-22
 * Status: Active
 *
 * «Зараз» і «Історія» сторінки замірів. Історія показує один обхват за раз:
 * людина стежить за талією чи біцепсом, а не за всіма полями запису.
 */
import { useState } from "react";
import { formatNumberUk } from "@sergeant/shared";
import { Button } from "@shared/components/ui/Button";
import { DisclosureRow } from "@shared/components/ui/DisclosureRow";
import { Select } from "@shared/components/ui/Select";
import { messages } from "@shared/i18n/uk";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import { formatDayMonth } from "@shared/lib/time/formatDate";
import {
  MEASURE_FIELDS,
  type MeasurementEntry,
} from "../../hooks/useMeasurements";
import { fmt } from "../../lib/numberFmt";

const t = fizrukPagesMessages.measurements;

type MeasureField = (typeof MEASURE_FIELDS)[number];

const dayMonth = (iso: string) => formatDayMonth(new Date(iso));

const withUnit = (value: unknown, field: MeasureField) =>
  `${formatNumberUk(Number(value))} ${field.unit}`;

/** Останнє значення кожного поля й різниця з попереднім записом. */
export function MeasurementsNow({
  values,
  deltas,
  since,
  weightNote,
}: {
  values: Partial<Record<string, unknown>>;
  deltas: Readonly<Record<string, number>>;
  /** Дата попереднього заміру, від якого рахується різниця обхватів. */
  since?: string | undefined;
  /** Вага буває з «Моє тіло», тоді в неї свої дати. */
  weightNote?: string | undefined;
}) {
  const fields = MEASURE_FIELDS.filter((f) => values[f.id] != null);
  const girthDelta = fields.some((f) => f.id !== "weightKg" && deltas[f.id]);
  return (
    <section aria-label={t.now}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-style-title text-text">{t.now}</h2>
        {since && girthDelta && (
          <span className="text-style-caption text-muted">
            {t.since} {dayMonth(since)}
          </span>
        )}
      </div>
      <dl className="divide-y divide-line">
        {fields.map((f) => {
          const delta = deltas[f.id];
          return (
            <div
              key={f.id}
              className="grid min-h-[48px] grid-cols-[minmax(0,1fr)_auto_3.5rem] items-center gap-2 py-2"
            >
              <dt className="text-style-body text-text">
                {f.label}
                {f.id === "weightKg" && weightNote && (
                  <span className="block text-style-caption text-muted">
                    {weightNote}
                  </span>
                )}
              </dt>
              <dd className="text-right text-style-body font-bold tabular-nums text-text">
                {withUnit(values[f.id], f)}
              </dd>
              <dd className="text-right text-style-label tabular-nums text-muted">
                {delta ? `${delta > 0 ? "+" : ""}${fmt(delta, 1)}` : null}
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

/** Талію міряють найчастіше; без неї перший обхват, що має записи. */
function defaultField(fields: readonly MeasureField[]) {
  return (
    fields.find((f) => f.id === "waistCm") ??
    fields.find((f) => f.id !== "weightKg") ??
    fields[0]
  );
}

export function MeasurementsHistory({
  entries,
  onDelete,
}: {
  entries: readonly MeasurementEntry[];
  onDelete: (id: string) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const fields = MEASURE_FIELDS.filter((f) =>
    entries.some((e) => e[f.id] != null),
  );
  const field = fields.find((f) => f.id === picked) ?? defaultField(fields);
  if (!field) return null;

  return (
    <section aria-label={t.history}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-style-title text-text">{t.history}</h2>
        {fields.length > 1 && (
          <div className="-mr-3">
            <Select
              size="sm"
              variant="ghost"
              value={field.id}
              onChange={(e) => setPicked(e.target.value)}
              aria-label={t.historyField}
              className="min-h-[44px] truncate text-style-label font-semibold"
            >
              {fields.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </Select>
          </div>
        )}
      </div>
      {entries
        .filter((e) => e[field.id] != null)
        .map((e) => (
          <DisclosureRow
            key={e.id}
            title={dayMonth(e.at)}
            value={withUnit(e[field.id], field)}
            open={openId === e.id}
            onToggle={() => setOpenId((id) => (id === e.id ? null : e.id))}
          >
            {openId === e.id && (
              <>
                <p className="text-style-label text-text">
                  {MEASURE_FIELDS.filter((f) => e[f.id] != null)
                    .map((f) => `${f.label}: ${withUnit(e[f.id], f)}`)
                    .join(" · ")}
                </p>
                <Button
                  variant="text"
                  className="-ml-2 text-danger-strong hover:text-danger-strong dark:text-danger dark:hover:text-danger"
                  aria-label={messages.fizruk.measurements.deleteAria}
                  onClick={() => onDelete(e.id)}
                >
                  {messages.actions.delete}
                </Button>
              </>
            )}
          </DisclosureRow>
        ))}
    </section>
  );
}
