/**
 * Fizruk Dashboard — Hero card state renderers (web).
 *
 * Split out of `HeroCard.tsx` to stay under Hard Rule #18's 600-line cap
 * once the recovery
 * bars (`HeroRecoveryBars.tsx`, спека рішення 1/5) landed alongside the
 * four existing states. `HeroCard.tsx` keeps the public type/props surface
 * and the state-selection switch; this file owns each state's own layout.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";

import { pluralDays, pluralExercises } from "@sergeant/shared";
import type { HeroRecoveryRow } from "@sergeant/fizruk-domain";
import { Button } from "@shared/components/ui/Button";
import { Card } from "@shared/components/ui/Card";
import { messages } from "@shared/i18n/uk";
import { coreMessages } from "@shared/i18n/uk.core";
import { useFirstCloudPullPhase } from "@shared/hooks/useFirstCloudPullPhase";
import { useAnnounce } from "@shared/components/ui/ScreenReaderAnnouncer";
import { HeroRecoveryBars } from "./HeroRecoveryBars";
import type { HeroCardState } from "./HeroCard";
import { formatDayMonth } from "@shared/lib/time/formatDate";

/** Мова H: один тинтований блок із даними, порожній план нейтральний. */
export function HeroShell({
  ariaLabel,
  children,
  tinted = true,
}: {
  readonly ariaLabel: string;
  readonly children: ReactNode;
  readonly tinted?: boolean;
}) {
  return (
    <Card
      as="section"
      prominence={tinted ? "hero" : "panel"}
      tone="fizruk"
      aria-label={ariaLabel}
      className="space-y-3"
    >
      {children}
    </Card>
  );
}

function formatElapsed(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "0:00";
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Seconds between now and `startedAtIso`. Guarded so malformed ISO
 * strings (or a future-dated `startedAt` from clock skew) produce `0`
 * instead of NaN / negatives in the rendered "00:00".
 */
function diffSecFromNow(startedAtIso: string): number {
  const start = Date.parse(startedAtIso);
  if (!Number.isFinite(start)) return 0;
  const diffMs = Date.now() - start;
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 0;
  return Math.floor(diffMs / 1000);
}

/**
 * Ticks a 1-second elapsed counter for the active-workout hero without
 * pulling the rest of the Dashboard into a 1Hz re-render loop. Returns
 * `0` on the server / before mount so SSR and first paint stay stable.
 */
function useElapsedSec(startedAtIso: string): number {
  const [sec, setSec] = useState<number>(() => diffSecFromNow(startedAtIso));
  const [prevStartedAtIso, setPrevStartedAtIso] = useState(startedAtIso);
  if (startedAtIso !== prevStartedAtIso) {
    setPrevStartedAtIso(startedAtIso);
    setSec(diffSecFromNow(startedAtIso));
  }
  useEffect(() => {
    const id = setInterval(() => {
      setSec(diffSecFromNow(startedAtIso));
    }, 1000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        setSec(diffSecFromNow(startedAtIso));
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [startedAtIso]);
  return sec;
}

/**
 * День-ключ → «13 вересня». Раніше ця функція звалась `formatDateShort` — тобто
 * ІМЕНЕМ канонічного експорту, але з іншою семантикою (`month:"long"` без
 * року проти `month:"short"`). Канонічний імпорт у цей файл затінився б нею
 * мовчки, тож ім'я змінено на те, що описує фактичний формат.
 *
 * Обгортка лишається заради фолбеку на сирий ключ: на невалідній даті
 * `formatDayMonth` дає порожній рядок, а тут потрібен хоч якийсь підпис.
 */
function formatDayMonthFromKey(dateKey: string): string {
  const d = new Date(`${dateKey}T12:00:00`);
  return formatDayMonth(d) || dateKey;
}

/**
 * Відносний день для мета-рядка. Обидва виклики ставлять його після «·»
 * (`label · завтра · …`), тож рядок з малої літери: велика лише на початку
 * рядка (зйомка 2026-11-18, «· За 2 дні» посеред рядка).
 */
function formatDaysAway(days: number): string {
  const hero = messages.fizruk.hero;
  if (days === 0) return hero.daysAwayToday;
  if (days === 1) return hero.daysAwayTomorrow;
  return hero.daysAwayIn
    .replace("{n}", String(days))
    .replace("{days}", pluralDays(days));
}

/** Shared kicker inputs. */
export interface HeroKickerInfo {
  /** Localized date label, e.g. "середа, 23 квітня". */
  readonly today: string;
}

/** Shared "стан тіла" bars inputs — forwarded as-is to `HeroRecoveryBars`. */
export interface HeroBodyInfo {
  readonly hasHistory?: boolean | undefined;
  readonly recoveryRows: readonly HeroRecoveryRow[];
  readonly recoverByDate: Readonly<Record<string, string | null>>;
  readonly onOpenAtlas: (atlasId: string) => void;
}

/** Дата над станами, де немає тренування на сьогодні. */
function HeroKicker({ today }: HeroKickerInfo) {
  return <p className="text-style-body text-muted">{today}</p>;
}

export function HeroStateLabel({ children }: { readonly children: ReactNode }) {
  return (
    <p className="text-style-overline text-fizruk-tint-label">{children}</p>
  );
}

/**
 * Без власної кнопки «Продовжити»: під час активного тренування ту саму дію
 * вже несе кнопка в куті модуля, а дві однакові дії на екрані сперечались
 * за головну (інвентар v3.1, Б3).
 */
export function ActiveState({
  state,
  kicker,
}: {
  readonly state: Extract<HeroCardState, { kind: "active" }>;
  readonly kicker: HeroKickerInfo;
}) {
  const elapsedSec = useElapsedSec(state.startedAtIso);
  const { announce } = useAnnounce();
  const hasAnnouncedStartRef = useRef(false);
  useEffect(() => {
    if (hasAnnouncedStartRef.current) return;
    hasAnnouncedStartRef.current = true;
    announce(
      `${messages.fizruk.hero.activeLabel}, ${formatElapsed(elapsedSec)}`,
    );
  }, [announce, elapsedSec]);
  return (
    <HeroShell ariaLabel="Активне тренування">
      <HeroKicker {...kicker} />
      <HeroStateLabel>{messages.fizruk.hero.activeLabel}</HeroStateLabel>
      <p
        className="text-style-display font-bold text-text tabular-nums"
        role="timer"
        aria-label="Тривалість активного тренування"
      >
        {formatElapsed(elapsedSec)}
      </p>
      {state.exerciseName && (
        <p className="text-style-body font-semibold text-text [overflow-wrap:anywhere]">
          {state.exerciseName}
        </p>
      )}
      {!(state.exerciseName && state.itemsCount === 1) && (
        <p className="text-style-body text-muted">
          {state.itemsCount != null && state.itemsCount > 0
            ? `${state.itemsCount} ${pluralExercises(state.itemsCount)} у сесії`
            : messages.fizruk.hero.openSession}
        </p>
      )}
    </HeroShell>
  );
}

export function TodayState({
  state,
  onStartToday,
  onStartFresher,
}: {
  readonly state: Extract<HeroCardState, { kind: "today" }>;
  readonly onStartToday: () => void;
  readonly onStartFresher?: (() => void) | undefined;
}) {
  const metaParts = [
    `${state.exerciseCount} ${pluralExercises(state.exerciseCount)}`,
  ];
  if (state.estimatedMin)
    metaParts.push(`близько ${state.estimatedMin}\u202Fхв`);

  return (
    <HeroShell ariaLabel="Сьогоднішнє тренування">
      <div className="space-y-1">
        <HeroStateLabel>{messages.fizruk.hero.planned}</HeroStateLabel>
        <h2 className="text-style-headline text-text">{state.label}</h2>
        <p className="text-style-label text-text">{metaParts.join(" · ")}</p>
        {state.hint && (
          <p className="text-style-label text-muted">{state.hint}</p>
        )}
      </div>
      {state.recovering && (
        <p className="text-style-body text-text">
          <span className="font-semibold">
            {messages.fizruk.hero.recovering}
          </span>{" "}
          {state.recovering}
        </p>
      )}
      <Button
        variant="solid"
        className="w-full"
        onClick={onStartToday}
        aria-label={`${messages.fizruk.hero.startWorkout}: ${state.label}`}
      >
        {messages.fizruk.hero.startWorkout}
      </Button>
      {state.fresherLabel && onStartFresher && (
        <div className="flex min-h-11 items-center gap-3">
          <p className="min-w-0 flex-1 text-style-body text-text [overflow-wrap:anywhere]">
            {messages.fizruk.hero.fresher}{" "}
            <span className="font-semibold">{state.fresherLabel}</span>
          </p>
          <Button
            variant="text"
            size="sm"
            className="min-h-[44px] min-w-[44px]"
            aria-label={messages.fizruk.dashboardTemplateStart.aria.replace(
              "{name}",
              state.fresherLabel,
            )}
            onClick={onStartFresher}
          >
            {messages.fizruk.dashboardTemplateStart.label}
          </Button>
        </div>
      )}
    </HeroShell>
  );
}

export function UpcomingState({
  state,
  kicker,
  body,
  onOpenPlan,
}: {
  readonly state: Extract<HeroCardState, { kind: "upcoming" }>;
  readonly kicker: HeroKickerInfo;
  readonly body: HeroBodyInfo;
  readonly onOpenPlan: () => void;
}) {
  const metaParts = [
    state.label,
    formatDaysAway(state.daysFromNow),
    formatDayMonthFromKey(state.dateKey),
  ];
  if (state.exerciseCount != null && state.exerciseCount > 0)
    metaParts.push(
      `${state.exerciseCount} ${pluralExercises(state.exerciseCount)}`,
    );
  return (
    <HeroShell ariaLabel="Наступне тренування">
      <HeroKicker {...kicker} />
      {(!body.hasHistory || body.recoveryRows.length > 0) && (
        <HeroStateLabel>{messages.fizruk.hero.recovery}</HeroStateLabel>
      )}
      <HeroRecoveryBars
        hasHistory={body.hasHistory}
        rows={body.recoveryRows}
        recoverByDate={body.recoverByDate}
        onOpenAtlas={body.onOpenAtlas}
      />
      <p className="text-style-body text-muted">{metaParts.join(" · ")}</p>
      <Button
        variant="outline"
        tone="neutral"
        onClick={onOpenPlan}
        aria-label="Відкрити план тренувань"
      >
        {messages.fizruk.hero.openPlan}
      </Button>
    </HeroShell>
  );
}

/**
 * День без сесії активної програми (П-11 (Б), рішення власника 2026-11-18):
 * головне повідомлення — відпочинок, наступна сесія названа, а старт її
 * доступний текстовою кнопкою, тобто другорядний. Пропущене тренування
 * можна почати будь-коли.
 */
export function RestState({
  state,
  kicker,
  body,
  onStartNext,
}: {
  readonly state: Extract<HeroCardState, { kind: "rest" }>;
  readonly kicker: HeroKickerInfo;
  readonly body: HeroBodyInfo;
  readonly onStartNext?: (() => void) | undefined;
}) {
  const hero = messages.fizruk.hero;
  const metaParts = [
    `${hero.nextPrefix} ${state.label}`,
    formatDaysAway(state.daysFromNow),
  ];
  if (state.exerciseCount > 0)
    metaParts.push(
      `${state.exerciseCount} ${pluralExercises(state.exerciseCount)}`,
    );
  const heading = state.doneToday ? hero.programDoneToday : hero.restToday;
  return (
    <HeroShell ariaLabel={heading}>
      <HeroKicker {...kicker} />
      <h2 className="text-style-title font-bold text-text">{heading}</h2>
      <HeroRecoveryBars
        hasHistory={body.hasHistory}
        rows={body.recoveryRows}
        recoverByDate={body.recoverByDate}
        onOpenAtlas={body.onOpenAtlas}
      />
      <p className="text-style-body text-muted">{metaParts.join(" · ")}</p>
      {onStartNext && (
        <Button
          variant="text"
          onClick={onStartNext}
          aria-label={`${hero.startNow}: ${state.label}`}
        >
          {hero.startNow}
        </Button>
      )}
    </HeroShell>
  );
}

export function EmptyState({
  state,
  kicker,
  body,
  onOpenTemplates,
  onOpenPrograms,
  onRequestStart,
}: {
  readonly state: Extract<HeroCardState, { kind: "empty" }>;
  readonly kicker: HeroKickerInfo;
  readonly body: HeroBodyInfo;
  readonly onOpenTemplates: () => void;
  readonly onOpenPrograms: () => void;
  readonly onRequestStart?: (() => void) | undefined;
}) {
  const templatesLabel = state.hasTemplates
    ? messages.fizruk.hero.chooseTemplate
    : messages.fizruk.hero.createTemplate;
  // FULL-20261126-UX-1: поки перший pull іде, «нічого не заплановано»
  // неправда: план ще їде з хмари (data-59/60).
  const firstPullPhase = useFirstCloudPullPhase();
  const noPlanText =
    firstPullPhase === "loading"
      ? coreMessages.firstCloudPull.loadingTitle
      : firstPullPhase === "failed"
        ? coreMessages.firstCloudPull.failedTitle
        : messages.fizruk.hero.noPlan;
  return (
    <HeroShell
      ariaLabel="План на сьогодні порожній"

      tinted={body.recoveryRows.length > 0}
    >
      <HeroKicker {...kicker} />
      <h2 className="text-style-title font-bold text-text">{noPlanText}</h2>
      <HeroRecoveryBars
        hasHistory={body.hasHistory}
        rows={body.recoveryRows}
        recoverByDate={body.recoverByDate}
        onOpenAtlas={body.onOpenAtlas}
      />
      {/* Основна на всю ширину, дві другорядні в один ряд рівної ширини;
          підпис не переноситься (аудит 2026-11-29: 2+1 нерівними рядами). */}
      <div className="grid grid-cols-2 gap-2">
        <Button
          variant="solid"
          className="col-span-2"
          onClick={onRequestStart ?? onOpenTemplates}
        >
          {onRequestStart ? messages.fizruk.hero.startWorkout : templatesLabel}
        </Button>
        {onRequestStart ? (
          <Button
            variant="outline"
            tone="neutral"
            className="whitespace-nowrap px-2"
            onClick={onOpenTemplates}
          >
            {templatesLabel}
          </Button>
        ) : null}
        <Button
          variant="outline"
          tone="neutral"
          className={onRequestStart ? "whitespace-nowrap px-2" : "col-span-2"}
          onClick={onOpenPrograms}
        >
          {messages.fizruk.hero.programs}
        </Button>
      </div>
    </HeroShell>
  );
}
