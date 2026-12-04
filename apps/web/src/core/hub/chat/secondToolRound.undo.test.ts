import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearUndoStack,
  peekUndoEntry,
  undoStackSize,
} from "../../lib/chatActions/undoStack";

const { showUndoToastMock } = vi.hoisted(() => ({
  showUndoToastMock: vi.fn(),
}));
vi.mock("@shared/lib/ui/undoToast", () => ({
  showUndoToast: showUndoToastMock,
}));
vi.mock("../../observability/analytics", () => ({ trackEvent: vi.fn() }));

import {
  destructiveConfirmItems,
  reportExecutedTools,
} from "./secondToolRound";

const toast = {} as Parameters<typeof reportExecutedTools>[1];
const undoCall = [{ id: "t1", name: "undo_last_action", input: {} }];

beforeEach(() => {
  clearUndoStack();
  showUndoToastMock.mockReset();
});

describe("undo_last_action: гейт підтвердження", () => {
  it("пряме прохання скасувати в першому ході: без діалогу", () => {
    expect(
      destructiveConfirmItems(undoCall, { userMessage: "скасуй останнє" }),
    ).toEqual([]);
  });

  it("повідомлення не про скасування (ін'єкція з чужого тексту): діалог", () => {
    expect(
      destructiveConfirmItems(undoCall, { userMessage: "скільки я витратив" }),
    ).toHaveLength(1);
  });

  it("другий раунд (повідомлення не передається): діалог завжди", () => {
    expect(destructiveConfirmItems(undoCall)).toHaveLength(1);
  });
});

describe("reportExecutedTools: стек дій", () => {
  const result = (name: string, extra: object = {}) => ({
    name,
    result: `${name} зроблено (id:x1)`,
    ok: true,
    latencyMs: 1,
    ...extra,
  });

  it("мутуючі дії лягають у стек, у тому числі без undo; read-інструменти ні", () => {
    reportExecutedTools(
      [
        result("save_note", { undo: vi.fn() }),
        result("log_set"),
        result("list_notes"),
      ],
      toast,
    );
    expect(undoStackSize()).toBe(2);
    expect(peekUndoEntry()).toMatchObject({ tool: "log_set", undo: null });
    expect(showUndoToastMock).toHaveBeenCalledTimes(1);
  });

  it("невдала дія і сам undo_last_action у стек не йдуть", () => {
    reportExecutedTools(
      [result("save_note", { ok: false }), result("undo_last_action")],
      toast,
    );
    expect(undoStackSize()).toBe(0);
  });

  it("тост і стек ділять одноразовість", () => {
    const undo = vi.fn();
    reportExecutedTools([result("save_note", { undo })], toast);
    const onUndo = showUndoToastMock.mock.calls[0]![1].onUndo as () => void;
    onUndo();
    onUndo();
    expect(undo).toHaveBeenCalledTimes(1);
    expect(peekUndoEntry()?.consumed).toBe(true);
  });
});
