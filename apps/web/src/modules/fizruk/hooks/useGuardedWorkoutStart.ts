// Status: Active. Повторна перевірка позначок болю та активної сесії перед стартом.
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
import type { InjurySiteId } from "@sergeant/fizruk-domain/data";
import {
  isApplyingInjuries,
  subscribeInjuryPull,
} from "../../../core/syncEngine/injuryPullState";
import type { useRecovery } from "./useRecovery";

interface GuardContext<T> {
  rec: ReturnType<typeof useRecovery>;
  getPicks: (
    start: T,
  ) => readonly Parameters<typeof recoveryConflictsForExercise>[0][] | null;
  execute: (start: T) => void;
  requestWorkoutStart: (resume: () => void) => void;
  conflictingWorkout: Workout | null;
}

export function useGuardedWorkoutStart<T>(context: GuardContext<T>) {
  const latest = useRef(context);
  const [riskyStartConfirm, setRiskyStartConfirm] = useState<T | null>(null);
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

  const request = useCallback((start: T) => {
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
        rec,
        getPicks,
        execute,
        requestWorkoutStart,
        conflictingWorkout,
      } = latest.current;
      const picks = getPicks(start);
      if (!picks) return;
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
        setRiskyStartConfirm(() => start);
        return;
      }
      if (conflictingWorkout && conflictingWorkout.id !== resolvedId) {
        requestWorkoutStart(() => proceed(blocked, conflictingWorkout.id));
        return;
      }
      execute(start);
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
    request,
    applying,
  };
}
