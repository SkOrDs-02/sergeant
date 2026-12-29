import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AttachmentCardRecord } from "@sergeant/shared";

const executeMock = vi.hoisted(() => vi.fn());
vi.mock("../../lib/hubChatActions", () => ({ executeActions: executeMock }));

import { clearUndoStack, pushUndoEntry } from "../../lib/chatActions/undoStack";
import type { AttachmentCardState } from "./attachments/attachmentTypes";
import {
  executeTurn,
  isPendingExpired,
  isUndoTargetChanged,
  mergePending,
  readPendingActions,
} from "./pendingActions";

const card = (
  kind: AttachmentCardRecord["kind"],
  data: unknown,
  state: AttachmentCardState["state"] = "pending",
): AttachmentCardState => ({
  record: { id: "r", kind, data } as unknown as AttachmentCardRecord,
  state,
  reviewed: false,
});

const workout = (state?: AttachmentCardState["state"]) =>
  card(
    "workout",
    {
      date: "2026-12-28",
      exercises: [
        {
          nameSource: "Barbell Bench Press",
          catalogId: "bench_press_barbell",
          sets: [],
        },
      ],
    },
    state,
  );

const call = (name: string, input: Record<string, unknown>, id = "t1") => ({
  id,
  name,
  input,
});
const logBench = (date?: string) =>
  call("log_workout", {
    ...(date ? { date } : {}),
    exercises: [{ name: "Жим штанги лежачи", reps: 5 }],
  });

beforeEach(() => {
  clearUndoStack();
  executeMock.mockReset();
  executeMock.mockImplementation((calls: Array<{ name: string }>) =>
    Promise.resolve(
      calls.map((c) => ({
        name: c.name,
        result: `ok:${c.name}`,
        ok: true,
        latencyMs: 1,
      })),
    ),
  );
});

describe("executeTurn", () => {
  it("без файлу виконує все одразу", async () => {
    const turn = await executeTurn([logBench()], null);
    expect(turn.pending).toBeNull();
    expect(turn.calls).toHaveLength(1);
  });

  it("з файлом читання виконується, запис чекає, відповідь є на кожен виклик", async () => {
    const turn = await executeTurn(
      [
        call("mark_injury", { action: "mark", site: "knee" }, "a"),
        call("query_workouts", {}, "b"),
      ],
      [],
    );
    expect(executeMock).toHaveBeenCalledTimes(1);
    expect(turn.calls.map((c) => c.name)).toEqual(["query_workouts"]);
    expect(turn.pending?.calls.map((c) => c.name)).toEqual(["mark_injury"]);
    expect(turn.toolResults.map((r) => r.tool_use_id)).toEqual(["a", "b"]);
    expect(turn.toolResults[0]?.content).toMatch(/^Ще не виконано/);
    expect(turn.toolResults[1]?.content).toBe("ok:query_workouts");
  });

  it("тренування з картки не чекає другої згоди й не виконується", async () => {
    for (const c of [
      logBench("2026-12-28"),
      logBench(),
      call("log_set", { exercise_name: "Barbell bench press", reps: 5 }),
    ]) {
      const turn = await executeTurn([c], [workout()]);
      expect(turn.pending).toBeNull();
      expect(turn.toolResults[0]?.content).toMatch(/^Не записано/);
    }
    const saved = await executeTurn(
      [logBench("2026-12-28")],
      [workout("saved")],
    );
    expect(saved.toolResults[0]?.content).toMatch(/^Уже записано/);
    expect(executeMock).not.toHaveBeenCalled();
  });

  it("після запису картки тренування без дати це сьогоднішнє, а не з картки", async () => {
    const turn = await executeTurn([logBench()], [workout("saved")]);
    expect(turn.pending?.calls).toHaveLength(1);
  });

  it("таблиця: тренування її дня вдруге не пишеться, інші дні чекають згоди", async () => {
    const table = card("workout_table", {
      workouts: [
        {
          date: "2026-12-20",
          exercises: [
            {
              nameSource: "Жим лежа",
              catalogId: "bench_press_barbell",
              sets: [],
            },
          ],
        },
      ],
    });
    const same = await executeTurn([logBench("2026-12-20")], [table]);
    expect(same.toolResults[0]?.content).toMatch(/^Не записано/);
    for (const c of [logBench("2026-12-21"), logBench()])
      expect((await executeTurn([c], [table])).pending).not.toBeNull();
  });

  it("інший день, інша вправа чи відхилена картка: звичайний запит згоди", async () => {
    const other = call("log_workout", {
      exercises: [{ name: "Біг", distance_m: 5000 }],
    });
    for (const [c, cards] of [
      [logBench("2026-12-27"), [workout()]],
      [other, [workout()]],
      [logBench(), [workout("dismissed")]],
    ] as const) {
      expect((await executeTurn([c], cards)).pending).not.toBeNull();
    }
  });

  it("дії обох раундів ходу лишаються на одній картці", async () => {
    const water = call("log_water", { amount_ml: 200 }, "a");
    const injury = call("mark_injury", { action: "mark", site: "knee" }, "b");
    const first = (await executeTurn([water], [])).pending;
    const second = (await executeTurn([injury], [])).pending;
    const both = mergePending(first, second);
    expect(both?.calls.map((c) => c.id)).toEqual(["a", "b"]);
    expect(both?.items.map((i) => i.name)).toEqual([
      "log_water",
      "mark_injury",
    ]);
    expect(mergePending(first, null)).toBe(first);
    expect(mergePending(null, second)).toBe(second);
  });

  it("чек і страва з картки теж не дублюються", async () => {
    const receipt = card("receipt", { totalKopiykas: 45_050 });
    const meal = card("meal", { dishName: "Борщ" });
    const turn = await executeTurn(
      [
        call("create_transaction", { amount: 450.5 }, "a"),
        call("log_meal", { name: "борщ" }, "b"),
        call("create_transaction", { amount: 60 }, "c"),
      ],
      [receipt, meal],
    );
    expect(turn.pending?.calls.map((c) => c.id)).toEqual(["c"]);
  });
});

describe("опис дії на картці", () => {
  it.each([
    [
      { action: "mark", site: "knee", note: "болить після присідань" },
      "позначити: Коліно, нотатка «болить після присідань»",
    ],
    [{ action: "clear", injury_id: "i1" }, "зняти позначку"],
  ])("травма %j", async (input, summary) => {
    const { pending } = await executeTurn([call("mark_injury", input)], []);
    expect(pending?.items[0]?.summary).toBe(summary);
  });
});

describe("збережена картка згоди", () => {
  const pending = async (name: string, input = {}) =>
    (await executeTurn([call(name, input)], [])).pending!;

  it("переживає серіалізацію, а невідомий інструмент не читається", async () => {
    const p = await pending("mark_injury", { action: "mark", site: "knee" });
    expect(readPendingActions(JSON.parse(JSON.stringify(p)))).toEqual(p);
    expect(
      readPendingActions({ ...p, calls: [call("drop_everything", {})] }),
    ).toBeNull();
  });

  it("діє лише того дня, коли попросили", async () => {
    const p = await pending("log_water", { amount_ml: 200 });
    expect(isPendingExpired(p)).toBe(false);
    expect(isPendingExpired(p, Date.now() + 86_400_000)).toBe(true);
  });

  it("«скасуй» не відкочує іншу дію, що стала останньою", async () => {
    pushUndoEntry({ tool: "log_water", summary: "Вода 200", undo: () => {} });
    const p = await pending("undo_last_action");
    expect(isUndoTargetChanged(p)).toBe(false);
    // Той самий текст, але вже інша дія.
    pushUndoEntry(
      { tool: "log_water", summary: "Вода 200", undo: () => {} },
      Date.now() + 1000,
    );
    expect(isUndoTargetChanged(p)).toBe(true);
  });
});
