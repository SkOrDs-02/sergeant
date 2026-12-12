import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  UNDO_STACK_MAX_AGE_MS,
  UNDO_STACK_MAX_DEPTH,
  clearUndoStack,
  pushUndoEntry,
  runEntryUndo,
  undoStackSize,
} from "../undoStack";
import { undoLastAction } from "./undoHandlers";

function text(out: ReturnType<typeof undoLastAction>): string {
  return typeof out === "string" ? out : out.result;
}

beforeEach(() => {
  clearUndoStack();
});

describe("undo_last_action", () => {
  it("порожній стек: чесна відповідь, нічого не відкочено", () => {
    expect(text(undoLastAction())).toMatch(/Скасовувати нічого/);
  });

  it("знімає верхній запис, викликає його undo і називає дію", () => {
    const first = vi.fn();
    const second = vi.fn();
    pushUndoEntry({
      tool: "save_note",
      summary: "Нотатку збережено",
      undo: first,
    });
    pushUndoEntry({
      tool: "log_water",
      summary: "Додано 250 мл води",
      undo: second,
    });
    expect(text(undoLastAction())).toBe("Скасовано: Додано 250 мл води.");
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(undoStackSize()).toBe(1);
  });

  it("остання дія без відкату: називає її і не чіпає попередню", () => {
    const prev = vi.fn();
    pushUndoEntry({
      tool: "save_note",
      summary: "Нотатку збережено",
      undo: prev,
    });
    pushUndoEntry({ tool: "log_set", summary: "Підхід записано", undo: null });
    const out = text(undoLastAction());
    expect(out).toMatch(/не має автоматичного відкату: Підхід записано/);
    expect(out).toMatch(/вручну/);
    expect(prev).not.toHaveBeenCalled();
  });

  it("застарілий запис: не відкочує, чистить стек", () => {
    const undo = vi.fn();
    pushUndoEntry(
      { tool: "save_note", summary: "Нотатку збережено", undo },
      Date.now() - UNDO_STACK_MAX_AGE_MS - 1000,
    );
    expect(text(undoLastAction())).toMatch(/застаріла/);
    expect(undo).not.toHaveBeenCalled();
    expect(undoStackSize()).toBe(0);
  });

  it("одноразовість: відкат тостом вже спожив запис, інструмент його не повторює", () => {
    const undo = vi.fn();
    const prev = vi.fn();
    pushUndoEntry({ tool: "save_note", summary: "Нотатка A", undo: prev });
    const entry = pushUndoEntry({
      tool: "save_note",
      summary: "Нотатка B",
      undo,
    });
    expect(runEntryUndo(entry)).toBe(true);
    expect(runEntryUndo(entry)).toBe(false);
    expect(text(undoLastAction())).toMatch(/вже скасована: Нотатка B/);
    expect(undo).toHaveBeenCalledTimes(1);
    expect(prev).not.toHaveBeenCalled();
  });

  it("undo кинув: повідомляє, запис не споживається повторно мовчки", () => {
    const entry = pushUndoEntry({
      tool: "save_note",
      summary: "Нотатку збережено",
      undo: () => {
        throw new Error("boom");
      },
    });
    expect(text(undoLastAction())).toMatch(/Не вдалося скасувати/);
    expect(entry.consumed).toBe(false);
  });

  it("глибина стека обмежена", () => {
    for (let i = 0; i < UNDO_STACK_MAX_DEPTH + 5; i++) {
      pushUndoEntry({ tool: "save_note", summary: `n${i}`, undo: null });
    }
    expect(undoStackSize()).toBe(UNDO_STACK_MAX_DEPTH);
  });
});
