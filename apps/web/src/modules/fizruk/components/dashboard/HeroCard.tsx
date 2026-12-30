/**
 * Fizruk Dashboard — Hero card (web).
 *
 * Mirrors the mobile `apps/mobile/.../HeroCard.tsx` composition, adapted
 * to the web stack (Tailwind utilities, shared `Button` component, the
 * existing `bg-hero-teal` dashboard hero surface). Four mutually
 * exclusive states keep the hero informative instead of always
 * reading the same marketing slogan:
 *
 *   1. `active`   — a workout is open; surface the live elapsed timer
 *                   and a "Продовжити" CTA so the user can jump back
 *                   into the session without hunting for it in the
 *                   journal.
 *   2. `today`    — the monthly plan / active program schedules a
 *                   session for today; surface the template name,
 *                   exercise count, est. duration, and a primary
 *                   "Почати" CTA.
 *   3. `upcoming` — the next scheduled session falls in the lookahead
 *                   window but is not today; surface "За N днів",
 *                   the date, and a softer "Відкрити план" CTA.
 *   4. `empty`    — nothing scheduled; nudge the user toward a template
 *                   or the programs catalogue.
 *
 * State selection lives in the Dashboard page (it has all the inputs);
 * this component stays pure/presentational so it can be storybooked and
 * unit-tested in isolation.
 *
 * Спека `docs/work/specs/fizruk-hero-recovery-bars.md` added a
 * fifth cross-cutting concern in `today` / `upcoming` / `empty` (never
 * `active` — рішення 2): up to six "стан тіла" rows under the kicker
 * (`HeroRecoveryBars.tsx`). Серія, тиждень і рекорд живуть рядками
 * під hero (`DashboardFacts.tsx`).
 * З 2026-12-24 `today` замість рядків називає лише мʼязи цього тренування,
 * які ще відновлюються, одним реченням (рішення власника).
 * The four state layouts + their shared chrome (`HeroShell`, `HeroKicker`,
 * timer helpers, …) live in `HeroCardStates.tsx` — this file only keeps the
 * public type surface and the state-selection switch, to stay under Hard
 * Rule #18's 600-line cap.
 */

import type { HeroRecoveryRow } from "@sergeant/fizruk-domain";
import {
  LighterWeekState,
  ProgramFinishedState,
  type ProgramWeekHeroState,
} from "./HeroProgramStates";
import {
  ActiveState,
  EmptyState,
  RestState,
  TodayState,
  UpcomingState,
  type HeroBodyInfo,
  type HeroKickerInfo,
} from "./HeroCardStates";

/**
 * Discriminated union for the four hero states. Keeping each state's
 * inputs explicit (instead of a single optional-everything props bag)
 * makes it impossible to render e.g. `elapsedSec` on a non-active card
 * or `daysFromNow` on the empty state.
 */
export type HeroCardState =
  | ProgramWeekHeroState
  | {
      readonly kind: "active";
      /**
       * ISO timestamp of `workout.startedAt`. The hero ticks a local
       * 1-second timer off of this so the rest of the Dashboard doesn't
       * re-render every second just to keep the elapsed counter live.
       */
      readonly startedAtIso: string;
      /** Optional count of exercises already logged in the session. */
      readonly itemsCount?: number | null;
      /** Назва вправи, коли вона однозначна (`unambiguousItemName`). */
      readonly exerciseName?: string | null;
    }
  | {
      readonly kind: "today";
      /** Template name (or program session name). */
      readonly label: string;
      /** Exercises in the session. */
      readonly exerciseCount: number;
      /** Heuristic duration estimate in minutes, or `null` to hide. */
      readonly estimatedMin?: number | null;
      /** Context line, e.g. "З місячного плану" or program name. */
      readonly hint?: string | null;
      /** Мʼязи цього тренування, які ще відновлюються (`recoveringMusclesLine`). */
      readonly recovering?: string | null;
      /** Свіжіший шаблон, коли мʼязи цього ще відновлюються (`pickFresherTemplate`). */
      readonly fresherLabel?: string | null;
    }
  | {
      readonly kind: "upcoming";
      /** Template name of the next scheduled session. */
      readonly label: string;
      /** Days from today. `1` = tomorrow. */
      readonly daysFromNow: number;
      /** Local `YYYY-MM-DD` date key. */
      readonly dateKey: string;
      /** Exercises in the template, or `null` when catalogue doesn't know. */
      readonly exerciseCount: number | null;
    }
  | {
      /**
       * Активна програма не має сесії сьогодні (П-11, рішення власника
       * 2026-11-18): «Сьогодні відпочинок · наступна: …», старт другорядний.
       */
      readonly kind: "rest";
      /** Назва наступної сесії програми за розкладом. */
      readonly label: string;
      /** Днів до неї, `1` = завтра. */
      readonly daysFromNow: number;
      /** Вправ у тій сесії. */
      readonly exerciseCount: number;
      /** Тренувальний день, але сесію програми сьогодні вже закрито (П-10). */
      readonly doneToday?: boolean | undefined;
    }
  | {
      readonly kind: "empty";
      /** When `true`, "Обрати шаблон" opens templates instead of plan. */
      readonly hasTemplates: boolean;
    };

export interface HeroCardProps {
  readonly state: HeroCardState;
  /** Localized date label, e.g. "середа, 23 квітня". */
  readonly today: string;
  readonly hasHistory?: boolean | undefined;
  /**
   * До шести рядків «стан тіла» (рішення 1/5) — рендеряться в станах
   * `today` / `upcoming` / `empty`, відсутні в `active`. Порожній масив
   * рендерить порожній-тіла текст замість смуг.
   */
  readonly recoveryRows: readonly HeroRecoveryRow[];
  /** Domain `MuscleState.id` → forecast full-recovery date key, для `red`-підписів. */
  readonly recoverByDate: Readonly<Record<string, string | null>>;
  /** Тап по рядку групи → відкрити атлас, сфокусований на цій групі (рішення 4). */
  readonly onOpenAtlas: (atlasId: string) => void;
  /** Invoked for the primary CTA on the `today` state. */
  readonly onStartToday: () => void;
  readonly onStartFresher?: (() => void) | undefined;
  /**
   * Стан `rest`: стартувати наступну сесію програми просто зараз. Опційний —
   * без нього стан лише називає наступну сесію.
   */
  readonly onStartNext?: (() => void) | undefined;
  /** Invoked for the primary CTA on the `upcoming` state. */
  readonly onOpenPlan: () => void;
  /** Invoked for the empty state's "Обрати шаблон" CTA. */
  readonly onOpenTemplates: () => void;
  /** Invoked for the empty state's secondary "Програми" CTA. */
  readonly onOpenPrograms: () => void;
  /**
   * Порожній стан: відкрити аркуш вибору старту. Опційний — за
   * відсутності hero лишається старою парою «шаблон / програми», тож
   * споживачі поза `Dashboard` (Storybook, тести) не ламаються.
   */
  readonly onRequestStart?: (() => void) | undefined;
}

/**
 * The Dashboard hero. State-driven (see `HeroCardState`) — callers
 * compute the state from their hooks and pass one of four shapes; the
 * component renders the right layout.
 */
export function HeroCard(props: HeroCardProps) {
  const { state, today, recoveryRows, recoverByDate, onOpenAtlas } = props;
  const kicker: HeroKickerInfo = { today };
  const body: HeroBodyInfo = {
    hasHistory: props.hasHistory,
    recoveryRows,
    recoverByDate,
    onOpenAtlas,
  };
  switch (state.kind) {
    case "lighter-week":
      return <LighterWeekState state={state} />;
    case "program-finished":
      return (
        <ProgramFinishedState
          state={state}
          onOpenPrograms={props.onOpenPrograms}
        />
      );
    case "active":
      return <ActiveState state={state} kicker={kicker} />;
    case "today":
      return (
        <TodayState
          state={state}
          onStartToday={props.onStartToday}
          onStartFresher={props.onStartFresher}
        />
      );
    case "upcoming":
      return (
        <UpcomingState
          state={state}
          kicker={kicker}
          body={body}
          onOpenPlan={props.onOpenPlan}
        />
      );
    case "rest":
      return (
        <RestState
          state={state}
          kicker={kicker}
          body={body}
          {...(props.onStartNext ? { onStartNext: props.onStartNext } : {})}
        />
      );
    case "empty":
      return (
        <EmptyState
          state={state}
          kicker={kicker}
          body={body}
          onOpenTemplates={props.onOpenTemplates}
          onOpenPrograms={props.onOpenPrograms}
          {...(props.onRequestStart
            ? { onRequestStart: props.onRequestStart }
            : {})}
        />
      );
  }
}
