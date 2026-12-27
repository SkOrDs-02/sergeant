// @vitest-environment jsdom
/** Status: Active. Повернення вправи й підходу з тоста після виходу на хаб. */
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { Workout } from "@sergeant/fizruk-domain";
import {
  createTestSqlite,
  type TestSqliteHandle,
} from "../lib/sqliteWriter/__tests__/testSqlite";
import {
  afterFizrukWrites,
  registerFizrukDualWriteContext,
  dualWriteFizrukState,
} from "../lib/sqliteWriter/index";
import {
  EMPTY_FIZRUK_DUAL_WRITE_STATE as empty,
  extractWorkoutSnapshots,
} from "../lib/fizrukDualWriteState";
import {
  clearFizrukSqliteCache,
  getCachedFizrukSqliteState,
} from "../lib/sqliteReader";
import { restoreDeletedSet } from "../lib/restoreDeletedSet";
import type { ReactNode } from "react";
import { ToastProvider, useToast } from "@shared/hooks/useToast";
import { RestTimerProvider } from "../context/RestTimerProvider";
import { useWorkoutsOrchestrator } from "./useWorkoutsOrchestrator";
import { useSessionItemEditing } from "./useSessionItemEditing";
import { useWorkouts } from "./useWorkouts";

let db: TestSqliteHandle;
let teardown: () => void;
let owner: string;
const sets = [
  { weightKg: 40, reps: 8, done: true },
  { weightKg: 55, reps: 4, done: true },
];
const workout: Workout = {
  id: "w1",
  startedAt: "2026-12-25T10:00:00Z",
  endedAt: "2026-12-25T11:00:00Z",
  items: [
    {
      id: "i1",
      exerciseId: "bench",
      nameUk: "Жим",
      primaryGroup: "chest",
      musclesPrimary: ["chest"],
      musclesSecondary: [],
      type: "strength",
      sets,
    },
  ],
  groups: [],
  warmup: null,
  cooldown: null,
  note: "",
};
const current = () => getCachedFizrukSqliteState().workouts[0]?.items[0];
beforeEach(async () => {
  db = await createTestSqlite();
  owner = "user-a";
  let tick = 0;
  teardown = registerFizrukDualWriteContext({
    getMigrationClient: async () => db.client,
    getUserId: () => owner,
    getNow: () => new Date(1800000000000 + tick++).toISOString(),
  });
  await dualWriteFizrukState(empty, {
    ...empty,
    workouts: extractWorkoutSnapshots([workout]),
  });
  expect(current()?.sets).toHaveLength(2);
});
afterEach(() => {
  teardown();
  clearFizrukSqliteCache();
  db.close();
});
function removeAndLeave() {
  const { result, unmount } = renderHook(() => useWorkouts());
  const { updateItem } = result.current;
  const restore = restoreDeletedSet(current(), sets);
  act(() => updateItem("w1", "i1", { sets: sets.slice(0, 1) }));
  unmount();
  return () => updateItem("w1", "i1", restore);
}
it.each([true, false])(
  "повертає підхід після виходу, очікування кешу %s",
  async (wait) => {
    const undo = removeAndLeave();
    if (wait) await waitFor(() => expect(current()?.sets).toHaveLength(1));
    undo();
    await waitFor(() =>
      expect(
        db.db
          .prepare(
            "SELECT op FROM sync_op_outbox WHERE table_name='fizruk_workout_sets' AND json_extract(row,'$.id')='i1:s1' ORDER BY id",
          )
          .all(),
      ).toEqual([{ op: "insert" }, { op: "delete" }, { op: "insert" }]),
    );
    expect(current()?.sets).toMatchObject(sets);
  },
);

it.each(["owner", "removed", "replaced", "noItem"] as const)(
  "ігнорує неактуальний тост (%s)",
  async (reason) => {
    const undo = removeAndLeave();
    await waitFor(() => expect(current()?.sets).toHaveLength(1));
    if (reason === "owner") owner = "user-b";
    else {
      const next =
        reason === "removed"
          ? []
          : [
              {
                ...workout,
                items:
                  reason === "noItem"
                    ? []
                    : [
                        {
                          ...workout.items[0]!,
                          exerciseId: "other",
                          sets: sets.slice(0, 1),
                        },
                      ],
              },
            ];
      await dualWriteFizrukState(
        { ...empty, workouts: extractWorkoutSnapshots([workout]) },
        { ...empty, workouts: extractWorkoutSnapshots(next) },
      );
    }
    const rows = () =>
      db.db.prepare("SELECT id FROM sync_op_outbox ORDER BY id").all();
    const before = rows();
    undo();
    await afterFizrukWrites(() => {});
    expect(rows()).toEqual(before);
  },
);

function removeExerciseAndLeave() {
  const { result, unmount } = renderHook(
    () => ({ app: useWorkoutsOrchestrator(), toast: useToast() }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <ToastProvider>
          <RestTimerProvider>{children}</RestTimerProvider>
        </ToastProvider>
      ),
    },
  );
  act(() => result.current.app.removeItemWithUndo("w1", "i1"));
  const undo = result.current.toast.toasts.at(-1)?.action?.onClick;
  if (!undo) throw new Error("Немає дії повернення вправи");
  unmount();
  return undo;
}

it.each([true, false])(
  "повертає вправу з підходами на хабі, очікування кешу %s",
  async (wait) => {
    const undo = removeExerciseAndLeave();
    if (wait) await waitFor(() => expect(current()).toBeUndefined());
    undo();
    await waitFor(() =>
      expect(
        db.db
          .prepare(
            "SELECT op FROM sync_op_outbox WHERE table_name='fizruk_workout_items' AND json_extract(row,'$.id')='i1' ORDER BY id",
          )
          .all(),
      ).toEqual([{ op: "insert" }, { op: "delete" }, { op: "insert" }]),
    );
    expect(current()?.sets).toMatchObject(sets);
  },
);
it.each(["owner", "deleted", "reopened", "alreadyRestored"] as const)(
  "не повертає вправу за застарілою дією (%s)",
  async (reason) => {
    const undo = removeExerciseAndLeave();
    await afterFizrukWrites(() => {});
    expect(current()).toBeUndefined();
    const previous = { ...workout, items: [] };
    if (reason === "owner") owner = "other";
    else {
      const next =
        reason === "deleted"
          ? []
          : reason === "reopened"
            ? [{ ...previous, endedAt: null }]
            : [workout];
      await dualWriteFizrukState(
        { ...empty, workouts: extractWorkoutSnapshots([previous]) },
        { ...empty, workouts: extractWorkoutSnapshots(next) },
      );
    }
    const rows = () =>
      db.db.prepare("SELECT id FROM sync_op_outbox ORDER BY id").all();
    const before = rows();
    undo();
    await afterFizrukWrites(() => {});
    expect(rows()).toEqual(before);
  },
);

it("повертає вправу, зберігаючи новий запис та примітку", async () => {
  const undo = removeExerciseAndLeave();
  await afterFizrukWrites(() => {});
  const other = { ...workout.items[0]!, id: "i2", exerciseId: "squat" };
  await dualWriteFizrukState(
    {
      ...empty,
      workouts: extractWorkoutSnapshots([{ ...workout, items: [] }]),
    },
    {
      ...empty,
      workouts: extractWorkoutSnapshots([
        { ...workout, note: "Нова", items: [other] },
      ]),
    },
  );
  undo();
  await waitFor(() =>
    expect(getCachedFizrukSqliteState().workouts[0]).toMatchObject({
      note: "Нова",
      items: [
        { id: "i1", sets },
        { id: "i2", exerciseId: "squat" },
      ],
    }),
  );
});

async function replaceAndLeave() {
  const active = { ...workout, endedAt: null };
  await dualWriteFizrukState(
    { ...empty, workouts: extractWorkoutSnapshots([workout]) },
    { ...empty, workouts: extractWorkoutSnapshots([active]) },
  );
  const { result, unmount } = renderHook(
    () => {
      const { updateWorkout } = useWorkouts();
      return {
        editing: useSessionItemEditing({
          workoutId: active.id,
          items: active.items,
          endedAt: null,
          recBy: {},
          injurySites: new Set(),
          updateWorkout,
        }),
        toast: useToast(),
      };
    },
    { wrapper: ToastProvider },
  );
  act(() =>
    result.current.editing.replaceItem("i1", {
      id: "fly",
      name: { uk: "Розведення" },
      primaryGroup: "chest",
      muscles: { primary: ["pec"], secondary: [] },
    }),
  );
  const undo = result.current.toast.toasts.at(-1)?.action?.onClick;
  if (!undo) throw new Error("Немає дії скасування заміни");
  unmount();
  return undo;
}

it.each([true, false])(
  "скасовує заміну з хаба, очікування кешу %s",
  async (wait) => {
    const undo = await replaceAndLeave();
    if (wait) await waitFor(() => expect(current()?.exerciseId).toBe("fly"));
    undo();
    await afterFizrukWrites(() => {});
    await waitFor(() => expect(current()?.exerciseId).toBe("bench"));
    expect(current()?.sets).toMatchObject(sets);
  },
);
it.each(["owner", "ended", "replaced"] as const)(
  "не скасовує застарілу заміну (%s)",
  async (reason) => {
    const undo = await replaceAndLeave();
    await waitFor(() => expect(current()?.exerciseId).toBe("fly"));
    const previous = getCachedFizrukSqliteState().workouts[0]!;
    if (reason === "owner") owner = "other";
    else {
      const next =
        reason === "ended"
          ? { ...previous, endedAt: workout.endedAt }
          : {
              ...previous,
              items: [{ ...previous.items[0]!, exerciseId: "squat" }],
            };
      await dualWriteFizrukState(
        { ...empty, workouts: extractWorkoutSnapshots([previous]) },
        { ...empty, workouts: extractWorkoutSnapshots([next]) },
      );
    }
    const rows = () =>
      db.db.prepare("SELECT id FROM sync_op_outbox ORDER BY id").all();
    const before = rows();
    undo();
    await afterFizrukWrites(() => {});
    expect(rows()).toEqual(before);
  },
);
