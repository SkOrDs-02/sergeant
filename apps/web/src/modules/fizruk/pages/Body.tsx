import { formatShortDayKey } from "../lib/dateFmt";
import { entriesForDay } from "../lib/evidenceDay";
import { JournalEntryCard } from "./Body/JournalEntryCard";
import { useCallback, useMemo, useState } from "react";
import { messages } from "@shared/i18n/uk";
import { InjuryManager } from "../components/InjuryManager";
import {
  buildBodyWeightSeries,
  selectLatestBodyWeight,
} from "@sergeant/fizruk-domain";
import { useDailyLog } from "../hooks/useDailyLog";
import { useMeasurements } from "../hooks/useMeasurements";
import { FirstCloudPullGate } from "@shared/components/ui/EmptyState";
import { DisclosureRow } from "@shared/components/ui/DisclosureRow";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import { fmtLoose } from "../lib/numberFmt";
import { Measure } from "@shared/components/ui/Measure";
import { useGoalWeightKg } from "../../../core/profile/useGoalWeight";
import { MiniLineChart } from "../components/MiniLineChart";
import { useToast } from "@shared/hooks/useToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import { BodyEntryForm, type BodyEntryDraft } from "./Body/BodyEntryForm";
import { JournalSection } from "./Body/JournalSection";
import { RecoveryFocusCard } from "../components/RecoveryFocusCard";
import { safeRemoveLS } from "@shared/lib/storage/storage";
import { JOURNAL_ENTRY_OPEN_PREFIX } from "./Body/storage";
import { chartStatusSeries, chartSeries, chartPalette } from "@shared/charts";
import { formatDateShort } from "@shared/lib/time/formatDate";

// Модуль фізичного щоденника: форма запису + графіки динаміки + журнал.
const t = fizrukPagesMessages.body;

interface BodyProps {
  evidenceDate?: string | undefined;
  /** Navigates the shell to the Atlas silhouette page (passed in by the router to avoid hash coupling). */
  onOpenAtlas?: () => void;
}

// Форма запису живе в `./Body/BodyEntryForm` (Hard Rule #18 — сторінка була
// над лімітом 600 рядків). Re-export лишає стару публічну поверхню модуля.
export { hasAnyBodyEntryValue } from "./Body/BodyEntryForm";

/** Скільки останніх точок показує графік ваги (день = одна точка). */
const WEIGHT_TREND_POINTS = 30;

export function Body({ onOpenAtlas, evidenceDate }: BodyProps) {
  const { entries, addEntry, deleteEntry, restoreEntry, recentWith } =
    useDailyLog();
  // W1-WEIGHT-SOT стадія 1: вага живе у ДВОХ сховищах (`fizruk_daily_log` +
  // `fizruk_measurements`), і екран «Тіло» історично читав лише перше — тому
  // зважування з екрана «Заміри» тут не зʼявлялося. Читаємо union обох через
  // доменний селектор; сторінка нічого не пише інакше.
  const { entries: measurementEntries } = useMeasurements();
  const toast = useToast();
  const [trendsOpen, setTrendsOpen] = useState(false);
  const handleDeleteJournalEntry = useCallback(
    (id: string) => {
      const snapshot = entries.find((e) => e.id === id);
      if (!snapshot) return;
      // Remove the per-entry open-state key so it doesn't accumulate as an orphan after deletion.
      safeRemoveLS(JOURNAL_ENTRY_OPEN_PREFIX + id);
      deleteEntry(id);
      showUndoToast(toast, {
        msg: "Запис журналу видалено",
        onUndo: () => restoreEntry(snapshot),
      });
    },
    [entries, deleteEntry, restoreEntry, toast],
  );

  const handleSubmitEntry = useCallback(
    (draft: BodyEntryDraft) => {
      addEntry({
        weightKg: draft.weightKg,
        sleepHours: draft.sleepHours,
        energyLevel: draft.energyLevel,
        moodScore: draft.moodScore,
        note: draft.note,
      });
    },
    [addEntry],
  );

  const weightData = useMemo(
    () =>
      buildBodyWeightSeries(
        entries,
        measurementEntries,
        WEIGHT_TREND_POINTS,
      ).map((p) => ({ value: p.value, label: p.label })),
    [entries, measurementEntries],
  );

  const sleepData = useMemo(() => {
    const recent = recentWith("sleepHours", 20);
    return recent
      .slice()
      .reverse()
      .map((e) => ({
        value: e.sleepHours,
        label: formatDateShort(new Date(e.at)),
      }));
  }, [recentWith]);

  const energyData = useMemo(() => {
    const recent = recentWith("energyLevel", 20);
    return recent
      .slice()
      .reverse()
      .map((e) => ({
        value: e.energyLevel,
        label: formatDateShort(new Date(e.at)),
      }));
  }, [recentWith]);

  const moodData = useMemo(() => {
    const recent = recentWith("moodScore", 20);
    return recent
      .slice()
      .reverse()
      .map((e) => ({
        value: e.moodScore,
        label: formatDateShort(new Date(e.at)),
      }));
  }, [recentWith]);

  const goalWeightKg = useGoalWeightKg();
  const lastWeight = selectLatestBodyWeight(
    entries,
    measurementEntries,
  )?.weightKg;
  const lastSleep = recentWith("sleepHours", 1)[0]?.sleepHours;
  const trends = [
    {
      title: messages.fizruk.body.weight,
      data: weightData,
      unit: messages.fizruk.body.kgUnit,
      color: chartStatusSeries.success,
      metricLabel: "вагу",
      // Канон Фізрука: цілі по вазі модуль не задає, тож ні зростання, ні
      // зниження не «краще». Цільова вага приходить з «Моєї норми» в Їжі.
      deltaDirection: "neutral" as const,
      goalValue: goalWeightKg,
    },
    {
      title: messages.fizruk.body.sleep,
      data: sleepData,
      unit: messages.fizruk.body.hoursUnit,
      color: chartSeries.fizruk.primary as string,
      metricLabel: "сон",
      deltaDirection: "up-is-good" as const,
    },
    {
      title: t.energy,
      data: energyData,
      unit: "/5",
      color: chartStatusSeries.warning,
      metricLabel: "рівень енергії",
      deltaDirection: "up-is-good" as const,
    },
    {
      title: messages.fizruk.body.mood,
      data: moodData,
      unit: "/5",
      color: chartPalette[8] as string,
      metricLabel: "настрій",
      deltaDirection: "up-is-good" as const,
    },
  ].filter((trend) => trend.data.length >= 2);

  if (evidenceDate) {
    const rows = entriesForDay(entries, evidenceDate, (e) => e.at);
    const weights = entriesForDay(
      measurementEntries,
      evidenceDate,
      (e) => e.at,
    ).filter((e): e is typeof e & { weightKg: number } => e.weightKg != null);
    return (
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-4xl mx-auto p-5 page-tabbar-pad space-y-4">
          <h1 className="text-style-headline">
            {messages.fizruk.historyDay.journal} ·{" "}
            {formatShortDayKey(evidenceDate)}
          </h1>
          {rows.map((entry) => (
            <JournalEntryCard
              key={entry.id}
              entry={entry}
              initialOpen
              onDelete={handleDeleteJournalEntry}
            />
          ))}
          {weights.map((e) => (
            <p key={e.id}>
              {messages.fizruk.historyDay.measurementWeight} ·{" "}
              <Measure
                value={e.weightKg}
                fractionDigits={1}
                unit={messages.fizruk.body.kgUnit}
              />
            </p>
          ))}
          {!rows.length && !weights.length && (
            <FirstCloudPullGate compact>
              <p>{messages.fizruk.historyDay.empty}</p>
            </FirstCloudPullGate>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="max-w-4xl mx-auto px-5 pt-4 page-tabbar-pad space-y-7">
        <h1 className="sr-only">{t.title}</h1>

        <BodyEntryForm
          onSubmitEntry={handleSubmitEntry}
          weightHint={lastWeight == null ? undefined : fmtLoose(lastWeight)}
          sleepHint={lastSleep == null ? undefined : fmtLoose(lastSleep)}
        />

        {onOpenAtlas && <RecoveryFocusCard onOpenAtlas={onOpenAtlas} />}

        <div>
          <InjuryManager />

          {trends.length > 0 && (
            <DisclosureRow
              title={t.trends}
              caption={trends
                .map(({ title }, i) => (i ? title.toLowerCase() : title))
                .join(", ")}
              open={trendsOpen}
              onToggle={() => setTrendsOpen((v) => !v)}
            >
              {trendsOpen &&
                trends.map(({ title, ...chart }) => (
                  <section key={title} aria-label={title}>
                    <h2 className="mb-2 text-style-label font-semibold text-text">
                      {title}
                    </h2>
                    <MiniLineChart {...chart} />
                  </section>
                ))}
            </DisclosureRow>
          )}

          {entries.length > 0 && (
            <JournalSection
              entries={entries}
              onDelete={handleDeleteJournalEntry}
            />
          )}
        </div>
      </div>
    </div>
  );
}
