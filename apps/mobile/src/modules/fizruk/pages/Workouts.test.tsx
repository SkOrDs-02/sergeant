/**
 * Jest render + behaviour tests for the Fizruk Workouts page.
 *
 * Coverage:
 *  - Home view renders the active-workout hero, catalog quick-link,
 *    and the empty recent-workouts placeholder.
 *  - Pressing "Почати тренування" starts an active workout and routes
 *    to the catalog subview (elapsed timer visible in the hero).
 *  - Tapping "Всі →" from home opens the full journal subview.
 *  - Tapping a catalogue exercise adds it to the active workout.
 *  - Opening the set editor, filling in weight+reps and saving appends
 *    a set to the active item and persists it to MMKV.
 */

import { AccessibilityInfo, Alert } from "react-native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { router } from "expo-router";

import { STORAGE_KEYS } from "@sergeant/shared";

import { _getMMKVInstance } from "@/lib/storage";

import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../lib/sqliteReader";
import * as fizrukWriter from "../lib/sqliteWriter";
import { Workouts } from "./Workouts";

jest.mock("react-native-safe-area-context", () => {
  const RN = jest.requireActual("react-native");
  return {
    SafeAreaView: RN.View,
    SafeAreaProvider: ({ children }: { children: unknown }) => children,
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});

beforeEach(() => {
  _getMMKVInstance().clearAll();
  // Stage 8 PR #057f-tombstone: hooks read workouts from the SQLite
  // warm cache, not MMKV. Reset the cache between tests.
  clearFizrukSqliteCache();
  __setFizrukSqliteCacheForTests({ workouts: [] });
  jest
    .spyOn(AccessibilityInfo, "isReduceMotionEnabled")
    .mockResolvedValue(false);
  jest
    .spyOn(AccessibilityInfo, "addEventListener")
    .mockImplementation(() => ({ remove: () => {} }) as never);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("Fizruk Workouts page (mobile)", () => {
  const template = {
    id: "push-workout",
    name: "План дня",
    exerciseIds: ["bench_press_barbell"],
    groups: [],
    updatedAt: "2026-12-20T13:00:00Z",
    lastUsedAt: null,
  };

  function startTemplate() {
    fireEvent.press(screen.getByTestId("fizruk-workouts-open-templates"));
    fireEvent.press(
      screen.getByTestId("fizruk-workouts-templates-row-push-workout-start"),
    );
  }

  const completedWorkout = {
    id: "completed-workout",
    startedAt: "2026-04-20T10:00:00.000Z",
    endedAt: "2026-04-20T10:30:00.000Z",
    items: [],
    groups: [],
    warmup: null,
    cooldown: null,
    note: "",
  };

  function seedCompletedPointer() {
    _getMMKVInstance().set(
      STORAGE_KEYS.FIZRUK_ACTIVE_WORKOUT,
      completedWorkout.id,
    );
    __setFizrukSqliteCacheForTests({ workouts: [completedWorkout] });
  }

  it("не показує активну панель, якщо збережений покажчик веде на завершене тренування", () => {
    seedCompletedPointer();
    render(<Workouts />);

    expect(screen.queryByTestId("fizruk-workouts-active-finish")).toBeNull();
    expect(screen.getByTestId("fizruk-workouts-active-start")).toBeTruthy();
    expect(screen.getByText("Завершено: 1")).toBeTruthy();
  });

  it("з каталогу додає вправу до нового тренування, зберігаючи завершене", () => {
    seedCompletedPointer();
    const dispatch = jest.spyOn(fizrukWriter, "triggerFizrukDualWrite");
    render(<Workouts />);
    fireEvent.press(screen.getByTestId("fizruk-workouts-open-catalog"));
    fireEvent.changeText(
      screen.getByTestId("fizruk-workouts-catalog-search"),
      "Жим штанги лежачи",
    );
    fireEvent.press(
      screen.getByTestId("fizruk-workouts-catalog-row-bench_press_barbell"),
    );

    const activeId = _getMMKVInstance().getString(
      STORAGE_KEYS.FIZRUK_ACTIVE_WORKOUT,
    );
    expect(activeId).toBeTruthy();
    expect(activeId).not.toBe(completedWorkout.id);
    const saved = dispatch.mock.calls.at(-1)?.[1].workouts;
    expect(
      saved?.find((workout) => workout.id === completedWorkout.id),
    ).toMatchObject({
      endedAt: completedWorkout.endedAt,
      items: [],
    });
    expect(saved?.find((workout) => workout.id === activeId)).toMatchObject({
      endedAt: null,
      items: [expect.objectContaining({ exerciseId: "bench_press_barbell" })],
    });
  });

  it("зберігає покажчик, коли кеш тренувань іще не завантажився", () => {
    clearFizrukSqliteCache();
    _getMMKVInstance().set(
      STORAGE_KEYS.FIZRUK_ACTIVE_WORKOUT,
      "pending-workout",
    );
    render(<Workouts />);

    expect(
      _getMMKVInstance().getString(STORAGE_KEYS.FIZRUK_ACTIVE_WORKOUT),
    ).toBe("pending-workout");
  });

  it("keeps the current session when a template is started during a workout", () => {
    __setFizrukSqliteCacheForTests({ workoutTemplates: [template] });
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    render(<Workouts />);
    fireEvent.press(screen.getByTestId("fizruk-workouts-active-start"));
    const activeId = _getMMKVInstance().getString(
      STORAGE_KEYS.FIZRUK_ACTIVE_WORKOUT,
    );
    fireEvent.press(screen.getByTestId("fizruk-workouts-back"));

    startTemplate();

    expect(
      _getMMKVInstance().getString(STORAGE_KEYS.FIZRUK_ACTIVE_WORKOUT),
    ).toBe(activeId);
    expect(screen.queryByTestId("fizruk-workouts-items")).toBeNull();
    expect(alert).toHaveBeenCalledWith(
      "Тренування вже триває",
      "Заверши поточне тренування, щоб почати нове.",
    );
  });

  it("does not start an empty session from a template whose exercises are unavailable", () => {
    __setFizrukSqliteCacheForTests({
      workoutTemplates: [{ ...template, exerciseIds: ["retired-exercise"] }],
    });
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    render(<Workouts />);

    startTemplate();

    expect(screen.getByTestId("fizruk-workouts-active-start")).toBeTruthy();
    expect(
      _getMMKVInstance().getString(STORAGE_KEYS.FIZRUK_ACTIVE_WORKOUT),
    ).toBeUndefined();
    expect(alert).toHaveBeenCalledWith(
      "У шаблоні немає доступних вправ",
      "Відредагуй шаблон перед стартом.",
    );
  });

  it("starts a template with available exercises and finishes while the rest timer is running", () => {
    __setFizrukSqliteCacheForTests({
      workoutTemplates: [
        {
          ...template,
          exerciseIds: ["retired-exercise", ...template.exerciseIds],
        },
      ],
    });
    render(<Workouts />);
    startTemplate();

    expect(screen.getByTestId("fizruk-workouts-items")).toBeTruthy();
    expect(screen.getAllByTestId(/-add-set$/)).toHaveLength(1);
    fireEvent.press(screen.getByTestId("fizruk-workouts-active-rest-compound"));
    expect(screen.getByLabelText("Скасувати таймер відпочинку")).toBeTruthy();
    fireEvent.press(screen.getByTestId("fizruk-workouts-active-finish"));

    expect(screen.queryByLabelText("Скасувати таймер відпочинку")).toBeNull();
    expect(screen.getByText("Завершено: 1")).toBeTruthy();
    expect(screen.getByTestId("fizruk-workouts-active-start")).toBeTruthy();
  });
  it("renders the home view with start CTA and catalog tile by default", () => {
    render(<Workouts />);

    expect(screen.getByText("Тренування")).toBeTruthy();
    expect(screen.getByText("Останні тренування")).toBeTruthy();
    expect(screen.getByTestId("fizruk-workouts-active")).toBeTruthy();
    expect(screen.getByTestId("fizruk-workouts-active-start")).toBeTruthy();
    expect(screen.getByTestId("fizruk-workouts-open-catalog")).toBeTruthy();
    // Recent-workouts empty-state hint is visible on first load.
    expect(screen.getByTestId("fizruk-workouts-recent")).toBeTruthy();
  });

  it("opens exercise details without starting a session, then starts from an exercise tap", () => {
    const push = jest.spyOn(router, "push").mockImplementation(() => {});
    render(<Workouts />);
    fireEvent.press(screen.getByTestId("fizruk-workouts-open-catalog"));
    fireEvent.changeText(
      screen.getByTestId("fizruk-workouts-catalog-search"),
      "Жим штанги лежачи",
    );
    const row = screen.getByTestId(
      "fizruk-workouts-catalog-row-bench_press_barbell",
    );
    fireEvent(row, "longPress");
    expect(push).toHaveBeenCalledWith({
      pathname: "/fizruk/exercise",
      params: { id: "bench_press_barbell" },
    });
    expect(screen.getByTestId("fizruk-workouts-active-start")).toBeTruthy();

    fireEvent.press(row);
    fireEvent.press(screen.getByTestId("fizruk-workouts-back"));
    expect(screen.getByTestId("fizruk-workouts-active-elapsed")).toBeTruthy();
    expect(screen.getAllByTestId(/-add-set$/)).toHaveLength(1);
  });

  it("starts a new workout when the primary CTA is pressed and jumps to the catalog", () => {
    render(<Workouts />);

    fireEvent.press(screen.getByTestId("fizruk-workouts-active-start"));

    // Elapsed timer takes over the panel.
    expect(screen.getByTestId("fizruk-workouts-active-elapsed")).toBeTruthy();
    expect(screen.getByTestId("fizruk-workouts-active-finish")).toBeTruthy();
    // The catalog subview is now active (search input visible).
    expect(screen.getByTestId("fizruk-workouts-catalog-search")).toBeTruthy();

    // FIZRUK_ACTIVE_WORKOUT is a separate MMKV-backed pointer to
    // the in-flight workout id; not part of #057f-tombstone scope.
    const rawActive = _getMMKVInstance().getString(
      STORAGE_KEYS.FIZRUK_ACTIVE_WORKOUT,
    );
    expect(rawActive).toBeTruthy();
    // Stage 8 PR #057f-tombstone: workouts persistence is now SQLite-
    // only via `triggerFizrukDualWrite`. The hook surface still
    // reflects the new workout in React state, so verify via UI
    // (active hero is on-screen with elapsed timer) instead of MMKV.
    expect(screen.getByTestId("fizruk-workouts-active-elapsed")).toBeTruthy();
  });

  it("opens the journal subview from the 'Всі →' shortcut", () => {
    // Stage 8 PR #057f-tombstone: seed the SQLite cache instead of MMKV.
    __setFizrukSqliteCacheForTests({
      workouts: [
        {
          id: "w_older",
          startedAt: "2026-04-10T12:00:00Z",
          endedAt: "2026-04-10T13:00:00Z",
          items: [],
          groups: [],
          warmup: null,
          cooldown: null,
          note: "",
        },
        {
          id: "w_newer",
          startedAt: "2026-04-20T18:00:00Z",
          endedAt: "2026-04-20T19:00:00Z",
          items: [],
          groups: [],
          warmup: null,
          cooldown: null,
          note: "",
        },
      ],
    });

    render(<Workouts />);

    fireEvent.press(screen.getByTestId("fizruk-workouts-open-journal"));

    expect(
      screen.getByTestId("fizruk-workouts-journal-row-w_older"),
    ).toBeTruthy();
    expect(
      screen.getByTestId("fizruk-workouts-journal-row-w_newer"),
    ).toBeTruthy();
  });

  it("adds the tapped catalogue exercise to the active workout", () => {
    render(<Workouts />);

    fireEvent.press(screen.getByTestId("fizruk-workouts-active-start"));

    // Home → catalog jump happens automatically via handleStart.
    fireEvent.changeText(
      screen.getByTestId("fizruk-workouts-catalog-search"),
      "Жим штанги лежачи",
    );

    const rows = screen.getAllByTestId(/^fizruk-workouts-catalog-row-/);
    expect(rows.length).toBeGreaterThan(0);

    act(() => {
      fireEvent.press(rows[0]!);
    });

    // Stage 8 PR #057f-tombstone: verify via UI rather than MMKV.
    // The active-item card with an `-add-set` button is rendered
    // when an exercise is appended to the active workout.
    fireEvent.press(screen.getByTestId("fizruk-workouts-back"));
    const addSetButtons = screen.getAllByTestId(/-add-set$/);
    expect(addSetButtons.length).toBeGreaterThan(0);
  });

  it("appends a set via the active-set editor", () => {
    render(<Workouts />);

    fireEvent.press(screen.getByTestId("fizruk-workouts-active-start"));

    fireEvent.changeText(
      screen.getByTestId("fizruk-workouts-catalog-search"),
      "Жим штанги лежачи",
    );

    const rows = screen.getAllByTestId(/^fizruk-workouts-catalog-row-/);
    act(() => {
      fireEvent.press(rows[0]!);
    });

    // Navigate back to home to access the active-item cards (they
    // live alongside the hero, not inside the catalog subview).
    fireEvent.press(screen.getByTestId("fizruk-workouts-back"));

    const addSetButtons = screen.getAllByTestId(/-add-set$/);
    expect(addSetButtons.length).toBeGreaterThan(0);
    act(() => {
      fireEvent.press(addSetButtons[0]!);
    });

    fireEvent.changeText(
      screen.getByTestId("fizruk-workouts-set-editor-weight-input"),
      "60",
    );
    fireEvent.changeText(
      screen.getByTestId("fizruk-workouts-set-editor-reps-input"),
      "10",
    );

    act(() => {
      fireEvent.press(screen.getByTestId("fizruk-workouts-set-editor-save"));
    });

    // Stage 8 PR #057f-tombstone: verify via UI — the set editor
    // closes after save, and a `-set-` row representing the appended
    // set is rendered on the active item card.
    expect(screen.queryByTestId("fizruk-workouts-set-editor-save")).toBeNull();
    const setRows = screen.getAllByTestId(/-set-\d+$/);
    expect(setRows.length).toBeGreaterThan(0);
    fireEvent.press(setRows[0]!);
    expect(
      screen.getByTestId("fizruk-workouts-set-editor-reps-input").props.value,
    ).toBe("10");
    fireEvent.changeText(
      screen.getByTestId("fizruk-workouts-set-editor-reps-input"),
      "12",
    );
    fireEvent.press(screen.getByTestId("fizruk-workouts-set-editor-save"));

    const editedRows = screen.getAllByTestId(/-set-\d+$/);
    expect(editedRows).toHaveLength(1);
    fireEvent.press(editedRows[0]!);
    expect(
      screen.getByTestId("fizruk-workouts-set-editor-reps-input").props.value,
    ).toBe("12");
  });

  it("preserves an edited set's completion and type while allowing RPE to be cleared", () => {
    const workoutId = "recorded-workout";
    _getMMKVInstance().set(STORAGE_KEYS.FIZRUK_ACTIVE_WORKOUT, workoutId);
    __setFizrukSqliteCacheForTests({
      workouts: [
        {
          id: workoutId,
          startedAt: new Date().toISOString(),
          endedAt: null,
          items: [
            {
              id: "bench",
              exerciseId: "bench_press_barbell",
              nameUk: "Жим штанги лежачи",
              primaryGroup: "chest",
              musclesPrimary: [],
              musclesSecondary: [],
              type: "strength",
              measure: "weight_reps",
              sets: [
                {
                  weightKg: 60,
                  reps: 8,
                  rpe: 7,
                  done: false,
                  setType: "warmup",
                },
              ],
            },
          ],
          groups: [],
          warmup: null,
          cooldown: null,
          note: "",
        },
      ],
    });
    const dispatch = jest.spyOn(fizrukWriter, "triggerFizrukDualWrite");
    render(<Workouts />);
    fireEvent.press(screen.getByTestId(/-set-0$/));
    const editor = "fizruk-workouts-set-editor";
    fireEvent.changeText(screen.getByTestId(`${editor}-reps-input`), "9");
    fireEvent.press(screen.getByTestId(`${editor}-rpe-none`));
    fireEvent.press(screen.getByTestId(`${editor}-save`));

    const saved =
      dispatch.mock.calls.at(-1)?.[1]?.workouts[0]?.items[0]?.sets?.[0];
    expect(saved).toEqual({
      weightKg: 60,
      reps: 9,
      done: false,
      setType: "warmup",
    });
  });
});
