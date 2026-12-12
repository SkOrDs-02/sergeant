import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CachedInjury } from "../../../../modules/fizruk/lib/sqliteReader";

vi.mock("./shared", () => ({
  readFizrukInjuries: vi.fn(),
  persistFizrukInjuries: vi.fn(),
}));

import { persistFizrukInjuries, readFizrukInjuries } from "./shared";
import { markInjury, resolveInjurySite } from "./injuries";
import type { ChatActionUndoableResult } from "../types";

const read = vi.mocked(readFizrukInjuries);
const persist = vi.mocked(persistFizrukInjuries);

const knee: CachedInjury = {
  id: "inj_1",
  site: "knee",
  startedAt: "2026-12-01T10:00:00.000Z",
  clearedAt: null,
  note: "",
};

const run = (input: Record<string, unknown>) =>
  markInjury({ name: "mark_injury", input } as never);

beforeEach(() => {
  vi.clearAllMocks();
  read.mockReturnValue([]);
});

describe("resolveInjurySite", () => {
  it("розпізнає id і українську назву", () => {
    expect(resolveInjurySite("knee")).toBe("knee");
    expect(resolveInjurySite("коліно")).toBe("knee");
    expect(resolveInjurySite("")).toBeNull();
    expect(resolveInjurySite("нічогонезнаю")).toBeNull();
  });
});

describe("markInjury", () => {
  it("mark додає активну позначку, undo її прибирає", () => {
    const out = run({
      action: "mark",
      site: "коліно",
    }) as ChatActionUndoableResult;
    const saved = persist.mock.calls[0]![0] as CachedInjury[];
    expect(saved[0]).toMatchObject({ site: "knee", clearedAt: null });
    read.mockReturnValue(saved);
    out.undo?.();
    expect(persist.mock.calls[1]![0]).toEqual([]);
  });

  it("повторна позначка зони не дублюється", () => {
    read.mockReturnValue([knee]);
    expect(run({ action: "mark", site: "knee" })).toContain("уже позначена");
    expect(persist).not.toHaveBeenCalled();
  });

  it("clear ставить clearedAt і не видаляє рядок", () => {
    read.mockReturnValue([knee]);
    const out = run({
      action: "clear",
      injury_id: "inj_1",
    }) as ChatActionUndoableResult;
    const saved = persist.mock.calls[0]![0] as CachedInjury[];
    expect(saved).toHaveLength(1);
    expect(saved[0]!.clearedAt).not.toBeNull();
    expect(out.result).toContain("знято");
  });

  it("clear за зоною", () => {
    read.mockReturnValue([knee]);
    expect(typeof run({ action: "clear", site: "коліно" })).toBe("object");
  });

  it("чесні відмови", () => {
    expect(run({ action: "clear", injury_id: "nope" })).toContain("Не знайшов");
    expect(run({ action: "mark" })).toContain("Потрібна зона");
    expect(run({ action: "mark", site: "xyz" })).toContain("Не впізнав");
    expect(run({ action: "wat" })).toContain("mark");
    expect(persist).not.toHaveBeenCalled();
  });
});
