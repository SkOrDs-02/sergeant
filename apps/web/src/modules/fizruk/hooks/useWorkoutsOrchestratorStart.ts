// Status: Active. Старт шаблону та повтор тренування після діалогів.
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  recoveryConflictsForExercise,
  type Workout,
} from "@sergeant/fizruk-domain";
import type {
  RawExerciseDef,
  InjurySiteId,
} from "@sergeant/fizruk-domain/data";
import type { useToast } from "@shared/hooks/useToast";
import {
  isApplyingInjuries,
  subscribeInjuryPull,
} from "../../../core/syncEngine/injuryPullState";
import type { useRecovery } from "./useRecovery";
import type { WorkoutTemplate } from "./useWorkoutTemplates";

type Start = WorkoutTemplate | { repeat: Workout };
interface Context {
  exercises: readonly RawExerciseDef[];
  rec: ReturnType<typeof useRecovery>;
  executeTemplateStart: (template: WorkoutTemplate) => void;
  executeRepeat: (workout: Workout) => void;
  requestWorkoutStart: (start: () => void) => void;
  conflictingWorkout: Workout | null;
  toast: ReturnType<typeof useToast>;
}

export function useWorkoutsOrchestratorStart(context: Context) {
  const latest = useRef(context);
  const [riskyStartConfirm, setRiskyStartConfirm] = useState<Start | null>(
    null,
  );
  const confirm = useRef<(() => void) | null>(null);
  const deferred = useRef<(() => void) | null>(null);
  const applying = useSyncExternalStore(
    subscribeInjuryPull,
    isApplyingInjuries,
    isApplyingInjuries,
  );
  useLayoutEffect(() => {
    latest.current = context;
    if (!applying && deferred.current) {
      const resume = deferred.current;
      deferred.current = null;
      resume();
    }
  }, [context, applying]);

  const request = useCallback((start: Start) => {
    const proceed = (
      confirmed: ReadonlySet<InjurySiteId> | null,
      resolvedId: string | null,
    ): void => {
      // Застосування позначок може завершитися пізніше за відповідь pull.
      if (isApplyingInjuries()) {
        deferred.current = () => proceed(confirmed, resolvedId);
        return;
      }
      const {
        exercises,
        rec,
        executeTemplateStart,
        executeRepeat,
        requestWorkoutStart,
        conflictingWorkout,
        toast,
      } = latest.current;
      const picks =
        "exerciseIds" in start
          ? (start.exerciseIds || [])
              .map((id) => exercises.find((e) => e.id === id))
              .filter((e): e is RawExerciseDef => Boolean(e))
          : start.repeat.items || [];
      if ("exerciseIds" in start && !picks.length) {
        toast.warning("У шаблоні немає вправ з каталогу. Додай їх у шаблон.");
        return;
      }
      const blocked = new Set<InjurySiteId>();
      let risky = false;
      for (const item of picks) {
        const { injury } = recoveryConflictsForExercise(
          item,
          rec.by,
          rec.injurySites,
        );
        if (!injury.blocked) continue;
        risky = true;
        for (const site of [
          ...(injury.viaMuscles ?? []),
          ...(injury.viaZones ?? []),
        ])
          blocked.add(site);
      }
      if (
        risky &&
        (!confirmed || [...blocked].some((site) => !confirmed.has(site)))
      ) {
        confirm.current = () => proceed(blocked, resolvedId);
        setRiskyStartConfirm(start);
        return;
      }
      if (conflictingWorkout && conflictingWorkout.id !== resolvedId) {
        requestWorkoutStart(() => proceed(blocked, conflictingWorkout.id));
        return;
      }
      if ("exerciseIds" in start) executeTemplateStart(start);
      else executeRepeat(start.repeat);
    };
    proceed(null, null);
  }, []);

  return {
    riskyStartConfirm,
    setRiskyStartConfirm,
    handleRiskyStartConfirm: () => {
      if (!riskyStartConfirm) return;
      setRiskyStartConfirm(null);
      const resume = confirm.current;
      confirm.current = null;
      resume?.();
    },
    startWorkoutFromTemplate: useCallback(
      (template: WorkoutTemplate) => request(template),
      [request],
    ),
    repeatWorkout: useCallback(
      (repeat: Workout) => request({ repeat }),
      [request],
    ),
  };
}
