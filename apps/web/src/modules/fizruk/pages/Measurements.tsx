import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { messages } from "@shared/i18n/uk";
import { measurementGuideRows } from "@shared/i18n/uk.fizrukMeasurementGuide";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import {
  EmptyState,
  FirstCloudPullGate,
} from "@shared/components/ui/EmptyState";
import { DataTable } from "@shared/components/ui/DataTable";
import {
  MEASURE_FIELDS,
  useMeasurements,
  type MeasurementEntry,
} from "../hooks/useMeasurements";
import { Card } from "@shared/components/ui/Card";
import { Button } from "@shared/components/ui/Button";
import { Icon } from "@shared/components/ui/Icon";
import { NavRow } from "@shared/components/ui/NavRow";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import { Sheet } from "@shared/components/ui/Sheet";
import { useToast } from "@shared/hooks/useToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import {
  AddMeasurementForm,
  type PreviousMeasurements,
} from "./Measurements/AddMeasurementForm";
import { selectBodyWeightSamples } from "@sergeant/fizruk-domain";
import { useDailyLog } from "../hooks/useDailyLog";
import {
  MeasurementsHistory,
  MeasurementsNow,
} from "./Measurements/MeasurementOverview";
import { formatDayMonth } from "@shared/lib/time/formatDate";

const t = fizrukPagesMessages.measurements;

// Programmatic-focus target for the guide view's `<h2>` — see the
// scroll/focus-management effect below.
const GUIDE_HEADING_ID = "measurements-guide-heading";

export function Measurements() {
  const [guideOpen, setGuideOpen] = useState(false);
  // Історія може надійти з SQLite, коли перший замір уже вводять.
  const [inlineDraft, setInlineDraft] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const { entries, addEntry, deleteEntry, restoreEntry } = useMeasurements();
  const { entries: dailyLogEntries } = useDailyLog();
  const toast = useToast();
  const handleDelete = useCallback(
    (id: string) => {
      const snapshot = entries.find((e: MeasurementEntry) => e.id === id);
      if (!snapshot) return;
      deleteEntry(id);
      showUndoToast(toast, {
        msg: "Замір видалено",
        onUndo: () => restoreEntry(snapshot),
      });
    },
    [entries, deleteEntry, restoreEntry, toast],
  );

  // Спільний контейнер зберігає прокрутку. При зміні режиму повертаємо
  // її на початок і переносимо фокус на заголовок або кнопку інструкції.
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const guideTriggerRef = useRef<HTMLDivElement>(null);
  const isInitialGuideRender = useRef(true);
  useEffect(() => {
    // Plain `scrollTop` assignment, not `scrollTo({ top: 0 })`: jsdom only
    // stubs `window.scrollTo`, not the `Element.prototype` method, so the
    // richer API throws under Vitest/RTL. A snap-to-top on a view swap
    // doesn't need smooth-scroll anyway.
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
    if (isInitialGuideRender.current) {
      isInitialGuideRender.current = false;
      return;
    }
    if (guideOpen) {
      document.getElementById(GUIDE_HEADING_ID)?.focus();
    } else {
      guideTriggerRef.current?.querySelector("button")?.focus();
    }
  }, [guideOpen]);

  // W1-WEIGHT-SOT: вага живе у двох сховищах (заміри і денний журнал «Тіла»).
  // «Прогрес» і «Тіло» читають обидва, а тут вага бралась лише з останнього
  // заміру, тож після зважування в «Тілі» екрани показували різні числа
  // (81,6 проти 81,5, аудит 2026-12-14). Рядок «Вага» бере те саме зведення.
  const weightSamples = useMemo(
    () => selectBodyWeightSamples(dailyLogEntries, entries),
    [dailyLogEntries, entries],
  );
  const latestWeight = weightSamples[0] ?? null;
  const record = entries[0] || null;
  const latest = useMemo(
    () =>
      record && latestWeight
        ? { ...record, weightKg: latestWeight.weightKg }
        : record,
    [record, latestWeight],
  );
  // Без жодного заміру, але з вагою з «Тіла» картка зведення все одно
  // показує вагу; форма першого заміру при цьому лишається.
  const summary = useMemo(
    () =>
      latest ??
      (latestWeight
        ? ({ at: latestWeight.at, weightKg: latestWeight.weightKg } as const)
        : null),
    [latest, latestWeight],
  );
  // Сірим у формі: останнє значення кожного поля, навіть якщо в останньому
  // записі його не міряли. Вага з того самого зведення, що й «Зараз».
  const previous = useMemo(() => {
    const out: PreviousMeasurements = {};
    for (const f of MEASURE_FIELDS) {
      const entry = entries.find((e) => e[f.id] != null);
      const value = Number(entry?.[f.id]);
      if (entry && Number.isFinite(value)) out[f.id] = { value, at: entry.at };
    }
    if (latestWeight)
      out.weightKg = { value: latestWeight.weightKg, at: latestWeight.at };
    return out;
  }, [entries, latestWeight]);
  const deltas = useMemo<Record<string, number>>(() => {
    const prev = entries[1] || null;
    const out: Record<string, number> = {};
    if (latest && prev) {
      for (const f of MEASURE_FIELDS) {
        if (f.id === "weightKg") continue;
        const a = Number(latest[f.id]);
        const b = Number(prev[f.id]);
        if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
        const d = a - b;
        if (d === 0) continue;
        out[f.id] = d;
      }
    }
    const prevWeight = weightSamples[1];
    if (latestWeight && prevWeight) {
      const d = latestWeight.weightKg - prevWeight.weightKg;
      if (d !== 0) out["weightKg"] = d;
    }
    return out;
  }, [entries, latest, latestWeight, weightSamples]);

  // Вага має свої дати, коли зважування новіше за останній замір або різниця
  // рахується не від дати, яку вже показує заголовок «Зараз».
  const girthSince =
    entries[1] && Object.keys(deltas).some((id) => id !== "weightKg")
      ? entries[1].at
      : undefined;
  const prevWeightAt = deltas["weightKg"] ? weightSamples[1]?.at : undefined;
  const weightNote =
    [
      latestWeight &&
        latestWeight.at !== record?.at &&
        formatDayMonth(new Date(latestWeight.at)),
      prevWeightAt &&
        prevWeightAt !== girthSince &&
        `${t.since} ${formatDayMonth(new Date(prevWeightAt))}`,
    ]
      .filter(Boolean)
      .join(", ") || undefined;

  const guideButton = (
    <div ref={guideTriggerRef} className="border-y border-line">
      <NavRow
        title={messages.fizruk.measurements.manualLink}
        onClick={() => setGuideOpen(true)}
      />
    </div>
  );

  return (
    <div ref={scrollContainerRef} className="flex-1 overflow-y-auto">
      {guideOpen && (
        <article className="max-w-2xl mx-auto px-5 pt-4 page-tabbar-pad space-y-7">
          <button
            type="button"
            onClick={() => setGuideOpen(false)}
            className="focus-ring rounded-lg inline-flex items-center gap-1 min-h-11 text-style-label text-text hover:underline"
          >
            {messages.fizruk.measurements.guideBack}
          </button>
          <Card className="space-y-4">
            <div>
              {/* `id` + `tabIndex={-1}` — programmatic focus target for the
                  scroll/focus-management effect above (not part of tab
                  order; SectionHeading isn't a forwardRef component, so a
                  DOM ref isn't available here — id + getElementById is the
                  pragmatic substitute).

                  `as="h1"`, не `h2`: гайд — це повноекранне під-в'ю з
                  власним раннім `return`, тож на екрані він єдиний і свого
                  `<h1>` не мав узагалі (сторінковий заголовок «Заміри
                  тіла» рендериться в ІНШІЙ гілці й сюди не потрапляє).
                  Свіп цього не бачив і побачити не міг: гайд — стан
                  `guideOpen`, а не адреса, тож жоден маршрутний лейн у
                  нього не заходить. Візуально нічого не змінюється —
                  `size="lg"` лишається, міняється лише тег. */}
              <SectionHeading
                as="h1"
                size="lg"
                id={GUIDE_HEADING_ID}
                tabIndex={-1}
              >
                {messages.fizruk.measurements.guideTitle}
              </SectionHeading>
              <p className="mt-2 text-style-body text-muted leading-relaxed">
                {messages.fizruk.measurements.guideIntro}
              </p>
            </div>
            <ol className="list-decimal pl-5 space-y-3 text-style-body text-text leading-relaxed">
              <li>{messages.fizruk.measurements.guideStep1}</li>
              <li>{messages.fizruk.measurements.guideStep2}</li>
              <li>{messages.fizruk.measurements.guideStep3}</li>
              <li>{messages.fizruk.measurements.guideStep4}</li>
            </ol>
            <div
              data-testid="measurement-guide-table-scroll"
              className="w-full max-w-full min-w-0 overflow-x-auto overscroll-x-contain rounded-panel border border-line"
            >
              <DataTable
                module="fizruk"
                className="min-w-[560px]"
                caption={messages.fizruk.measurements.guideTitle}
                getRowKey={(row) => row.metric}
                columns={[
                  {
                    id: "metric",
                    header: messages.fizruk.measurements.guideMetricHeader,
                    rowHeader: true,
                    cell: (row) => row.metric,
                  },
                  {
                    id: "place",
                    header: messages.fizruk.measurements.guidePlaceHeader,
                    cell: (row) => row.place,
                  },
                  {
                    id: "technique",
                    header: messages.fizruk.measurements.guideTechniqueHeader,
                    cell: (row) => row.technique,
                  },
                ]}
                rows={measurementGuideRows}
              />
            </div>
            <p className="text-style-caption text-muted leading-relaxed">
              {messages.fizruk.measurements.guideDisclaimer}
            </p>
            <div className="flex flex-wrap gap-3 text-style-caption">
              <a
                href="https://www.cdc.gov/diabetes/living-with/healthy-weight.html"
                target="_blank"
                rel="noreferrer"
                className="focus-ring rounded-lg min-h-11 inline-flex items-center text-text hover:underline"
              >
                {messages.fizruk.measurements.guideWhoLink}
                <span className="sr-only">
                  {" "}
                  {messages.fizruk.measurements.manualLinkNewTab}
                </span>
              </a>
              <a
                href="https://www.nhs.uk/health-assessment-tools/calculate-your-waist-to-height-ratio"
                target="_blank"
                rel="noreferrer"
                className="focus-ring rounded-lg min-h-11 inline-flex items-center text-text hover:underline"
              >
                {messages.fizruk.measurements.guideCdcLink}
                <span className="sr-only">
                  {" "}
                  {messages.fizruk.measurements.manualLinkNewTab}
                </span>
              </a>
            </div>
          </Card>
        </article>
      )}
      {/* Приховуємо форму без демонтажу, щоб інструкція не стирала чернетку. */}
      <div
        hidden={guideOpen}
        className="max-w-4xl mx-auto px-5 pt-4 page-tabbar-pad space-y-7"
      >
        <h1 className="sr-only">
          {messages.fizruk.progress.measurementsTitle}
        </h1>
        {latest && !inlineDraft && (
          <Button
            variant="solid"
            tone="neutral"
            className="h-12 w-full gap-2 text-base"
            onClick={() => setAddOpen(true)}
          >
            <Icon name="plus" size="sm" aria-hidden />
            {t.add}
          </Button>
        )}
        {/* Коли записів немає, форма і є головний зміст екрана, тож гайд
            стоїть над нею; з історією він з'їжджає під неї. */}
        {!latest && guideButton}

        {(!latest || inlineDraft) && (
          <AddMeasurementForm
            addEntry={addEntry}
            previous={previous}
            onDraftChange={setInlineDraft}
            onSaved={() => setInlineDraft(false)}
          />
        )}

        {summary && (
          <MeasurementsNow
            values={summary}
            deltas={deltas}
            since={girthSince}
            weightNote={weightNote}
          />
        )}

        {entries.length > 0 ? (
          <MeasurementsHistory entries={entries} onDelete={handleDelete} />
        ) : (
          <FirstCloudPullGate compact>
            <EmptyState
              compact
              title={messages.fizruk.measurements.emptyTitle}
              description={messages.fizruk.measurements.emptyDescription}
            />
          </FirstCloudPullGate>
        )}

        {latest && guideButton}
      </div>

      <Sheet
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title={messages.fizruk.measurements.addHeading}
        closeLabel={messages.actions.close}
      >
        <AddMeasurementForm
          addEntry={addEntry}
          previous={previous}
          inSheet
          onSaved={() => setAddOpen(false)}
        />
      </Sheet>
    </div>
  );
}
