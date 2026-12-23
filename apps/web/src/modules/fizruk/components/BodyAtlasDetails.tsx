/** Status: Active */
import { useState, type CSSProperties } from "react";
import {
  BODY_ATLAS_GEOMETRY,
  BODY_ATLAS_MUSCLE_LABELS_UK,
  type BodyAtlasMuscleId,
} from "@sergeant/fizruk-domain/data";
import type { RecoveryStatus } from "@sergeant/fizruk-domain";
import { formatNumberUk } from "@sergeant/shared";
import { DisclosureRow } from "@shared/components/ui/DisclosureRow";
import { NavRow } from "@shared/components/ui/NavRow";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import { cn } from "@shared/lib/ui/cn";
import type { AtlasData, AtlasMuscleDatum } from "../lib/atlasData";
import { fatiguePercent } from "../lib/atlasHeat";

const copy = fizrukPagesMessages.references;
const TIRED_ROWS = 3;

/** Усі групи, які малює атлас, з обох боків без повторів. */
const ALL_MUSCLES: readonly BodyAtlasMuscleId[] = [
  ...new Set(
    [
      ...BODY_ATLAS_GEOMETRY.front.muscles,
      ...BODY_ATLAS_GEOMETRY.back.muscles,
    ].map((m) => m.id),
  ),
];

export function statusPill(datum: AtlasMuscleDatum) {
  if (datum.daysSince == null && !datum.fatigue && !datum.load7d)
    return { label: "Немає записів", dot: "bg-line" };
  return STATUS_PILL[datum.status];
}
const STATUS_PILL: Record<RecoveryStatus, { label: string; dot: string }> = {
  green: { label: "готовий до роботи", dot: "bg-success" },
  yellow: { label: "відновлюється", dot: "bg-warning" },
  red: { label: "потребує відпочинку", dot: "bg-danger" },
};

/**
 * Під фігурою: до трьох найбільш втомлених рядками, повний список за тапом.
 * Дублює тап по мʼязу для тих, кому силует дрібний.
 */
export function MuscleList({
  data,
  colorOf,
  selected,
  onSelect,
}: {
  data: AtlasData;
  colorOf: (id: BodyAtlasMuscleId) => string;
  selected: BodyAtlasMuscleId | null;
  onSelect: (id: BodyAtlasMuscleId) => void;
}) {
  const [open, setOpen] = useState(false);
  const tired = ALL_MUSCLES.filter((id) => {
    const status = data[id]?.status;
    return status === "red" || status === "yellow";
  })
    .sort((a, b) => (data[b]?.fatigue ?? 0) - (data[a]?.fatigue ?? 0))
    .slice(0, TIRED_ROWS);
  const hasRecords = ALL_MUSCLES.some((id) => data[id]?.daysSince != null);
  return (
    <section aria-labelledby="atlas-tired">
      <h2 id="atlas-tired" className="text-style-label text-muted">
        {tired.length > 0
          ? copy.mostTired
          : hasRecords
            ? copy.noTired
            : copy.noData}
      </h2>
      <div className="mt-2 divide-y divide-line border-b border-line">
        {tired.map((id) => {
          const d = data[id];
          return (
            <NavRow
              key={id}
              title={BODY_ATLAS_MUSCLE_LABELS_UK[id]}
              caption={d ? capitalize(statusPill(d).label) : undefined}
              onClick={() => onSelect(id)}
            />
          );
        })}
      </div>
      <DisclosureRow
        title={copy.allMuscles}
        value={ALL_MUSCLES.length}
        open={open}
        onToggle={() => setOpen((v) => !v)}
      >
        <div className="flex flex-wrap gap-1.5">
          {ALL_MUSCLES.map((id) => {
            const label = BODY_ATLAS_MUSCLE_LABELS_UK[id];
            const isSel = selected === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={isSel}
                aria-label={`${label}, показати деталі`}
                onClick={() => onSelect(id)}
                className={cn(
                  "focus-ring inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border px-2 py-1 text-style-caption pointer-coarse:min-h-[44px]",
                  isSel
                    ? "border-text bg-surface font-medium text-text"
                    : "border-line text-muted",
                )}
              >
                <span
                  aria-hidden="true"
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-lg border border-line"
                  style={{ background: colorOf(id) } as CSSProperties}
                />
                {label}
              </button>
            );
          })}
        </div>
      </DisclosureRow>
    </section>
  );
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function SelectedMuscle({
  label,
  datum,
  onAskCoach,
}: {
  label: string;
  datum: AtlasMuscleDatum | undefined;
  onAskCoach?: ((muscleLabel: string) => void) | undefined;
}) {
  if (!datum) {
    return (
      <p className="text-style-label text-muted">
        {label} · {copy.muscle.noRecords}
      </p>
    );
  }
  const pill = statusPill(datum);
  return (
    <section aria-label={label} className="border-y border-line py-4">
      <div className="mb-1 flex items-center gap-2.5">
        <p className="text-style-title font-semibold text-text">{label}</p>
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1 text-style-caption text-text">
          <span className={cn("inline-block h-2 w-2 rounded-lg", pill.dot)} />
          {pill.label}
        </span>
      </div>

      <div className="mb-3 mt-2 grid grid-cols-3 gap-2.5">
        <Stat
          label={copy.muscle.last}
          value={
            datum.daysSince == null
              ? copy.muscle.noLast
              : datum.daysSince === 0
                ? copy.muscle.today
                : `${datum.daysSince} ${copy.muscle.days}`
          }
        />
        <Stat label={copy.muscle.volume} value={formatNumberUk(datum.load7d)} />
        {/* Втома — накопичувальний бал, не частка: без насичення картка
            показувала «Втома 160%» (QA 2026-08-23). Стеля шкали одна і та
            сама для числа й для кольору — `fatiguePercent`/`heatColor`. */}
        <Stat
          label={copy.muscle.fatigue}
          value={`${fatiguePercent(datum.fatigue)}%`}
        />
      </div>

      {datum.exercises.length > 0 && (
        <>
          <p className="mb-1.5 text-style-caption text-muted">
            {copy.muscle.exercises}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {datum.exercises.map((ex) => (
              <span
                key={ex}
                className="rounded-lg bg-surface px-2.5 py-1 text-style-caption text-text"
              >
                {ex}
              </span>
            ))}
          </div>
        </>
      )}

      {onAskCoach && (
        <button
          type="button"
          onClick={() => onAskCoach(label)}
          className="mt-3 min-h-[44px] rounded-lg border border-line px-3 text-style-caption text-text transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fizruk/50"
        >
          {copy.muscle.askCoach}
        </button>
      )}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-panel bg-surface p-2.5">
      <p className="text-style-caption text-muted">{label}</p>
      <p className="mt-0.5 text-style-title font-medium text-text">{value}</p>
    </div>
  );
}
