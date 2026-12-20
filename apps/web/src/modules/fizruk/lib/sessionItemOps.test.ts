import { describe, expect, it } from "vitest";
import type { WorkoutGroup, WorkoutItem } from "@sergeant/fizruk-domain";
import {
  hasCountedProgress,
  moveBlockedReason,
  moveSessionItem,
  replaceSessionItem,
  restoreRemovedItem,
} from "./sessionItemOps";

const mk = (id: string): WorkoutItem =>
  ({
    id,
    exerciseId: `ex-${id}`,
    nameUk: id,
    type: "strength",
    primaryGroup: "chest",
    musclesPrimary: ["pec"],
    musclesSecondary: [],
    sets: [{ weightKg: 50, reps: 5 }],
  }) as WorkoutItem;

const grp = (id: string, itemIds: string[]): WorkoutGroup => ({
  id,
  type: "superset",
  itemIds,
  restSec: 60,
});
const ids = (r: { items: WorkoutItem[] }) => r.items.map((x) => x.id);

describe("restoreRemovedItem", () => {
  const before = {
    items: ["a", "b", "c"].map(mk),
    groups: [grp("pair", ["a", "b"])],
  };

  it("повертає пару біля переміщеного партнера, зберігає додану вправу", () => {
    const current = { items: ["c", "d", "a"].map(mk), groups: [] };
    const result = restoreRemovedItem(before, current, "b")!;
    expect(ids(result)).toEqual(["c", "d", "a", "b"]);
    expect(result.groups).toEqual(before.groups);
    expect(ids(current)).toEqual(["c", "d", "a"]);
    expect(restoreRemovedItem(before, result, "b")).toBeNull();
  });

  it("не розриває нову групу партнера й не відновлює стару поверх неї", () => {
    const current = {
      items: ["a", "c"].map(mk),
      groups: [grp("new", ["a", "c"])],
    };
    const result = restoreRemovedItem(before, current, "b")!;
    expect(ids(result)).toEqual(["b", "a", "c"]);
    expect(result.groups).toEqual(current.groups);
  });

  it("зберігає поточний порядок і налаштування в групі з трьох вправ", () => {
    const triple = { ...before, groups: [grp("g", ["a", "b", "c"])] };
    const current = {
      items: ["c", "a"].map(mk),
      groups: [{ ...grp("g", ["c", "a"]), restSec: 90 }],
    };
    const result = restoreRemovedItem(triple, current, "b")!;
    expect(ids(result)).toEqual(["c", "b", "a"]);
    expect(result.groups).toEqual([
      { ...grp("g", ["c", "b", "a"]), restSec: 90 },
    ]);
  });

  it("не повертає відсутнього партнера чи розпущену трійку", () => {
    expect(
      restoreRemovedItem(before, { items: [mk("c")], groups: [] }, "b")?.groups,
    ).toEqual([]);
    const triple = { ...before, groups: [grp("g", ["a", "b", "c"])] };
    const current = { items: ["a", "c"].map(mk), groups: [] };
    expect(restoreRemovedItem(triple, current, "b")).toEqual({
      ...before,
      groups: [],
    });
  });
});

describe("moveSessionItem", () => {
  const items = [mk("a"), mk("b"), mk("c")];
  it("рухає вгору й вниз, не мутує вхід", () => {
    expect(ids(moveSessionItem(items, [], "b", -1))).toEqual(["b", "a", "c"]);
    expect(ids(moveSessionItem(items, [], "b", 1))).toEqual(["a", "c", "b"]);
    expect(items.map((x) => x.id)).toEqual(["a", "b", "c"]);
  });
  it("на краю нічого не міняє", () => {
    expect(ids(moveSessionItem(items, [], "a", -1))).toEqual(["a", "b", "c"]);
    expect(ids(moveSessionItem(items, [], "c", 1))).toEqual(["a", "b", "c"]);
    expect(moveBlockedReason(items, [], "a", -1)).toBe("edge");
  });

  describe("групи: члени завжди суміжні", () => {
    const six = ["a", "b", "c", "d", "e", "f"].map(mk);
    const groups = [grp("g1", ["b", "c"]), grp("g2", ["e", "f"])];

    it("усередині блоку: міняє місцями й пересортовує itemIds", () => {
      const r = moveSessionItem(six, groups, "b", 1);
      expect(ids(r)).toEqual(["a", "c", "b", "d", "e", "f"]);
      expect(r.groups[0]?.itemIds).toEqual(["c", "b"]);
      expect(r.groups[1]?.itemIds).toEqual(["e", "f"]);
    });

    it("край блоку: вправа з групи не виходить, причина «group»", () => {
      expect(moveBlockedReason(six, groups, "b", -1)).toBe("group");
      expect(moveBlockedReason(six, groups, "c", 1)).toBe("group");
      expect(ids(moveSessionItem(six, groups, "c", 1))).toEqual(
        ids({ items: six }),
      );
    });

    it("вправа поза групою перестрибує блок цілком, в обидва боки", () => {
      const down = moveSessionItem(six, groups, "a", 1);
      expect(ids(down)).toEqual(["b", "c", "a", "d", "e", "f"]);
      const up = moveSessionItem(six, groups, "d", -1);
      expect(ids(up)).toEqual(["a", "d", "b", "c", "e", "f"]);
      const pastSecond = moveSessionItem(six, groups, "d", 1);
      expect(ids(pastSecond)).toEqual(["a", "b", "c", "e", "f", "d"]);
    });

    it("дві групи не змішуються після серії рухів", () => {
      let cur = { items: six, groups };
      for (const [id, dir] of [
        ["a", 1],
        ["a", 1],
        ["a", 1],
        ["a", 1],
        ["b", 1],
      ] as const) {
        cur = moveSessionItem(cur.items, cur.groups, id, dir);
      }
      const pos = (id: string) => ids(cur).indexOf(id);
      for (const g of cur.groups) {
        const ps = g.itemIds.map(pos);
        expect(ps).toEqual([...ps].sort((x, y) => x - y));
        expect(Math.max(...ps) - Math.min(...ps)).toBe(ps.length - 1);
      }
    });
  });
});

describe("replaceSessionItem", () => {
  it("зберігає id і позицію, засіває рядки як нове додавання", () => {
    const next = replaceSessionItem(
      [mk("a"), mk("b"), mk("c")],
      "b",
      {
        id: "fly",
        name: { uk: "Розведення" },
        primaryGroup: "chest",
        muscles: { primary: ["pec"], secondary: ["delt"] },
      },
      null,
    );
    expect(next.map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(next[1]).toMatchObject({
      id: "b",
      exerciseId: "fly",
      nameUk: "Розведення",
      musclesSecondary: ["delt"],
      type: "strength",
      sets: [{ weightKg: 0, reps: 0, done: false }],
    });
    expect(next[0]?.exerciseId).toBe("ex-a");
  });

  it("кількість рядків плану зберігається, значення й done скидаються", () => {
    const planned = {
      ...mk("a"),
      sets: [
        { weightKg: 60, reps: 8, done: false },
        { weightKg: 60, reps: 8, done: false },
        { weightKg: 55, reps: 0 },
      ],
    } as WorkoutItem;
    const next = replaceSessionItem([planned], "a", {
      id: "fly",
      name: { uk: "Розведення" },
      primaryGroup: "chest",
    });
    expect(next[0]?.sets).toEqual([
      { weightKg: 0, reps: 0, done: false },
      { weightKg: 0, reps: 0, done: false },
      { weightKg: 0, reps: 0, done: false },
    ]);
  });

  it("вправа на час отримує тип виміру з каталогу", () => {
    const next = replaceSessionItem([mk("a")], "a", {
      id: "plank",
      name: { uk: "Планка" },
      primaryGroup: "core",
      measure: "time",
    });
    expect(next[0]).toMatchObject({ measure: "time", type: "time" });
  });
});

describe("hasCountedProgress", () => {
  it("рахує лише зараховані підходи", () => {
    const x = mk("a");
    expect(hasCountedProgress(x, () => false, true)).toBe(false);
    expect(hasCountedProgress(x, () => true, true)).toBe(true);
    const cardio = { ...x, type: "time", durationSec: 600 } as WorkoutItem;
    expect(hasCountedProgress(cardio, () => false, false)).toBe(true);
    expect(hasCountedProgress(x, () => true, false)).toBe(false);
  });
});
