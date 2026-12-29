import {
  LARGE_TEXT_SCALE,
  useRootFontScale,
} from "@shared/hooks/useRootFontScale";
import { formatShortDate } from "../lib/dateFmt";
import { useDeviceDayKey } from "@shared/hooks/useDeviceDayKey";
import { useKyivDayNow } from "@shared/hooks/useKyivDayNow";
/**
 * Last validated: 2026-05-19
 * Status: Active
 */
import type { FizrukPage } from "../shell/fizrukRoute";
// FizrukPage is referenced in the JSDoc above and in the onNavigate type
// signature — keep the import even when TS doesn't track JSDoc refs.

import { safeWriteLS } from "@shared/lib/storage/storage";
import { formatKyivNominativeDate } from "@shared/lib/time/greeting";
import { Button } from "@shared/components/ui/Button";
import { Sheet } from "@shared/components/ui/Sheet";
import { useMemo, useState } from "react";
import { useExerciseCatalog } from "../hooks/useExerciseCatalog";
import { useMeasurements } from "../hooks/useMeasurements";
import { useRecovery } from "../hooks/useRecovery";
import { useDailyLog } from "../hooks/useDailyLog";
import { useHeroRecovery } from "../hooks/useHeroRecovery";
import { useInjuries } from "../hooks/useInjuries";
import { useWorkoutTemplates } from "../hooks/useWorkoutTemplates";
import { isFizrukReadBootInFlight } from "../hooks/useFizrukSqliteReadBoot";
import { estimateWorkoutMinutes } from "../lib/estimateWorkoutMinutes";
import { useWorkouts } from "../hooks/useWorkouts";
import { useResolveActiveWorkout } from "../hooks/useResolveActiveWorkout";
import { PAIN_START_COPY } from "../lib/painStartCopy";
import {
  recoveringMuscles,
  recoveringMusclesLine,
} from "../lib/recoveringMuscles";
import { QuickTemplatesCard } from "../components/dashboard/QuickTemplatesCard";
import { StartConflictSheet } from "../components/dashboard/StartConflictSheet";
import { useMonthlyPlan } from "../hooks/useMonthlyPlan";
import { HeroCard, type HeroCardState } from "../components/dashboard/HeroCard";
import { DashboardFacts } from "../components/dashboard/DashboardFacts";
import { workoutHistoryTitle } from "../lib/workoutHistoryRow";
import {
  pickFresherTemplate,
  recoveryConflictsForExercise,
} from "@sergeant/fizruk-domain";
import { deviceDayKey } from "@sergeant/shared";
import { ACTIVE_WORKOUT_KEY } from "@sergeant/fizruk-domain";
import type { RawExerciseDef } from "@sergeant/fizruk-domain/data";
import {
  computeDashboardKpis,
  getNextPlanSession,
  listRecentCompletedWorkouts,
} from "@sergeant/fizruk-domain/domain";
import type {
  ProgramSessionDef,
  TrainingProgramDef,
} from "@sergeant/fizruk-domain/domain";
import { ModuleOverviewSkeleton } from "@shared/components/ui/ModulePageLoader";
import { useActiveFizrukWorkout } from "@shared/hooks/useActiveFizrukWorkout";
import { InsightCard } from "@shared/components/ui/InsightCard";
import { emitHubBus } from "@shared/lib/modules/hubBus";
import { useAskAiQuotaExhausted } from "@shared/lib/insights/useAskAiQuota";
import { usePrPendingInsight } from "../hooks/usePrPendingInsight";
import { usePrLatest } from "../hooks/usePrLatest";
import { messages } from "@shared/i18n/uk";
import { buildTemplateWorkout } from "../lib/buildTemplateWorkout";
import { findActiveWorkout } from "../lib/findActiveWorkout";
import { unambiguousItemName } from "../components/session/sessionLib";
import { trackFizrukWorkoutStarted } from "../lib/workoutTelemetry";
import { buildFizrukPath } from "../lib/fizrukRouter";

interface DashboardTodaySession {
  sessionKey: string;
  name: string;
  /** Індекс у `schedule`, пишеться в тренування (П-10). */
  slot: number;
}

interface DashboardRestSession extends DashboardTodaySession {
  daysFromNow: number;
  doneToday: boolean;
}

interface DashboardProps {
  onOpenPrograms?: () => void;
  activeProgram: TrainingProgramDef | null;
  todaySession: DashboardTodaySession | null;
  /** Курсор програми в день відпочинку чи закритий день (`useTrainingProgram`). */
  restSession?: DashboardRestSession | null | undefined;
  onStartProgramWorkout?: (
    session: ProgramSessionDef,
    program: TrainingProgramDef,
    slot: number,
  ) => void;
  /**
   * Path-based navigation handler injected by `FizrukRouter`. Each of the
   * five quick-action shortcuts on the Dashboard («Лог», «Шаблони»,
   * «План», «Прогрес», «Тіло») needs to switch the Fizruk page without
   * touching `window.location.hash` — the module migrated to react-router
   * in initiative 0006 §Phase 2.c (#2541) and hash assignments became a
   * silent no-op (pathname unchanged ⇒ no re-render). Accepts the wider
   * `FizrukPage | string` shape to mirror `useFizrukRoute().navigate`. The
   * «План» CTA was a hash “#plan”, then a silent no-op via
   * `parseFizrukSegments`; it now routes to the Workouts tab, which
   * absorbed the planning surface.
   */
  onNavigate: (target: FizrukPage | string) => void;
  /**
   * «Почати тренування» у порожньому hero: веде на вкладку «Тренування» з
   * відкритим аркушем вибору способу (за шаблоном / підібрати вправи / за
   * програмою). Порожньої сесії в один тап немає (канон §3, 2026-11-29).
   */
  onRequestStart?: (() => void) | undefined;
}

export function Dashboard({
  onOpenPrograms,
  activeProgram,
  todaySession,
  restSession,
  onStartProgramWorkout,
  onRequestStart,
  onNavigate,
}: DashboardProps) {
  // Use the shared nominative formatter so weekday matches HubHeader
  // ("Пʼятниця" not "пʼятницю") and the Kyiv timezone is anchored correctly.
  const dayKey = useDeviceDayKey();
  const kyivNow = useKyivDayNow();
  const today = useMemo(() => {
    void kyivNow;
    return formatKyivNominativeDate();
  }, [kyivNow]);
  const rec = useRecovery();
  const { entries: dailyLogEntries } = useDailyLog();
  const { all: injuryMarks } = useInjuries();
  const {
    workouts,
    loaded: workoutsLoaded,
    restoreWorkout,
    endWorkout,
    deleteWorkout,
  } = useWorkouts();
  const { exercises, musclesUk } = useExerciseCatalog();
  const {
    templates,
    loaded: templatesLoaded,
    recentlyUsed,
    markTemplateUsed,
  } = useWorkoutTemplates();
  const monthlyPlan = useMonthlyPlan();
  const { entries: measurements } = useMeasurements();

  // Declared before the start-flow handlers below because they close over
  // `activeWorkout` to detect a start conflict. Leaving the memo further
  // down makes React Compiler drop the memoization it cannot order.
  const activeWorkoutId = useActiveFizrukWorkout();
  const fontScale = useRootFontScale();
  const activeWorkout = useMemo(
    () => findActiveWorkout(workouts, activeWorkoutId),
    [activeWorkoutId, workouts],
  );

  // П-11 (Б), рішення власника 2026-11-18: активна програма без сесії
  // сьогодні і без плану місяця на сьогодні — день відпочинку. Hero каже
  // це і називає наступну сесію курсора (П-10), а шаблон-фолбек головною
  // дією не стає.
  const restNext = useMemo(() => {
    if (!activeProgram || !restSession || monthlyPlan.todayTemplateId)
      return null;
    const session = activeProgram.sessions?.[restSession.sessionKey];
    return session ? { ...restSession, session } : null;
  }, [activeProgram, restSession, monthlyPlan.todayTemplateId]);

  const primaryAction = useMemo(() => {
    if (activeProgram && todaySession) {
      const session = activeProgram.sessions?.[todaySession.sessionKey];
      if (session) {
        return {
          kind: "program" as const,
          label: todaySession.name,
          hint: activeProgram.name,
          exerciseCount: (session.exerciseIds || []).length,
          sessionKey: todaySession.sessionKey,
          slot: todaySession.slot,
          picks: (session.exerciseIds || [])
            .map((id) => exercises.find((e) => e.id === id))
            .filter((e): e is RawExerciseDef => Boolean(e)),
        };
      }
    }
    if (restNext) return null;
    const fallbackTemplateId =
      monthlyPlan.todayTemplateId ||
      recentlyUsed[0]?.id ||
      templates[0]?.id ||
      null;
    if (fallbackTemplateId) {
      const tpl = templates.find((t) => t.id === fallbackTemplateId);
      if (tpl) {
        const picks = (tpl.exerciseIds || [])
          .map((id) => exercises.find((e) => e.id === id))
          .filter((e): e is NonNullable<typeof e> => Boolean(e));
        if (picks.length > 0) {
          let hint: string | null = null;
          if (monthlyPlan.todayTemplateId === tpl.id) {
            hint = "З місячного плану";
          } else if (recentlyUsed[0]?.id === tpl.id) {
            hint = tpl.lastUsedAt
              ? "Шаблон востаннє використано " + formatShortDate(tpl.lastUsedAt)
              : null;
          }
          return {
            kind: "template" as const,
            label: tpl.name,
            hint,
            exerciseCount: picks.length,
            templateId: tpl.id,
            picks,
          };
        }
      }
    }
    return null;
  }, [
    activeProgram,
    todaySession,
    restNext,
    monthlyPlan.todayTemplateId,
    recentlyUsed,
    templates,
    exercises,
  ]);

  // Лише для шаблону, який Огляд запропонував сам: сесію програми й день із
  // місячного плану людина вже обрала. Під час тренування картка про нього, тож
  // пропозиції немає, а шаблон лишається в швидкому списку.
  const fresherTemplate = useMemo(() => {
    if (
      activeWorkout?.startedAt ||
      primaryAction?.kind !== "template" ||
      monthlyPlan.todayTemplateId
    )
      return null;
    const candidates = templates
      .filter((tpl) => tpl.id !== primaryAction.templateId)
      .map((tpl) => ({
        id: tpl.id,
        name: tpl.name,
        lastUsedAt: tpl.lastUsedAt,
        picks: (tpl.exerciseIds || [])
          .map((id) => exercises.find((e) => e.id === id))
          .filter((e): e is RawExerciseDef => Boolean(e)),
      }));
    return pickFresherTemplate(
      primaryAction.picks,
      candidates,
      rec.by,
      rec.injurySites,
    );
  }, [
    activeWorkout?.startedAt,
    primaryAction,
    monthlyPlan.todayTemplateId,
    templates,
    exercises,
    rec.by,
    rec.injurySites,
  ]);

  const [planConfirmOpen, setPlanConfirmOpen] = useState(false);
  const [pendingPicks, setPendingPicks] = useState<RawExerciseDef[] | null>(
    null,
  );
  const [pendingTemplateId, setPendingTemplateId] = useState<string | null>(
    null,
  );
  const [startConflict, setStartConflict] = useState<{
    picks: RawExerciseDef[];
    templateId: string | null;
  } | null>(null);

  const closePlanConfirm = () => {
    setPlanConfirmOpen(false);
    setPendingPicks(null);
    setPendingTemplateId(null);
  };

  const executeWorkoutFromPlan = (
    picks: RawExerciseDef[],
    templateId?: string | null,
  ) => {
    // Одним записом (вправи + групи шаблону), як в оркестраторі «Тренувань»:
    // серія create/addItem губила суперсети.
    const tpl = templateId ? templates.find((t) => t.id === templateId) : null;
    const w = buildTemplateWorkout(tpl, picks);
    restoreWorkout(w);
    if (templateId) markTemplateUsed(templateId);
    const source = templateId ? "template" : "quick_start";
    trackFizrukWorkoutStarted(
      w.id,
      fresherTemplate && templateId === fresherTemplate.id
        ? "template_fresher"
        : source,
      { fresherOffered: fresherTemplate !== null },
    );
    safeWriteLS(ACTIVE_WORKOUT_KEY, w.id);
    onNavigate(buildFizrukPath("workout", w.id));
  };

  const requestWorkoutFromPlan = (
    picks: RawExerciseDef[],
    templateId?: string | null,
  ) => {
    if (activeWorkout) {
      setStartConflict({ picks, templateId: templateId ?? null });
      return;
    }
    executeWorkoutFromPlan(picks, templateId);
  };

  const { resolve: resolveStaleWorkout, longSessionDialog } =
    useResolveActiveWorkout({ endWorkout, deleteWorkout, workouts });
  const resolveStartConflict = (resolution: "finish" | "discard") => {
    if (!startConflict || !activeWorkout) return;
    const pending = startConflict;
    setStartConflict(null);
    resolveStaleWorkout(activeWorkout, resolution, () =>
      executeWorkoutFromPlan(pending.picks, pending.templateId),
    );
  };

  const tryStartPlan = (
    picks: RawExerciseDef[],
    templateId?: string | null,
  ) => {
    if (!picks?.length) return;
    // Травма входить у ту саму перевірку (ADR-0083): без `injurySites`
    // домен вважав, що позначок немає, і план стартував без підтвердження.
    // Втома старту не зупиняє: її перелік уже стоїть на картці.
    const painful = picks.some(
      (ex) =>
        recoveryConflictsForExercise(ex, rec.by, rec.injurySites).injury
          .blocked,
    );
    if (painful) {
      setPendingPicks(picks);
      setPendingTemplateId(templateId || null);
      setPlanConfirmOpen(true);
      return;
    }
    setPendingPicks(null);
    setPendingTemplateId(null);
    requestWorkoutFromPlan(picks, templateId);
  };

  const estimatedDurationMin = useMemo(
    () =>
      estimateWorkoutMinutes(workouts ?? [], primaryAction?.exerciseCount ?? 0),
    [workouts, primaryAction?.exerciseCount],
  );

  const handleStartPrimary = () => {
    if (!primaryAction) return;
    if (primaryAction.kind === "program") {
      const session = activeProgram?.sessions?.[primaryAction.sessionKey];
      if (session && onStartProgramWorkout) {
        onStartProgramWorkout(session, activeProgram, primaryAction.slot);
      }
      return;
    }
    tryStartPlan(primaryAction.picks, primaryAction.templateId);
  };

  // ── Hero state resolution ───────────────────────────────────────
  // Priority: active session > today by program/plan > fallback
  // template (recentlyUsed) > upcoming scheduled day > empty nudge.
  // Each branch returns a fully-typed `HeroCardState` so the hero can
  // decide on layout without re-deriving any data.

  // ── Insight triggers ────────────────────────────────────────────────
  // «N днів без тренування» тут не показуємо: те саме кажуть рядок «Останнє
  // тренування» і кнопка в hero. Сигнал лишається на Хабі.
  const prPendingInsight = usePrPendingInsight({
    workouts,
    loaded: workoutsLoaded,
    activeWorkoutId,
    injuryMarks,
  });
  // Свіжий рекорд рядком у фактах під hero.
  // Independent of the proximity-driven `pr-pending` insight: this
  // is a "what did you actually hit recently" read-only summary.
  const prLatest = usePrLatest({ workouts, loaded: workoutsLoaded });
  const askAiDisabled = useAskAiQuotaExhausted();

  const nextPlanSession = useMemo(() => {
    if (!templates?.length) return null;
    try {
      return getNextPlanSession({
        plan: monthlyPlan,
        templatesById: templates,
      });
    } catch {
      return null;
    }
  }, [monthlyPlan, templates]);

  const dashboardKpis = useMemo(() => {
    void dayKey;
    return computeDashboardKpis(workouts || [], {
      measurements: measurements || [],
    });
  }, [workouts, measurements, dayKey]);

  // Назва рядка та сама, що в журналі («Жим · Присід», «Швидкий запис»):
  // `row.label` з домену знає лише нотатку чи першу вправу.
  const lastWorkout = useMemo(() => {
    const [row] = listRecentCompletedWorkouts(workouts || [], { limit: 1 });
    if (!row) return null;
    const w = (workouts || []).find(
      (x) => x.endedAt === row.endedAt && x.startedAt === row.startedAt,
    );
    const endedDay = deviceDayKey(new Date(row.endedAt ?? row.startedAt));
    return {
      id: w?.id ?? null,
      label: w ? workoutHistoryTitle(w) : row.label,
      daysAgo: Math.round(
        (Date.parse(`${dayKey}T12:00:00Z`) -
          Date.parse(`${endedDay}T12:00:00Z`)) /
          86_400_000,
      ),
    };
  }, [workouts, dayKey]);

  // Спека `fizruk-hero-recovery-bars.md` рішення 1: до 6 рядків «стан тіла»
  // для hero — травми першими, далі мʼязи з навантаженням за 14 днів.
  const { rows: heroRecoveryRows, recoverByDate: heroRecoverByDate } =
    useHeroRecovery({ rec, workouts, musclesUk, dailyLogEntries });

  const heroState: HeroCardState = useMemo(() => {
    if (activeWorkout?.startedAt) {
      return {
        kind: "active",
        startedAtIso: activeWorkout.startedAt,
        itemsCount: (activeWorkout.items || []).length,
        exerciseName: unambiguousItemName(activeWorkout.items || []),
      };
    }
    if (primaryAction) {
      return {
        kind: "today",
        label: primaryAction.label,
        exerciseCount: primaryAction.exerciseCount,
        estimatedMin: estimatedDurationMin,
        hint: primaryAction.hint,
        recovering: recoveringMusclesLine(primaryAction.picks, rec.by),
        fresherLabel: fresherTemplate?.name ?? null,
      };
    }
    if (restNext) {
      return {
        kind: "rest",
        label: restNext.name,
        daysFromNow: restNext.daysFromNow,
        exerciseCount: restNext.session.exerciseIds.length,
        doneToday: restNext.doneToday,
      };
    }
    if (nextPlanSession && !nextPlanSession.isToday) {
      return {
        kind: "upcoming",
        label: nextPlanSession.templateName,
        daysFromNow: nextPlanSession.daysFromNow,
        dateKey: nextPlanSession.dateKey,
        exerciseCount: nextPlanSession.exerciseCount,
      };
    }
    return { kind: "empty", hasTemplates: (templates?.length || 0) > 0 };
  }, [
    activeWorkout,
    primaryAction,
    fresherTemplate,
    restNext,
    nextPlanSession,
    templates,
    estimatedDurationMin,
    rec.by,
  ]);

  // N-10 (аудит 2026-09-16): герой і список шаблонів не повторюють одну
  // пропозицію старту - коли герой уже показує конкретний шаблон, його рядок
  // звідси прибираємо.
  const quickTemplateRows = useMemo(() => {
    const heroTemplateId =
      heroState.kind === "today" && primaryAction?.kind === "template"
        ? primaryAction.templateId
        : null;
    return (recentlyUsed.length > 0 ? recentlyUsed : templates.slice(0, 3))
      .filter(
        (tpl) => tpl.id !== heroTemplateId && tpl.id !== fresherTemplate?.id,
      )
      .map((tpl) => {
        const picks = (tpl.exerciseIds || [])
          .map((id) => exercises.find((e) => e.id === id))
          .filter((e): e is RawExerciseDef => Boolean(e));
        return {
          id: tpl.id,
          name: tpl.name,
          picks,
          recoveringCount: recoveringMuscles(picks, rec.by).length,
        };
      });
  }, [
    heroState,
    primaryAction,
    fresherTemplate,
    recentlyUsed,
    templates,
    exercises,
    rec.by,
  ]);

  // Рядок називає конкретне тренування, тож і відкриває саме його, навіть
  // коли триває інше (до активної сесії веде кнопка «Продовжити»).
  const openLastWorkout = () => {
    onNavigate(
      lastWorkout?.id ? buildFizrukPath("workout", lastWorkout.id) : "workouts",
    );
  };
  const openTemplates = () => {
    // PR-Z8: канонічний маршрут, а не `workouts` + прапорець у
    // sessionStorage. Старий шлях лишав адресу `/fizruk/workouts`, хоч на
    // екрані були «Шаблони», тож браузерне «назад» звідси виходило з
    // МОДУЛЯ замість повернення на Огляд, а перезавантаження показувало
    // зовсім інший екран (прапорець споживався на читанні).
    onNavigate("templates");
  };
  const openPlan = () => {
    // «План» tab was dissolved into the Workouts tab — "plan" is not a
    // valid FizrukPage (parseFizrukSegments falls back to dashboard, so
    // onNavigate("plan") was a silent no-op). Land on the Workouts home
    // overview, which now owns the planning/schedule surface.
    onNavigate("workouts");
  };
  // Рішення 4: тап по рядку «стан тіла» відкриває атлас, сфокусований на
  // цій групі — `useFizrukRoute`/`parseFizrukSegments` несуть id як тейл
  // сегмент `atlas/<id>` (той самий приймач, що вже носить `exercise/<id>`
  // і `workout/<id>`).
  const openAtlas = (atlasId: string) => {
    onNavigate(buildFizrukPath("atlas", atlasId));
  };

  // Скелетон, поки дані ще їдуть — і рівно доти.
  //
  // Тут стояв гейт `user?.id && (!workoutsLoaded || !templatesLoaded)` з
  // коментарем, що «SQLite read path boots only when a userId is present,
  // so `workoutsLoaded` flips to true only for authed users; gating guests
  // on it would trap them in a permanent skeleton (the empty hero is their
  // correct, final state)». Заміром 2026-09-14 обидві половини виявились
  // хибними, і сусідній файл каже протилежне прямим текстом:
  //
  // (а) `useLocalUserId` (`core/auth/useLocalUserId.ts:53`) віддає аноніму
  //     й демо СИНТЕТИЧНИЙ id, не `null`, тож бут читання стартує і для
  //     них — це дослівно описано в AI-CONTEXT самого
  //     `useFizrukSqliteReadBoot`: «an anonymous visitor reads back what
  //     `useFizrukDualWriteBoot` wrote under the same id». Отже у гостя Є
  //     свої дані, і порожній hero — НЕ його фінальний стан, а спалах
  //     «План порожній» поверх власного журналу.
  // (б) «matches the sibling Workouts page skeleton pattern» — у
  //     `components/workouts/WorkoutsHome.tsx` жодного такого гейта немає.
  //
  // AI-DANGER: умова тримається на `isFizrukReadBootInFlight()`, і
  // підміняти його на `workoutsLoaded` не можна. `workoutsLoaded` — це
  // `refreshedAt !== null`, а єдиний продуктовий шлях, що ставить
  // `refreshedAt`, лежить в УСПІШНІЙ гілці `bootFizrukSqliteReadPath`.
  // Якщо бут упав (той `catch` ловить і `getSqliteDb()`, який перекидає
  // далі, і `migrateFizruk`), прапорець лишається `false` назавжди — і
  // гейт на ньому виходу не має. «У польоті» ж ламається в безпечний бік:
  // коли бут не стартував узагалі, скелетона просто немає.
  // Читається під час рендеру, і цього досить: `useWorkouts` підписаний на
  // `useFizrukSqliteReadTick`, а `settle()` у буті повідомляє гейт ЗАВЖДИ —
  // тож Dashboard перемальовується в момент, коли політ завершується.
  const bootInFlight = isFizrukReadBootInFlight();

  if (bootInFlight && (!workoutsLoaded || !templatesLoaded)) {
    return (
      <div className="flex-1 overflow-y-auto">
        <h1 className="sr-only">{messages.nav.fizrukOverview}</h1>
        <div className="max-w-4xl mx-auto px-5 pt-4 page-tabbar-pad space-y-7">
          <ModuleOverviewSkeleton
            module="fizruk"
            label="Завантаження дашборду"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <h1 className="sr-only">{messages.nav.fizrukOverview}</h1>
      <div className="max-w-4xl mx-auto px-5 pt-4 page-tabbar-pad space-y-7">
        <HeroCard
          state={heroState}
          today={today}
          recoveryRows={heroRecoveryRows}
          recoverByDate={heroRecoverByDate}
          onOpenAtlas={openAtlas}
          onStartToday={handleStartPrimary}
          onStartFresher={() => {
            if (fresherTemplate)
              tryStartPlan(fresherTemplate.picks, fresherTemplate.id);
          }}
          onStartNext={
            restNext && activeProgram && onStartProgramWorkout
              ? () =>
                  onStartProgramWorkout(
                    restNext.session,
                    activeProgram,
                    restNext.slot,
                  )
              : undefined
          }
          onOpenPlan={openPlan}
          onOpenTemplates={openTemplates}
          onOpenPrograms={() => onOpenPrograms?.()}
          {...(onRequestStart ? { onRequestStart } : {})}
        />

        {/* При великому шрифті плаваюча кнопка модуля закривала б рядки нижче,
            тож та сама дія стоїть у потоці сторінки (`FizrukApp`). */}
        {activeWorkoutId && fontScale >= LARGE_TEXT_SCALE && (
          <Button
            variant="solid"
            tone="neutral"
            className="h-auto min-h-11 w-full whitespace-normal py-2"
            onClick={() =>
              onNavigate(buildFizrukPath("workout", activeWorkoutId))
            }
          >
            {messages.fizruk.resumeWorkoutFab}
          </Button>
        )}

        <DashboardFacts
          last={lastWorkout}
          onOpenLast={openLastWorkout}
          streakWeeks={dashboardKpis.streakWeeks}
          weeklyWorkoutsCount={dashboardKpis.weeklyWorkoutsCount}
          pr={prLatest}
        />

        {prPendingInsight && (
          <InsightCard
            id={prPendingInsight.id}
            title={prPendingInsight.title}
            subtitle={prPendingInsight.subtitle}
            onActivate={() => onNavigate("workouts")}
            onAskAi={() =>
              emitHubBus("openChat", {
                message: prPendingInsight.askAiPrompt,
                autoSend: false,
              })
            }
            askAiDisabled={askAiDisabled}
          />
        )}

        {quickTemplateRows.length > 0 && (
          <QuickTemplatesCard
            rows={quickTemplateRows}
            alternative={heroState.kind === "today"}
            onStart={(row) => tryStartPlan([...row.picks], row.id)}
          />
        )}
      </div>

      <Sheet
        open={planConfirmOpen}
        onClose={closePlanConfirm}
        title={PAIN_START_COPY.title}
        panelClassName="fizruk-sheet max-w-md"
        zIndex={100}
        footer={
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="flex-1 h-12 min-h-[44px]"
              onClick={closePlanConfirm}
            >
              {PAIN_START_COPY.cancelLabel}
            </Button>
            <Button
              variant="solid"
              tone="neutral"

              className="flex-1 h-12 min-h-[44px]"
              onClick={() => {
                const picks = pendingPicks ?? [];
                const templateId = pendingTemplateId;
                closePlanConfirm();
                requestWorkoutFromPlan(picks, templateId);
              }}
            >
              {PAIN_START_COPY.confirmLabel}
            </Button>
          </div>
        }
      >
        <p className="text-style-body text-muted leading-relaxed">
          {PAIN_START_COPY.description}
        </p>
      </Sheet>

      <StartConflictSheet
        open={startConflict !== null}
        onClose={() => setStartConflict(null)}
        onResolve={resolveStartConflict}
      />
      {longSessionDialog}
    </div>
  );
}
