// Status: Active. Старт із шаблону та повтор тренування.
import { useCallback } from "react";
import type { Workout } from "@sergeant/fizruk-domain";
import type { RawExerciseDef } from "@sergeant/fizruk-domain/data";
import { useGuardedWorkoutStart } from "./useGuardedWorkoutStart";
import type { useToast } from "@shared/hooks/useToast";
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
  const {
    request,
    riskyStartConfirm,
    setRiskyStartConfirm,
    handleRiskyStartConfirm,
  } = useGuardedWorkoutStart<Start>({
    rec: context.rec,
    conflictingWorkout: context.conflictingWorkout,
    requestWorkoutStart: context.requestWorkoutStart,
    getPicks(start) {
      if (!("exerciseIds" in start)) return start.repeat.items || [];
      const picks = (start.exerciseIds || [])
        .map((id) => context.exercises.find((e) => e.id === id))
        .filter((e): e is RawExerciseDef => Boolean(e));
      if (!picks.length) {
        context.toast.warning(
          "У шаблоні немає вправ з каталогу. Додай їх у шаблон.",
        );
        return null;
      }
      return picks;
    },
    execute(start) {
      if ("exerciseIds" in start) context.executeTemplateStart(start);
      else context.executeRepeat(start.repeat);
    },
  });
  return {
    riskyStartConfirm,
    setRiskyStartConfirm,
    handleRiskyStartConfirm,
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
