import { useDeviceDayKey } from "@shared/hooks/useDeviceDayKey";
import { useCallback, useMemo } from "react";
import { useSqliteTickOverlay } from "@shared/hooks/useSqliteTickOverlay";
import {
  ACTIVE_PROGRAM_KEY,
  BUILTIN_PROGRAMS,
  ownProgramRun,
  programWeightChanges,
  PROGRAM_WEEKS_EPOCH,
  resolveProgramDay,
  resolveProgramWeek,
  startProgramRun,
  type ProgramRun,
  type ProgramWeekState,
  type ProgramWeightChange,
  type Workout,
} from "@sergeant/fizruk-domain";
import {
  safeReadStringLS,
  safeRemoveLS,
  safeWriteLS,
} from "@shared/lib/storage/storage";

import {
  isFizrukDualWriteRegistered,
  triggerFizrukDualWrite,
} from "../lib/sqliteWriter/index";
import { extractProgramsSnapshot } from "../lib/fizrukDualWriteState";
import {
  fizrukDualWriteTransition,
  useFizrukIntendedSlice,
} from "../lib/fizrukDualWriteIntent";
import { getCachedFizrukSqliteState } from "../lib/sqliteReader";
import { useFizrukSqliteReadTick } from "../lib/sqliteReadGate";

interface ProgramSelection {
  activeProgramId: string | null;
  run?: ProgramRun | null;
}

const NO_PROGRAM: ProgramSelection = { activeProgramId: null, run: null };

/**
 * Cache-first початковий стан: активна програма береться з теплого
 * SQLite-кешу (`fizruk_programs`). Холодний кеш (перший рендер до бута)
 * падає на застарілий LS-ключ - лише як pre-warm; одноразовий дрен LS ->
 * SQLite робить `drainLegacyActiveProgram` на бут читання.
 */
function loadInitialSelection(): ProgramSelection {
  const cache = getCachedFizrukSqliteState();
  if (cache.refreshedAt !== null) return cache.programs ?? NO_PROGRAM;
  return { activeProgramId: safeReadStringLS(ACTIVE_PROGRAM_KEY) };
}

/** Сесія програми з її слотом у розкладі (П-10: слот пишеться в тренування). */
export interface ProgramSessionRef {
  sessionKey: string;
  name: string;
  slot: number;
}

export interface ProgramRestSession extends ProgramSessionRef {
  daysFromNow: number;
  doneToday: boolean;
}

const NO_WORKOUTS: readonly Workout[] = [];

/** Тиждень активної програми разом із діями над ним (спека, § 3). */
export interface ProgramWeekView extends ProgramWeekState {
  /** Вага перших силових вправ, лише для пройденої програми. */
  readonly changes: readonly ProgramWeightChange[];
  readonly choose: (lighter: boolean) => void;
  readonly restart: () => void;
}

/**
 * `workouts` — журнал для курсора програми (П-10): сьогоднішня й наступна
 * сесія беруться за слотом після останнього повноцінного тренування програми,
 * а не за днем тижня. Без журналу курсор падає на розклад.
 */
export function useTrainingProgram(workouts: readonly Workout[] = NO_WORKOUTS) {
  const dayKey = useDeviceDayKey();
  const sqliteCacheTick = useFizrukSqliteReadTick();
  const intended = useFizrukIntendedSlice<"programs">(sqliteCacheTick);
  const [selection, setSelection] = useSqliteTickOverlay<ProgramSelection>(
    sqliteCacheTick,
    () => {
      const cache = getCachedFizrukSqliteState();
      if (cache.refreshedAt === null) return undefined;
      return cache.programs ?? NO_PROGRAM;
    },
    loadInitialSelection,
  );
  const { activeProgramId } = selection;

  const activeProgram = useMemo(
    () => BUILTIN_PROGRAMS.find((p) => p.id === activeProgramId) || null,
    [activeProgramId],
  );

  const run = activeProgram
    ? ownProgramRun(activeProgram, selection.run)
    : null;

  const persist = useCallback(
    (id: string | null, nextRun: ProgramRun | null) => {
      setSelection({ activeProgramId: id, run: nextRun });
      // Явний вибір користувача витісняє застарілий LS-ключ: інакше
      // «знятий» вибір воскресне з нього при наступному буті. Гість без
      // зареєстрованого dual-write-контексту: тригер нижче - no-op, тож LS
      // лишається єдиним носієм вибору (інакше він жив би лише в стані React).
      if (isFizrukDualWriteRegistered() || id === null) {
        safeRemoveLS(ACTIVE_PROGRAM_KEY);
      } else {
        safeWriteLS(ACTIVE_PROGRAM_KEY, id);
      }
      // SQLite-only запис через dual-write (-> sync_op_outbox). Fire-and-forget;
      // без зареєстрованого контексту тригер - no-op.
      try {
        const transition = fizrukDualWriteTransition(
          "programs",
          intended,
          extractProgramsSnapshot({ activeProgramId: id, run: nextRun }),
        );
        triggerFizrukDualWrite(transition.prev, transition.next);
      } catch {
        /* trigger is fire-and-forget - never propagate */
      }
    },
    [intended, setSelection],
  );

  const activateProgram = useCallback(
    (id: string | null) =>
      id ? persist(id, startProgramRun(id)) : persist(null, null),
    [persist],
  );

  const deactivateProgram = useCallback(() => persist(null, null), [persist]);

  const programDay = useMemo(() => {
    void dayKey;
    return resolveProgramDay(
      activeProgram,
      workouts,
      undefined,
      run?.startedAt,
    );
  }, [activeProgram, workouts, dayKey, run]);

  const programWeek = useMemo((): ProgramWeekView | null => {
    if (!activeProgram) return null;
    const state = resolveProgramWeek(activeProgram, workouts, run);
    if (!state) return null;
    const base = run ?? {
      ...startProgramRun(activeProgram.id),
      startedAt: PROGRAM_WEEKS_EPOCH,
    };
    return {
      ...state,
      changes: state.finished
        ? programWeightChanges(activeProgram, workouts, run?.startedAt)
        : [],
      choose: (lighter) =>
        persist(activeProgram.id, {
          ...base,
          lighterWeeks: { ...base.lighterWeeks, [state.week]: lighter },
        }),
      restart: () =>
        persist(activeProgram.id, startProgramRun(activeProgram.id)),
    };
  }, [activeProgram, workouts, run, persist]);
  // Пройдена програма сесій не пропонує: далі або ще раз, або інша.
  const finished = programWeek?.finished === true;

  const todaySession = useMemo((): ProgramSessionRef | null => {
    const t = programDay.today;
    return t && !finished
      ? {
          sessionKey: t.schedule.sessionKey,
          name: t.schedule.name,
          slot: t.slot,
        }
      : null;
  }, [programDay, finished]);

  const restSession = useMemo((): ProgramRestSession | null => {
    const r = programDay.rest;
    return r && !finished
      ? {
          sessionKey: r.schedule.sessionKey,
          name: r.schedule.name,
          slot: r.slot,
          daysFromNow: r.daysFromNow,
          doneToday: r.doneToday,
        }
      : null;
  }, [programDay, finished]);

  return {
    programs: BUILTIN_PROGRAMS,
    activeProgramId,
    activeProgram,
    todaySession,
    restSession,
    programWeek,
    activateProgram,
    deactivateProgram,
  };
}
