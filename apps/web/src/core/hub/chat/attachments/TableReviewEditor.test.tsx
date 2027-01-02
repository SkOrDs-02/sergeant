/** @vitest-environment jsdom */
/** Status: Active. Regression coverage for reviewing an imported workout table. */
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../../../../modules/fizruk/lib/sqliteReader";
import type {
  AttachmentCardPatch,
  AttachmentCardState,
} from "./attachmentTypes";
import { buildTableRecord } from "./tableAttachment";
import TableReviewEditor from "./TableReviewEditor";

beforeEach(() => {
  clearFizrukSqliteCache();
  __setFizrukSqliteCacheForTests({});
});

it("preserves weight and exercise choices when changing the table unit and back", () => {
  const record = buildTableRecord(
    {
      source: "strong",
      header: [],
      rows: [
        ["2026-12-01 18:00:00", "Bench Press (Barbell)", "2.5", "5"],
        ["2026-12-03 18:00:00", "Bench Press (Barbell)", "22.5", "8"],
      ],
      mapping: {
        columns: {
          date: 0,
          exercise: 1,
          weight: 2,
          reps: 3,
          setOrder: null,
          workoutName: null,
          duration: null,
          distance: null,
          seconds: null,
          rpe: null,
        },
        weightUnit: "kg",
        distanceUnit: "m",
        dateOrder: "ymd",
        durationUnit: "text",
      },
    },
    0,
  );
  const onChange = vi.fn<(patch: AttachmentCardPatch) => void>();
  function Editor() {
    const [card, setCard] = useState<AttachmentCardState>({
      record,
      state: "pending",
      reviewed: true,
      options: { weightUnit: "kg" },
    });
    return (
      <TableReviewEditor
        card={card}
        onChange={(patch) => {
          onChange(patch);
          setCard((previous) => ({ ...previous, ...patch }));
        }}
      />
    );
  }
  render(<Editor />);
  const unit = screen.getByRole("combobox", { name: "Вага в таблиці" });
  const exercise = screen.getByRole("combobox", {
    name: "Вправа для «Bench Press (Barbell)»",
  });
  expect(unit).toHaveValue("kg");
  expect(exercise).toHaveValue("bench_press_barbell");

  fireEvent.change(unit, { target: { value: "lb" } });
  expect(unit).toHaveValue("lb");
  fireEvent.change(exercise, { target: { value: "squat_barbell" } });
  fireEvent.change(unit, { target: { value: "kg" } });

  expect(unit).toHaveValue("kg");
  expect(exercise).toHaveValue("squat_barbell");
  const updated = onChange.mock.lastCall?.[0].record;
  if (updated?.kind !== "workout_table" || !updated.data)
    throw new Error("Expected a reviewed workout table");
  expect(updated.data.workouts.map((w) => w.exercises[0]?.catalogId)).toEqual([
    "squat_barbell",
    "squat_barbell",
  ]);
  expect(updated.data.workouts[0]?.exercises[0]?.sets[0]?.weight).toBeCloseTo(
    2.5,
    8,
  );
  expect(updated.data.workouts[1]?.exercises[0]?.sets[0]?.weight).toBeCloseTo(
    22.5,
    8,
  );

  fireEvent.change(exercise, { target: { value: "__new__" } });
  expect(exercise).toHaveValue("__new__");
  expect(onChange.mock.lastCall?.[0].record).toMatchObject({
    data: {
      workouts: [
        { exercises: [{ catalogId: "__new__", matchConfidence: 1 }] },
        { exercises: [{ catalogId: "__new__", matchConfidence: 1 }] },
      ],
    },
  });

  fireEvent.change(exercise, { target: { value: "" } });
  expect(exercise).toHaveValue("");
  expect(onChange.mock.lastCall?.[0].record).toMatchObject({
    data: {
      workouts: [
        { exercises: [{ catalogId: null, matchConfidence: 0 }] },
        { exercises: [{ catalogId: null, matchConfidence: 0 }] },
      ],
    },
  });
});
