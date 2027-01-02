/** Status: Active. Пакет змін Рутини, повтор та відновлення через SQLite. */
import {
  defaultRoutineState,
  type RoutineState,
} from "@sergeant/routine-domain";
import { describe, expect, it } from "vitest";

import {
  clearSqliteCompletionsCache,
  clearSqliteRoutineStateCache,
  refreshSqliteCompletions,
  refreshSqliteRoutineState,
} from "../../sqliteReader.js";
import { applyRoutineDualWriteOps } from "../adapter.js";
import { diffRoutineDualWriteOps } from "../diff.js";
import { createTestSqlite } from "./testSqlite.js";

const D1 = "2027-01-01";
const D2 = "2027-01-02";
const D3 = "2027-01-03";
const D4 = "2027-01-04";
const D5 = "2027-01-05";
const D6 = "2027-01-06";
const USER = "routine-batch-user";
const skipped = { reason: "sick", at: "2027-01-02T08:00:00.000Z" } as const;

function batch() {
  const empty = defaultRoutineState();
  const before: RoutineState = {
    ...empty,
    habits: [
      { id: "z", name: "Вода", recurrence: "daily" },
      { id: "a", name: "Прогулянка", recurrence: "daily" },
    ],
    habitOrder: ["z", "a"],
    completions: { z: [D3, D2], a: [D1] },
    completionNotes: { [`z__${D3}`]: "Завтра", [`z__${D2}`]: "Після кави" },
    skips: { a: { [D3]: skipped, [D2]: skipped } },
    counts: { z: { [D2]: 2 }, a: { [D1]: 1 } },
  };
  const after: RoutineState = {
    ...before,
    habitOrder: ["a", "z"],
    completions: { z: [D4, D1], a: [D4, D1] },
    completionNotes: { [`z__${D4}`]: "На роботі", [`z__${D1}`]: "Удома" },
    skips: { a: { [D6]: { ...skipped, note: "Подорож" }, [D5]: skipped } },
    counts: { a: { [D4]: 3, [D1]: 1 } },
  };
  return { empty, before, after };
}

describe("пакет SQLite-diff Рутини", () => {
  it("впорядковує відмітки, нотатки, пропуски й лічильники незалежно від порядку входу", () => {
    const { before, after } = batch();
    const variants: [RoutineState, RoutineState][] = [
      [before, after],
      [
        {
          ...before,
          completions: { a: [D1], z: [D2, D3] },
          completionNotes: {
            [`z__${D2}`]: "Після кави",
            [`z__${D3}`]: "Завтра",
          },
          skips: { a: { [D2]: skipped, [D3]: skipped } },
        },
        {
          ...after,
          completions: { a: [D1, D4], z: [D1, D4] },
          completionNotes: { [`z__${D1}`]: "Удома", [`z__${D4}`]: "На роботі" },
          skips: {
            a: { [D5]: skipped, [D6]: { ...skipped, note: "Подорож" } },
          },
        },
      ],
    ];

    for (const [previous, next] of variants) {
      expect(diffRoutineDualWriteOps(previous, next)).toEqual([
        {
          kind: "completion-add",
          habitId: "a",
          habitName: "Прогулянка",
          dateKey: D4,
        },
        {
          kind: "completion-add",
          habitId: "z",
          habitName: "Вода",
          dateKey: D1,
        },
        {
          kind: "completion-add",
          habitId: "z",
          habitName: "Вода",
          dateKey: D4,
        },
        { kind: "completion-remove", habitId: "z", dateKey: D2 },
        { kind: "completion-remove", habitId: "z", dateKey: D3 },
        {
          kind: "completion-event-append",
          habitId: "a",
          dateKey: D4,
          state: "done",
        },
        {
          kind: "completion-event-append",
          habitId: "z",
          dateKey: D1,
          state: "done",
        },
        {
          kind: "completion-event-append",
          habitId: "z",
          dateKey: D2,
          state: "undone",
        },
        {
          kind: "completion-event-append",
          habitId: "z",
          dateKey: D3,
          state: "undone",
        },
        {
          kind: "completion-event-append",
          habitId: "z",
          dateKey: D4,
          state: "done",
        },
        { kind: "habit-order-set", orderedIds: ["a", "z"] },
        { kind: "completion-note-upsert", noteKey: `z__${D1}`, note: "Удома" },
        {
          kind: "completion-note-upsert",
          noteKey: `z__${D4}`,
          note: "На роботі",
        },
        { kind: "completion-note-delete", noteKey: `z__${D2}` },
        { kind: "completion-note-delete", noteKey: `z__${D3}` },
        {
          kind: "habit-skip-upsert",
          skipKey: `a__${D5}`,
          ...skipped,
          note: "",
        },
        {
          kind: "habit-skip-upsert",
          skipKey: `a__${D6}`,
          ...skipped,
          note: "Подорож",
        },
        { kind: "habit-skip-delete", skipKey: `a__${D2}` },
        { kind: "habit-skip-delete", skipKey: `a__${D3}` },
        { kind: "habit-count-upsert", habitId: "a", dateKey: D4, count: 3 },
        { kind: "habit-count-delete", habitId: "z", dateKey: D2 },
      ]);
    }
  });

  it("публікує перейменування у стабільному порядку за ID звички", () => {
    const { before } = batch();
    const renamed = before.habits.map((habit) => ({
      ...habit,
      name: `${habit.name} щодня`,
    }));
    const expected = [
      {
        kind: "habit-rename",
        habitId: "a",
        prevName: "Прогулянка",
        nextName: "Прогулянка щодня",
      },
      {
        kind: "habit-rename",
        habitId: "z",
        prevName: "Вода",
        nextName: "Вода щодня",
      },
    ];

    for (const habits of [renamed, [...renamed].reverse()]) {
      const ops = diffRoutineDualWriteOps(before, { ...before, habits });
      expect(ops.filter((op) => op.kind === "habit-rename")).toEqual(expected);
    }
  });

  it("читає старий знімок без секцій відміток, порядку, нотаток і пропусків", () => {
    const { empty } = batch();
    const legacySnapshot: unknown = {
      schemaVersion: empty.schemaVersion,
      prefs: empty.prefs,
      tags: [],
      categories: [],
      habits: [],
    };
    const legacy = legacySnapshot as RoutineState;
    const changed: RoutineState = {
      ...empty,
      habitOrder: ["a"],
      completionNotes: { [`a__${D1}`]: "Запис" },
      skips: { a: { [D2]: skipped } },
      counts: { a: { [D1]: 2 } },
    };

    expect(diffRoutineDualWriteOps(legacy, changed)).toEqual([
      { kind: "habit-order-set", orderedIds: ["a"] },
      { kind: "completion-note-upsert", noteKey: `a__${D1}`, note: "Запис" },
      { kind: "habit-skip-upsert", skipKey: `a__${D2}`, ...skipped, note: "" },
      { kind: "habit-count-upsert", habitId: "a", dateKey: D1, count: 2 },
    ]);
    expect(diffRoutineDualWriteOps(changed, legacy)).toEqual([
      { kind: "habit-order-set", orderedIds: [] },
      { kind: "completion-note-delete", noteKey: `a__${D1}` },
      { kind: "habit-skip-delete", skipKey: `a__${D2}` },
      { kind: "habit-count-delete", habitId: "a", dateKey: D1 },
    ]);
  });

  it("пропускає запис без ідентичності та згортає дублікати дня", () => {
    const { before } = batch();
    const empty = { ...before, completions: {} };
    const damaged = { ...before, completions: { "": [D1], a: [D4, "", D4] } };
    expect(diffRoutineDualWriteOps(empty, damaged)).toEqual([
      {
        kind: "completion-add",
        habitId: "a",
        habitName: "Прогулянка",
        dateKey: D4,
      },
      {
        kind: "completion-event-append",
        habitId: "a",
        dateKey: D4,
        state: "done",
      },
    ]);
    expect(diffRoutineDualWriteOps(damaged, empty)).toEqual([
      { kind: "completion-remove", habitId: "a", dateKey: D4 },
      {
        kind: "completion-event-append",
        habitId: "a",
        dateKey: D4,
        state: "undone",
      },
    ]);
  });

  it("переживає повтор пакета і повертає початковий стан при зворотному diff у SQLite", async () => {
    const { empty, before, after } = batch();
    const db = await createTestSqlite();
    const apply = async (
      previous: RoutineState,
      next: RoutineState,
      clientTs: string,
    ) => {
      const ops = diffRoutineDualWriteOps(previous, next);
      const result = await applyRoutineDualWriteOps(db.client, ops, {
        userId: USER,
        clientTs,
      });
      expect(result).toMatchObject({ errored: 0 });
    };
    const read = async () => {
      const { habitOrder, completionNotes, skips, counts } =
        await refreshSqliteRoutineState(db.client, USER);
      const { completions } = await refreshSqliteCompletions(db.client, USER);
      return { habitOrder, completionNotes, skips, counts, completions };
    };
    const events = () =>
      db.client.all(
        "SELECT habit_id, date_key, state FROM routine_completion_events ORDER BY rowid",
        [],
      );

    try {
      await apply(empty, before, "2027-01-06T08:00:00.000Z");
      const initial = await read();
      expect(initial).toMatchObject({
        completions: { a: [D1], z: [D2, D3] },
        counts: before.counts,
      });
      await apply(before, after, "2027-01-06T08:01:00.000Z");
      const changed = await read();
      expect(changed).toEqual({
        habitOrder: ["a", "z"],
        completionNotes: { [`z__${D1}`]: "Удома", [`z__${D4}`]: "На роботі" },
        skips: {
          a: {
            [D5]: skipped,
            [D6]: { ...skipped, note: "Подорож" },
          },
        },
        counts: { a: { [D1]: 1, [D4]: 3 } },
        completions: { a: [D1, D4], z: [D1, D4] },
      });
      const originalJournal = await events();
      expect(originalJournal).toHaveLength(8);

      await apply(before, after, "2027-01-06T08:01:00.000Z");
      expect(await read()).toEqual(changed);
      expect(await events()).toEqual(originalJournal);

      await apply(after, before, "2027-01-06T08:02:00.000Z");
      expect(await read()).toEqual(initial);
      expect(await events()).toHaveLength(13);
    } finally {
      clearSqliteRoutineStateCache();
      clearSqliteCompletionsCache();
      db.close();
    }
  });
});
