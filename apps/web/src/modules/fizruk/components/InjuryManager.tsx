import { useLayoutEffect, useRef, useState } from "react";
import {
  BODY_ATLAS_MUSCLE_IDS,
  INJURY_SITE_LABELS_UK,
  INJURY_ZONE_IDS,
  injurySiteLabelUk,
  type InjurySiteId,
} from "@sergeant/fizruk-domain/data";
import { Button } from "@shared/components/ui/Button";
import { DisclosureRow } from "@shared/components/ui/DisclosureRow";
import { useToast } from "@shared/hooks/useToast";
import { cn } from "@shared/lib/ui/cn";
import { pluralUa } from "@sergeant/shared";
import { messages } from "@shared/i18n/uk";
import { fizrukPagesMessages } from "@shared/i18n/uk.fizrukPages";
import { useInjuries } from "../hooks/useInjuries";

/**
 * Marking surface for the "не можна" model (ADR-0083).
 *
 * Joints and spine render FIRST and always expanded; the 18 muscle chips
 * live behind a collapsed toggle — the same layout as the injury step of
 * the workout finish flow (`WorkoutFinishSheets`), and for the same reason
 * documented there: typical lifting injuries are joints, and a flat list
 * with 18 muscles up front buried exactly the sites people actually injure
 * (audit E-4, ADR-0083). Запит власника 2026-08-08: «Моє тіло» має
 * поводитись як фініш-фло — мʼязи у згорнутому вигляді.
 *
 * Items render as a rectangular grid (`InjuryChip`-style row: label + check
 * glyph), not `rounded-lg` pills in `flex-wrap` — that divergence made the
 * "same layout" claim above false (founder audit round2 2026-09-11, D2):
 * 27 pills of uneven width gave a ragged rhythm the finish flow never had.
 * `grid-cols-2 sm:grid-cols-3` mirrors the wellbeing rating grid in
 * `WorkoutFinishSheets` — 2 columns keep the longest labels (e.g. «Задня
 * поверхня стегна») on a legible wrap instead of a cramped 3rd column on a
 * phone-width viewport; 3 columns only kick in once there is room.
 */
export function InjuryManager() {
  const t = messages.fizruk.injuries;
  const { all, active, activeSites, markMany, clear } = useInjuries();
  const toast = useToast();
  const [selected, setSelected] = useState<InjurySiteId[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [musclesOpen, setMusclesOpen] = useState(false);
  // Синхронізація може позначити зону, поки вибір ще відкритий.
  // Прибираємо її з чернетки, щоб наступне зняття не повернуло старий вибір.
  if (selected.some((site) => activeSites.has(site))) {
    setSelected(selected.filter((site) => !activeSites.has(site)));
  }
  const selectedMuscleCount = selected.filter((site) =>
    (BODY_ATLAS_MUSCLE_IDS as readonly string[]).includes(site),
  ).length;

  const retryId = useRef<number | null>(null);
  const { dismiss } = toast;
  // Повтор прив’язаний до конкретної чернетки та знімка позначок.
  useLayoutEffect(() => {
    return () => {
      if (retryId.current !== null) dismiss(retryId.current);
      retryId.current = null;
    };
  }, [selected, all, dismiss]);

  function offerRetry(message: string, retry: () => void) {
    if (retryId.current !== null) dismiss(retryId.current);
    const id = toast.error(message, undefined, {
      label: "Повторити",
      onClick: () => {
        if (retryId.current !== id) return;
        retryId.current = null;
        retry();
      },
    });
    retryId.current = id;
  }

  const clearInjury = (id: string) => {
    try {
      clear(id);
      toast.success(t.clearedToast);
    } catch {
      offerRetry(t.clearFailedToast, () => clearInjury(id));
    }
  };

  const saveSelected = () => {
    setBusy(true);
    try {
      // Одним записом: цикл `mark` у одному тіку лишав лише останню зону.
      markMany(selected);
      setSelected([]);
      toast.success(t.savedToast);
    } catch {
      // `selected` не чистили — повтор працює з тим самим набором.
      offerRetry(t.saveFailedToast, saveSelected);
    } finally {
      setBusy(false);
    }
  };

  const toggle = (site: InjurySiteId) => {
    setSelected((current) =>
      current.includes(site)
        ? current.filter((item) => item !== site)
        : [...current, site],
    );
  };

  // `label: null` — для згорнутої групи мʼязів: підпис уже несе сам тогл,
  // дублювати його над чипами не треба.
  const renderGroup = (
    label: string | null,
    sites: readonly InjurySiteId[],
  ) => (
    <div className="space-y-2">
      {label && <div className="text-style-caption text-subtle">{label}</div>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {sites.map((site) => {
          const already = activeSites.has(site);
          const checked = selected.includes(site);
          const active = checked || already;
          return (
            <button
              key={site}
              type="button"
              disabled={already || busy}
              aria-pressed={active}
              className={cn(
                "flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-style-caption transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/45 disabled:opacity-50",
                active
                  ? "border-line bg-panelHi text-text"
                  : "border-line bg-bg text-muted hover:border-muted hover:text-text",
              )}
              onClick={() => toggle(site)}
            >
              <span className="min-w-0">{INJURY_SITE_LABELS_UK[site]}</span>
              {active && <span aria-hidden>✓</span>}
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <DisclosureRow
      title={fizrukPagesMessages.body.pain}
      caption={
        active.length > 0
          ? `${fizrukPagesMessages.body.painMarked} ${active
              .map((injury) => injurySiteLabelUk(injury.site))
              .join(", ")}`
          : fizrukPagesMessages.body.painCaption
      }
      open={open}
      onToggle={() => setOpen((v) => !v)}
    >
      <p className="text-style-caption text-muted">{t.description}</p>

      {active.length > 0 && (
        <div className="space-y-2" aria-label={t.activeListLabel}>
          {active.map((injury) => (
            <div
              key={injury.id}
              className="flex items-center justify-between gap-3 rounded-panel border border-line bg-panelHi px-3 py-2"
            >
              <span className="text-style-body text-text">
                {injurySiteLabelUk(injury.site)}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => clearInjury(injury.id)}
              >
                {t.clearCta}
              </Button>
            </div>
          ))}
        </div>
      )}

      {renderGroup(t.groupZones, INJURY_ZONE_IDS)}

      <div>
        <button
          type="button"
          aria-expanded={musclesOpen}
          onClick={() => setMusclesOpen((open) => !open)}
          className="flex w-full items-center justify-between gap-2 min-h-[44px] rounded-lg border border-line bg-panelHi px-3 py-2 text-style-label text-text transition-colors hover:border-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-focus/45"
        >
          <span className="inline-flex items-center gap-2">
            {t.groupMuscles}
            {selectedMuscleCount > 0 && (
              <span className="rounded-lg bg-panelHi px-2 py-0.5 text-style-caption text-text">
                {selectedMuscleCount}
              </span>
            )}
          </span>
          <span className="text-style-caption text-subtle">
            {BODY_ATLAS_MUSCLE_IDS.length}{" "}
            {pluralUa(BODY_ATLAS_MUSCLE_IDS.length, {
              one: "зона",
              few: "зони",
              many: "зон",
            })}
            <span aria-hidden>{musclesOpen ? " ⌃" : " ⌄"}</span>
          </span>
        </button>
        {musclesOpen && (
          <div className="mt-2">{renderGroup(null, BODY_ATLAS_MUSCLE_IDS)}</div>
        )}
      </div>

      <Button
        variant="solid"
        tone="neutral"
        className="w-full h-12"
        disabled={busy || selected.length === 0}
        onClick={saveSelected}
      >
        {t.submit}
      </Button>
    </DisclosureRow>
  );
}
