import { clearUndoStack, pushUndoEntry } from "../undoStack";
import { undoLastAction } from "../crossActions/undoHandlers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CachedInjury } from "../../../../modules/fizruk/lib/sqliteReader";

vi.mock("./shared", () => ({
  readFizrukInjuries: vi.fn(),
  persistFizrukInjuries: vi.fn(),
}));

import { persistFizrukInjuries, readFizrukInjuries } from "./shared";
import { markInjury, resolveInjurySite } from "./injuries";
import type { ChatActionUndoableResult } from "../types";
import { buildActionCard } from "../../hubChatActionCards";
import { stripTechnicalIds } from "../../chatDisplayText";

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

describe("resolveInjurySite: сторона тіла й побутові назви", () => {
  it.each([
    ["knee_l", "knee"],
    ["knee-right", "knee"],
    ["left_knee", "knee"],
    ["ліве коліно", "knee"],
    ["Коліно (праве)", "knee"],
    ["біль у лівому коліні", "knee"],
    ["обидва коліна", "knee"],
    ["плече", "shoulder"],
    ["праве плече", "shoulder"],
    ["shoulder_r", "shoulder"],
    ["lower_back", "lower-back"],
    ["spine_lumbar", "spine-lumbar"],
    ["зап'ястя", "wrist"],
    ["передпліччя", "forearm"],
  ])("%s → %s", (raw, id) => {
    expect(resolveInjurySite(raw)).toBe(id);
  });

  it("сама сторона, невідома чи неоднозначна зона не вгадується", () => {
    expect(resolveInjurySite("ліве")).toBeNull();
    expect(resolveInjurySite("ліва нога")).toBeNull();
    expect(resolveInjurySite("плече і коліно")).toBeNull();
  });
});

describe("markInjury", () => {
  it("зона з боком від моделі («knee_l») записується, сторона не губиться", () => {
    run({ action: "mark", site: "knee_l", note: "Болить ліве коліно" });
    run({ action: "mark", site: "knee_l" });
    const notes = persist.mock.calls.map((c) => (c[0] as CachedInjury[])[0]);
    expect(notes[0]).toMatchObject({
      site: "knee",
      note: "Болить ліве коліно",
    });
    expect(notes[1]).toMatchObject({ site: "knee", note: "Лівий бік" });
  });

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

  it("невпізнана зона на картці це невдача, а не «Травму оновлено»", () => {
    expect(
      stripTechnicalIds(run({ action: "mark", site: "tail_l" }) as string),
    ).toBe("Не впізнав зону, травму не записано.");
    const result = run({ action: "mark", site: "хвіст" }) as string;
    expect(stripTechnicalIds(result)).toBe(
      "Не впізнав зону «хвіст», травму не записано.",
    );
    expect(
      buildActionCard({ name: "mark_injury", input: {}, result }),
    ).toMatchObject({
      status: "failed",
      title: "Травму оновлено, не вийшло",
      summary: "Не впізнав зону «хвіст», травму не записано.",
    });
  });
});

describe("Бік травми у чаті", () => {
  it("зберігає бік разом з уточненням", () => {
    run({ action: "mark", site: "knee_l", note: "Після бігу" });
    expect(persist.mock.calls[0]?.[0]?.[0]).toMatchObject({
      note: "Лівий бік. Після бігу",
    });
  });
  it.each([
    "Лівий бік",
    "Лівий бік. Після бігу",
    "Болить ліве коліно",
    "Обидва боки",
  ])("не знімає позначку %s за запитом про праве коліно", (note) => {
    read.mockReturnValue([{ ...knee, note }]);
    const result = run({ action: "clear", site: "knee_r" });
    expect(persist).not.toHaveBeenCalled();
    expect(result).toContain("Не знайшов");
  });
  it("знімає позначку з тим самим боком", () => {
    read.mockReturnValue([{ ...knee, note: "Лівий бік. Після бігу" }]);
    run({ action: "clear", site: "ліве коліно" });
    expect(persist).toHaveBeenCalledOnce();
  });
  it("не знімає праве плече за запитом про ліве навіть із id", () => {
    read.mockReturnValue([{ ...knee, site: "shoulder", note: "Правий бік" }]);
    const result = run({
      action: "clear",
      injury_id: knee.id,
      site: "ліве плече",
    });
    expect(persist).not.toHaveBeenCalled();
    expect(
      buildActionCard({
        name: "mark_injury",
        input: {},
        result: String(result),
      }),
    ).toMatchObject({ status: "failed" });
  });
});

describe("Безпечне зняття позначки", () => {
  it.each(["праве плече", "коліно і плече", "невідома зона"])(
    "id коліна і зона %s не узгоджені",
    (site) => {
      read.mockReturnValue([knee]);
      const result = run({ action: "clear", site, injury_id: knee.id });
      expect(persist).not.toHaveBeenCalled();
      expect(result).toContain("Не знайшов");
    },
  );
  it("узгоджені id й зона дозволяють зняти позначку", () => {
    read.mockReturnValue([knee]);
    run({ action: "clear", site: "коліно", injury_id: knee.id });
    expect(persist).toHaveBeenCalledOnce();
  });
  it.each(["ліве і праве коліно", "праве та ліве коліно"])(
    "зберігає обидва боки для %s",
    (site) => {
      run({ action: "mark", site });
      expect(persist.mock.calls[0]?.[0]?.[0]?.note).toBe("Обидва боки");
    },
  );
});

describe("Скасування після змін у Фізруку", () => {
  it("не видаляє відредаговану позначку", () => {
    const out = run({
      action: "mark",
      site: "knee",
    }) as ChatActionUndoableResult;
    const saved = persist.mock.calls[0]![0][0]!;
    read.mockReturnValue([{ ...saved, note: "Уточнення з іншого пристрою" }]);
    expect(() => out.undo?.()).toThrow();
    expect(persist).toHaveBeenCalledOnce();
  });
  it.each(["нова позначка", "новіше зняття", "видалено"])(
    "не відновлює застарілий стан: %s",
    (mode) => {
      read.mockReturnValue([knee]);
      const out = run({
        action: "clear",
        site: "knee",
      }) as ChatActionUndoableResult;
      const saved = persist.mock.calls[0]![0][0]!;
      read.mockReturnValue(
        mode === "нова позначка"
          ? [saved, { ...knee, id: "new" }]
          : mode === "видалено"
            ? []
            : [{ ...saved, clearedAt: "2030-01-01T10:00:00.000Z" }],
      );
      expect(() => out.undo?.()).toThrow();
      expect(persist).toHaveBeenCalledOnce();
    },
  );
  it("скасовує своє зняття, зберігає пізнішу нотатку й іншу зону", () => {
    read.mockReturnValue([knee]);
    const out = run({
      action: "clear",
      site: "knee",
    }) as ChatActionUndoableResult;
    const saved = persist.mock.calls[0]![0][0]!;
    const other = { ...knee, id: "new", site: "shoulder" };
    read.mockReturnValue([{ ...saved, note: "Змінено" }, other]);
    out.undo?.();
    expect(persist).toHaveBeenLastCalledWith([
      { ...knee, note: "Змінено" },
      other,
    ]);
  });
});

it("застаріле скасування у стеку дає картку відмови без підказок моделі", () => {
  clearUndoStack();
  try {
    const out = run({
      action: "mark",
      site: "knee_l",
    }) as ChatActionUndoableResult;
    const saved = persist.mock.calls[0]![0][0]!;
    read.mockReturnValue([{ ...saved, note: "Новий запис" }]);
    const previous = vi.fn();
    pushUndoEntry({
      tool: "save_note",
      summary: "Нотатку збережено",
      undo: previous,
    });
    pushUndoEntry({
      tool: "mark_injury",
      summary: "Травму оновлено",
      undo: out.undo ?? null,
    });
    const response = undoLastAction();
    const result = typeof response === "string" ? response : response.result;
    const card = buildActionCard({
      name: "undo_last_action",
      input: {},
      result,
    });
    expect(persist).toHaveBeenCalledOnce();
    expect(previous).not.toHaveBeenCalled();
    expect(card).toMatchObject({
      status: "failed",
      title: "Скасування, не вийшло",
    });
    expect(card?.summary).not.toContain("Скажи людині");
  } finally {
    clearUndoStack();
  }
});

it.each([
  ["ліве коліно", "після бігу", "knee", "Лівий бік. після бігу"],
  ["праве плече", "", "shoulder", "Правий бік"],
  ["обидва коліна", "", "knee", "Обидва боки"],
])("зберігає зону і бік з живого запиту %s", (site, note, zone, expected) => {
  run({ action: "mark", site, note });
  expect(persist).toHaveBeenCalledOnce();
  expect(persist.mock.calls[0]?.[0]).toMatchObject([
    { site: zone, note: expected },
  ]);
});

it.each([
  "праве коліно, ліве не чіпай",
  "ліве коліно а не праве",
  "ліве коліно,не праве",
  "left knee, not right",
  "ліве коліно, праве — ні.",
])("не трактує заперечення як згоду на обидва боки: %s", (site) => {
  read.mockReturnValue([{ ...knee, note: "Обидва боки" }]);
  run({ action: "clear", site });
  expect(persist).not.toHaveBeenCalled();
  read.mockReturnValue([]);
  run({ action: "mark", site });
  expect(persist).not.toHaveBeenCalled();
});
