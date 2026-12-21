import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@shared/lib/ui/cn";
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
import { MorphChevron } from "@shared/components/ui/MorphChevron";
import { Sheet } from "@shared/components/ui/Sheet";
import { useToast } from "@shared/hooks/useToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { AddMeasurementForm } from "./Measurements/AddMeasurementForm";
import { formatNumberUk } from "@sergeant/shared";
import { selectBodyWeightSamples } from "@sergeant/fizruk-domain";
import { useDailyLog } from "../hooks/useDailyLog";
import { fmt } from "../lib/numberFmt";
import { formatDateShort } from "@shared/lib/time/formatDate";

// Programmatic-focus target for the guide view's `<h2>` — see the
// scroll/focus-management effect below.
const GUIDE_HEADING_ID = "measurements-guide-heading";

// History row shows at most this many filled fields before collapsing the
// rest behind a "+N ще" toggle (defect #7 — a record can carry up to 14
// fields, and slicing to 4 used to drop the rest with no indicator).
const HISTORY_ROW_FIELD_LIMIT = 4;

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

  // Guide-view scroll/focus management (defect #9). Both the guide branch
  // and the main branch render the same top-level `.flex-1.overflow-y-auto`
  // element in the same position, so React reconciles them onto ONE DOM
  // node across the `guideOpen` toggle and its `scrollTop` survives the
  // swap — reset it explicitly on every toggle. Move focus to the new
  // view's entry point too, otherwise a keyboard/SR user is left pointing
  // at a node that just left the DOM (WCAG 2.4.3 focus order): the guide's
  // own `<h2>` when opening, the trigger button when closing (return focus
  // to the invoker — the main view has no page-level heading to target).
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const guideTriggerRef = useRef<HTMLButtonElement>(null);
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
      guideTriggerRef.current?.focus();
    }
  }, [guideOpen]);

  // History-row disclosure (defect #7) — a record can carry up to 14
  // fields; rows over `HISTORY_ROW_FIELD_LIMIT` collapse behind "+N ще".
  const [expandedHistoryIds, setExpandedHistoryIds] = useState<Set<string>>(
    () => new Set(),
  );
  const toggleHistoryRow = useCallback((id: string) => {
    setExpandedHistoryIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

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

  const stats = useMemo(() => {
    const total = entries?.length || 0;
    const latestAt = latest?.at ? formatDateShort(new Date(latest.at)) : "—";
    return { total, latestAt };
  }, [entries, latest]);

  const guideButton = (
    <button
      ref={guideTriggerRef}
      type="button"
      onClick={() => setGuideOpen(true)}
      className="focus-ring flex items-center gap-3 bg-panel border border-line rounded-lg p-4 text-left"
    >
      {/* Обидва рядки блочні: як `inline-flex` вони ставали в один рядок
          без пробілу («МануалЯк правильно…», скрин 390 px 2026-11-17). */}
      <div className="min-w-0">
        <SectionHeading
          as="div"
          size="xs"
          variant="text"
          className="flex items-center gap-1.5"
        >
          {messages.fizruk.measurements.manual}
        </SectionHeading>
        <div className="text-style-label text-text mt-0.5 flex items-center gap-0.5">
          {messages.fizruk.measurements.manualLink}
        </div>
      </div>
    </button>
  );

  if (guideOpen) {
    return (
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto">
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
      </div>
    );
  }

  return (
    <div ref={scrollContainerRef} className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-5 pt-4 page-tabbar-pad space-y-7">
        {/* Сторінка не мала ЖОДНОГО `<h1>` — лише `SectionHeading as="div"`
            по картках (axe `page-has-heading-one`, замір свіпу 2026-09-16).
            Видимий заголовок за зразком сусідніх сторінок модуля
            (`Programs.tsx`, `components/workouts/WorkoutsHeader.tsx`) —
            той самий `text-style-title text-text` плюс підпис-caption. */}
        <div className="flex items-center gap-3">
          <div className="flex-1">
            <h1 className="text-style-headline text-text">
              {messages.fizruk.progress.measurementsTitle}
            </h1>
            <p className="text-style-caption text-muted mt-0.5">
              {messages.fizruk.progress.measurementsSubtitle}
            </p>
          </div>
          {latest && !inlineDraft && (
            <Button
              variant="solid"
              tone="neutral"
              size="sm"
              className="h-9 px-4"
              onClick={() => setAddOpen(true)}
              aria-label={messages.fizruk.measurements.addHeading}
            >
              {messages.fizruk.measurements.addButton}
            </Button>
          )}
        </div>
        {/* Коли записів немає, форма і є головний зміст екрана, тож гайд
            стоїть над нею; з історією він з'їжджає під неї. */}
        {!latest && guideButton}

        {/* До першого запису плиткам нема що казати: «0 / – / 0» подає
            порожній стан як результат. */}
        {latest && (
          <p className="text-style-body text-muted">
            {messages.fizruk.measurements.records}: {stats.total} ·{" "}
            {messages.fizruk.measurements.last}: {stats.latestAt}
          </p>
        )}

        {(!latest || inlineDraft) && (
          <AddMeasurementForm
            addEntry={addEntry}
            onDraftChange={setInlineDraft}
            onSaved={() => setInlineDraft(false)}
          />
        )}

        {summary && (
          <Card prominence="hero" tone="fizruk" padding="none">
            <div className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <SectionHeading as="div" size="xs" variant="text">
                    {record && latestWeight && latestWeight.at !== record.at
                      ? "Обхвати"
                      : messages.fizruk.measurements.lastEntry}{" "}
                    <span className="ml-1 normal-case tracking-normal font-medium text-muted">
                      ·{" "}
                      {latest
                        ? stats.latestAt
                        : formatDateShort(new Date(summary.at))}
                    </span>
                  </SectionHeading>
                </div>
                <div className="text-style-caption text-muted">
                  {Object.keys(deltas).length ? "Δ від попереднього" : ""}
                </div>
              </div>
              <div className="mt-3 divide-y divide-line">
                {MEASURE_FIELDS.filter(
                  (f) => (summary as Record<string, unknown>)[f.id] != null,
                ).map((f) => {
                  const value = (summary as Record<string, unknown>)[f.id];
                  return (
                    <div
                      key={f.id}
                      className="flex min-h-[56px] flex-wrap items-center justify-between gap-2 py-2"
                    >
                      <SectionHeading as="div" size="xs" variant="text">
                        {f.label}
                      </SectionHeading>
                      {}
                      <div className="text-lg font-extrabold tabular-nums text-text mt-1">
                        {Number.isFinite(Number(value))
                          ? formatNumberUk(Number(value))
                          : "—"}{" "}
                        {f.unit}
                      </div>
                      {(() => {
                        const delta = deltas[f.id];
                        const baseAt =
                          f.id === "weightKg"
                            ? weightSamples[1]?.at
                            : entries[1]?.at;
                        return delta != null ? (
                          <div
                            className={cn(
                              "text-style-caption mt-1",
                              delta > 0 ? "text-text" : "text-text",
                            )}
                          >
                            {delta > 0 ? "+" : ""}
                            {fmt(delta, 1)} {f.unit}{" "}
                            {baseAt && (
                              <span className="block text-muted">
                                {messages.fizruk.historyDay.since}{" "}
                                {formatDateShort(new Date(baseAt))}
                              </span>
                            )}
                          </div>
                        ) : null;
                      })()}
                      {f.id === "weightKg" &&
                        latestWeight &&
                        record &&
                        latestWeight.at !== record.at && (
                          <div className="w-full text-style-caption text-muted">
                            {messages.fizruk.measurements.weighedOn}{" "}
                            {formatDateShort(new Date(latestWeight.at))}
                          </div>
                        )}
                    </div>
                  );
                })}
              </div>
            </div>
          </Card>
        )}

        {/*
          Журнал записів за датами — теж окремий аркуш, а не «низ» стосу
          (та сама причина вище). `overflow-hidden` знято: він жив тут лише
          заради скруглення рядків під `rounded-panel`, а край скасовує
          скруглення взагалі — та сама правка, що в `WeeklyDigestCard`.
        */}
        <Card padding="none">
          <div className="px-4 py-3 bg-panelHi border-b border-line">
            <SectionHeading as="div" size="xs" variant="text">
              {messages.fizruk.measurements.history}
            </SectionHeading>
          </div>
          {(entries || []).map((e) => {
            const dateLabel = formatDateShort(new Date(e.at), {
              withYear: true,
            });
            const filledFields = MEASURE_FIELDS.filter((f) => e[f.id] != null);
            // Defect #7: a record can carry up to 14 fields — silently
            // slicing to 4 dropped the rest with no indicator. Collapse
            // behind an explicit "+N ще" toggle instead so nothing is lost
            // without a trace.
            const hasOverflow = filledFields.length > HISTORY_ROW_FIELD_LIMIT;
            const isRowExpanded = expandedHistoryIds.has(e.id);
            const visibleFields = isRowExpanded
              ? filledFields
              : filledFields.slice(0, HISTORY_ROW_FIELD_LIMIT);
            const hiddenCount = filledFields.length - visibleFields.length;
            return (
              <div
                key={e.id}
                className="px-4 py-3 border-b border-line last:border-0"
              >
                <div className="flex items-center justify-between">
                  <div className="text-style-label text-text">{dateLabel}</div>
                  <button
                    type="button"
                    aria-label={messages.fizruk.measurements.deleteAria}
                    className="focus-ring touch-target -mr-2 px-2 inline-flex items-center justify-center rounded-lg text-style-caption text-danger-strong hover:text-danger transition-colors"
                    onClick={() => handleDelete(e.id)}
                  >
                    {messages.actions.delete}
                  </button>
                </div>
                <div className="text-style-caption text-muted mt-1">
                  {visibleFields
                    .map(
                      (f) =>
                        `${f.label}: ${formatNumberUk(Number(e[f.id]))} ${f.unit}`,
                    )
                    .join(" · ") || "—"}
                  {hasOverflow && (
                    <button
                      type="button"
                      className="focus-ring touch-target ml-1 -my-2 px-1 rounded-lg inline-flex items-center gap-1 text-text font-semibold hover:underline"
                      aria-expanded={isRowExpanded}
                      aria-label={
                        isRowExpanded
                          ? `${messages.fizruk.measurements.showAllFieldsAriaSuffix} ${dateLabel}`
                          : `+${hiddenCount} ${messages.fizruk.measurements.moreFieldsSuffix}: ${messages.fizruk.measurements.showAllFieldsAriaSuffix} ${dateLabel}`
                      }
                      onClick={() => toggleHistoryRow(e.id)}
                    >
                      {isRowExpanded
                        ? null
                        : `+${hiddenCount} ${messages.fizruk.measurements.moreFieldsSuffix}`}
                      <MorphChevron
                        open={isRowExpanded}
                        className="text-muted"
                      />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {(entries || []).length === 0 && (
            <FirstCloudPullGate compact>
              <EmptyState
                compact
                title={messages.fizruk.measurements.emptyTitle}
                description={messages.fizruk.measurements.emptyDescription}
              />
            </FirstCloudPullGate>
          )}
        </Card>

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
          inSheet
          onSaved={() => setAddOpen(false)}
        />
      </Sheet>
    </div>
  );
}
