import { restoreWorkoutDetached } from "../lib/restoreWorkoutDetached";
import { useCallback, useMemo, useRef, useLayoutEffect } from "react";
import { withMeasureMirror } from "@sergeant/fizruk-domain/domain";
import type { ItemPatch } from "../lib/restoreDeletedSet";
import type { WorkoutPatch } from "../lib/sessionItemOps";
import { useSqliteTickOverlay } from "@shared/hooks/useSqliteTickOverlay";
import type {
  ChecklistItem,
  Workout,
  WorkoutGroup,
  WorkoutItem,
  WorkoutProgramRef,
} from "@sergeant/fizruk-domain/domain";
import {
  triggerFizrukDualWrite,
  afterFizrukWrites,
  getFizrukWriteOwner,
} from "../lib/sqliteWriter/index";
import {
  EMPTY_FIZRUK_DUAL_WRITE_STATE,
  extractWorkoutSnapshots,
  peekFizrukDualWriteState,
} from "../lib/fizrukDualWriteState";
import { getCachedFizrukSqliteState } from "../lib/sqliteReader";
import { hasFizrukReadBootSettled } from "./useFizrukSqliteReadBoot";
import { useFizrukSqliteReadTick } from "../lib/sqliteReadGate";
import {
  clearPendingRetroEnd,
  takePendingRetroEnd,
} from "../lib/pendingRetroEnd";

/**
 * Window event fired when persisting workouts fails. Kept for backwards
 * compatibility with the `<StorageErrorBanner>` listener — Stage 8 PR
 * #057f-tombstone makes SQLite the only sink, so this event is now
 * dispatched only when the dual-write context is unavailable (typically
 * pre-auth) and we have no place to persist mutations to.
 */
export const FIZRUK_WORKOUTS_STORAGE_ERROR = "fizruk-workouts-storage-error";

function uid(prefix = "id") {
  // F19: use crypto.randomUUID() — collision-resistant unlike Math.random()-based suffixes.
  // Prefix is preserved for human-readable debugging of IDs in LS / SQLite dumps.
  return `${prefix}_${crypto.randomUUID()}`;
}

const DEFAULT_WARMUP_ITEMS = [
  { label: "Загальна розминка (5-10 хв легкого кардіо)" },
  {
    label: "Суглобова розминка (шия, плечі, лікті, запʼястки, стегна, коліна)",
  },
  { label: "Специфічна розминка до тренування (легкі підходи)" },
];

const DEFAULT_COOLDOWN_ITEMS = [
  { label: "Статична розтяжка опрацьованих мʼязів (2-3 хв)" },
  { label: "Дихальні вправи / заспокоєння пульсу" },
  { label: "Пінний ролик або масаж (за потреби)" },
];

/** Build a default warmup checklist with generated IDs. */
export function makeDefaultWarmup(): ChecklistItem[] {
  return DEFAULT_WARMUP_ITEMS.map((x) => ({
    id: uid("wm"),
    ...x,
    done: false,
  }));
}

/** Build a default cooldown checklist with generated IDs. */
export function makeDefaultCooldown(): ChecklistItem[] {
  return DEFAULT_COOLDOWN_ITEMS.map((x) => ({
    id: uid("cd"),
    ...x,
    done: false,
  }));
}

/** Сповіщення живе довше за хук. Для повернення вправи чи підходу
 * читаємо стан власника після попередніх записів, включно з видаленням. */
function persistUndoAfterUnmount(
  owner: string,
  apply: (prev: Workout[]) => Workout[] | null,
) {
  void afterFizrukWrites(() => {
    if (owner !== getFizrukWriteOwner()) return;
    const state = peekFizrukDualWriteState();
    if (!state) return;
    const workouts = apply(getCachedFizrukSqliteState().workouts);
    if (!workouts) return;
    triggerFizrukDualWrite(state, {
      ...state,
      workouts: extractWorkoutSnapshots(workouts),
    });
  });
}

/**
 * Hook for managing the list of workout sessions.
 *
 * Stage 8 PR #057f-tombstone: state is initialised from the SQLite
 * warm cache (empty `[]` until `useFizrukSqliteReadBoot` finishes)
 * and re-overlaid whenever the cache ticks. Mutations call
 * `triggerFizrukDualWrite` directly (no LS round-trip).
 */
export function useWorkouts() {
  const sqliteCacheTick = useFizrukSqliteReadTick();
  // Список і готовність мають відповідати одному сповіщенню. Між записом
  // кешу й сповіщенням сторонній рендер ще бачить попередній список.
  const [{ workouts, loaded }, setSnapshot] = useSqliteTickOverlay<{
    workouts: Workout[];
    loaded: boolean;
  }>(
    sqliteCacheTick,
    () => {
      const cache = getCachedFizrukSqliteState();
      return cache.refreshedAt === null
        ? undefined
        : { workouts: cache.workouts, loaded: true };
    },
    () => {
      const cache = getCachedFizrukSqliteState();
      return { workouts: cache.workouts, loaded: cache.refreshedAt !== null };
    },
  );

  /**
   * Persist an updated workouts array. Stage 8 PR #057f-tombstone: the
   * SQLite-backed dual-write pipeline is the only sink — LS writes are
   * gone. Pre-auth (no dual-write context) the call is a silent no-op
   * on the persistence side, but the React state still updates so the
   * pending UI reflects the change until the boot wires up the
   * context.
   */

  const persist = useCallback(
    (nextOrUpdater: Workout[] | ((prev: Workout[]) => Workout[])) => {
      setSnapshot((previous) => {
        const next =
          typeof nextOrUpdater === "function"
            ? nextOrUpdater(previous.workouts)
            : nextOrUpdater;

        // Визначаємо видалення відносно того самого списку, який редагував
        // користувач. Кеш може вже містити наступну порцію синхронізації.
        const cached =
          peekFizrukDualWriteState() ?? EMPTY_FIZRUK_DUAL_WRITE_STATE;
        try {
          triggerFizrukDualWrite(
            { ...cached, workouts: extractWorkoutSnapshots(previous.workouts) },
            { ...cached, workouts: extractWorkoutSnapshots(next) },
          );
        } catch (err) {
          // The trigger is fire-and-forget — it should never throw, but
          // surface unexpected sync failures via the existing banner so
          // the user knows the change did not persist.
          try {
            window.dispatchEvent(
              new CustomEvent(FIZRUK_WORKOUTS_STORAGE_ERROR, {
                detail: {
                  message:
                    err instanceof Error
                      ? err.message
                      : "не вдалося зберегти сесію",
                },
              }),
            );
          } catch {
            /* dispatchEvent can throw in exotic embeddings — ignore */
          }
        }

        return { ...previous, workouts: next };
      });
    },
    [setSnapshot],
  );

  /**
   * `init.programRef` — слот програми, з якого стартує тренування (П-10):
   * пишеться в рядок одразу, тим самим записом, що й нове тренування.
   */
  const createWorkout = useCallback(
    (init?: { programRef?: WorkoutProgramRef }): Workout => {
      const w: Workout = {
        id: uid("w"),
        // eslint-disable-next-line no-restricted-syntax -- UTC-anchored wall-clock instant для startedAt (не Kyiv-межа доби)
        startedAt: new Date().toISOString(),
        endedAt: null,
        items: [],
        groups: [],
        warmup: null,
        cooldown: null,
        note: "",
        ...(init?.programRef ? { programRef: init.programRef } : {}),
      };
      persist((prev: Workout[]) => [w, ...prev]);
      return w;
    },
    [persist],
  );

  /**
   * `startedAt` із форми — для «внести проведене заняття»: сесія жива, просто
   * почалась не зараз. `endedAt` тут лишається необовʼязковим і в ретро-шляху
   * НЕ передається: введений кінець чекає у `pendingRetroEnd` до кроку
   * «Завершити», інакше тренування одразу стало б read-only підсумком.
   */
  const createWorkoutWithTimes = useCallback(
    ({
      startedAt,
      endedAt = null,
    }: {
      startedAt: string;
      endedAt?: string | null;
    }): Workout => {
      const w: Workout = {
        id: uid("w"),
        // eslint-disable-next-line no-restricted-syntax -- UTC-anchored wall-clock instant для startedAt (не Kyiv-межа доби)
        startedAt: startedAt || new Date().toISOString(),
        endedAt,
        items: [],
        groups: [],
        warmup: null,
        cooldown: null,
        note: "",
      };
      persist((prev: Workout[]) => [w, ...prev]);
      return w;
    },
    [persist],
  );

  const endWorkout = useCallback(
    (id: string): Workout | null => {
      // Ретро-сесія («Внести проведене заняття») заклала свій кінець ще у
      // формі — беремо його замість «зараз». Гасіння всередині `take`, тож
      // повторне завершення того самого id вже піде звичайним шляхом.
      // eslint-disable-next-line no-restricted-syntax -- UTC-anchored wall-clock instant для endedAt (не Kyiv-межа доби)
      const nowIso = takePendingRetroEnd(id) ?? new Date().toISOString();
      let ended: Workout | null = null;
      persist((prev: Workout[]) =>
        prev.map((w: Workout): Workout => {
          if (w.id !== id) return w;
          if (w.endedAt) {
            ended = w;
            return w;
          }
          ended = { ...w, endedAt: nowIso };
          return ended;
        }),
      );
      return ended;
    },
    [persist],
  );

  const detached = useRef(false);
  useLayoutEffect(() => {
    detached.current = false;
    return () => {
      detached.current = true;
    };
  }, []);

  const updateWorkout = useCallback(
    (id: string, patch: WorkoutPatch) => {
      const apply = (prev: Workout[]) =>
        prev.map((w: Workout) => {
          if (w.id !== id) return w;
          const edit = typeof patch === "function" ? patch(w) : patch;
          return edit ? { ...w, ...edit } : w;
        });
      if (!detached.current) {
        persist(apply);
        return;
      }
      // Після виходу на хаб дозволено лише повернення видаленої або заміненої вправи.
      if (
        typeof patch !== "function" ||
        !("restoreItemOwner" in patch) ||
        typeof patch.restoreItemOwner !== "string"
      )
        return;
      persistUndoAfterUnmount(patch.restoreItemOwner, (previous) => {
        const next = apply(previous);
        return next.every((workout, i) => workout === previous[i])
          ? null
          : next;
      });
    },
    [persist],
  );

  const deleteWorkout = useCallback(
    (id: string) => {
      // Ретро викинули, не завершивши — інакше його мітка дочекалась би
      // наступного тренування й тихо переписала б тому чужий `endedAt`.
      clearPendingRetroEnd(id);
      persist((prev: Workout[]) => prev.filter((w: Workout) => w.id !== id));
    },
    [persist],
  );

  const restoreWorkout = useCallback(
    (workout: Workout) => {
      if (!workout?.id) return;
      if (detached.current) return restoreWorkoutDetached(workout);
      persist((prev: Workout[]) => {
        if (prev.some((w: Workout) => w.id === workout.id)) return prev;
        const next = [...prev, workout];
        next.sort((a: Workout, b: Workout) => {
          const at = Date.parse(a?.startedAt || "") || 0;
          const bt = Date.parse(b?.startedAt || "") || 0;
          return at - bt;
        });
        return next;
      });
    },
    [persist],
  );

  const addItem = useCallback(
    (workoutId: string, item: Partial<WorkoutItem>): string => {
      const itemId = item.id || uid("i");
      persist((prev: Workout[]) =>
        prev.map((w: Workout): Workout => {
          if (w.id !== workoutId) return w;
          return {
            ...w,
            items: [
              ...(w.items || []),
              withMeasureMirror({ id: itemId, ...item } as WorkoutItem),
            ],
          };
        }),
      );
      return itemId;
    },
    [persist],
  );

  const updateItem = useCallback(
    (workoutId: string, itemId: string, patch: ItemPatch) => {
      let changed = false;
      const apply = (prev: Workout[]) =>
        prev.map((w: Workout): Workout => {
          if (w.id !== workoutId) return w;
          return {
            ...w,
            items: (w.items || []).map((i: WorkoutItem) => {
              if (i.id !== itemId) return i;
              const edit = typeof patch === "function" ? patch(i) : patch;
              // Дзеркало типу виміру (`withMeasureMirror`): похідний `type`
              // і суми секунд / метрів зарахованих підходів на вправі, щоб
              // старий клієнт і калорії бачили правдиву суму.
              if (!edit) return i;
              changed = true;
              return withMeasureMirror({ ...i, ...edit });
            }),
          };
        });
      if (!detached.current) {
        persist(apply);
        return;
      }
      // Після виходу на хаб setSnapshot уже не запускає запис.
      if (typeof patch !== "function" || !patch.owner) return;
      persistUndoAfterUnmount(patch.owner, (previous) => {
        const next = apply(previous);
        return changed ? next : null;
      });
    },
    [persist],
  );
  const removeItem = useCallback(
    (workoutId: string, itemId: string) => {
      persist((prev: Workout[]) =>
        prev.map((w: Workout): Workout => {
          if (w.id !== workoutId) return w;
          const newGroups = (w.groups || [])
            .map((g: WorkoutGroup) => ({
              ...g,
              itemIds: (g.itemIds || []).filter((id: string) => id !== itemId),
            }))
            .filter((g: WorkoutGroup) => (g.itemIds || []).length >= 2);
          return {
            ...w,
            items: (w.items || []).filter((i: WorkoutItem) => i.id !== itemId),
            groups: newGroups,
          };
        }),
      );
    },
    [persist],
  );

  /** Workouts sorted by `startedAt` descending (most recent first). */
  const sorted = useMemo(() => {
    return [...workouts].sort((a, b) =>
      (b.startedAt || "").localeCompare(a.startedAt || ""),
    );
  }, [workouts]);

  return {
    workouts: sorted,
    loaded,
    readFailed: !loaded && hasFizrukReadBootSettled(),
    createWorkout,
    createWorkoutWithTimes,
    updateWorkout,
    deleteWorkout,
    restoreWorkout,
    endWorkout,
    addItem,
    updateItem,
    removeItem,
  };
}
