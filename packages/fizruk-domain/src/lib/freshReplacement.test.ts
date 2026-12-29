import { describe, expect, it } from "vitest";
import { EXERCISES, findExerciseById } from "../data/index.js";
import type { InjurySiteId } from "../data/injurySites.js";
import type { WorkoutItem } from "../domain/types.js";
import { PROGRAM_EQUIPMENT_ALLOWED } from "../domain/programs/format.js";
import { pickFreshReplacements } from "./freshReplacement.js";

const none = new Set<InjurySiteId>();
const red = (...ids: string[]) =>
  Object.fromEntries(ids.map((id) => [id, { status: "red" as const }]));

function item(exerciseId: string): WorkoutItem {
  const ex = findExerciseById(exerciseId);
  if (!ex) throw new Error(exerciseId);
  return {
    id: `row-${exerciseId}`,
    exerciseId,
    nameUk: ex.name.uk,
    primaryGroup: ex.primaryGroup,
    musclesPrimary: ex.muscles?.primary ?? [],
    musclesSecondary: ex.muscles?.secondary ?? [],
    type: "strength",
    sets: [{ weightKg: 0, reps: 5, done: false }],
  };
}

function pick(
  ids: string[],
  by: ReturnType<typeof red>,
  options: Partial<Parameters<typeof pickFreshReplacements>[2]> = {},
) {
  return pickFreshReplacements(ids.map(item), EXERCISES, {
    by,
    injurySites: none,
    canReplace: () => true,
    ...options,
  });
}

const SQUAT = "squat_barbell";
const tiredGlutes = red("gluteus_maximus", "hamstrings", "erector_spinae");

describe("pickFreshReplacements", () => {
  it("за втомлених сідниць замість присідань радить вправу на свіжий квадрицепс", () => {
    const fresh = pick([SQUAT], tiredGlutes).get(`row-${SQUAT}`);
    expect(fresh?.primaryGroup).toBe("quadriceps");
    expect(fresh?.muscles?.primary).toContain("quadriceps");
    const used = [
      ...(fresh?.muscles?.primary ?? []),
      ...(fresh?.muscles?.secondary ?? []),
    ];
    expect(used.filter((m) => m in tiredGlutes)).toEqual([]);
  });

  it("мовчить, коли у групі немає свіжої вправи", () => {
    const ids = EXERCISES.filter((e) => e.primaryGroup === "biceps").flatMap(
      (e) => e.muscles?.primary ?? [],
    );
    expect(pick(["bicep_curl_barbell"], red(...ids)).size).toBe(0);
  });

  it("мовчить, коли втомлений лише допоміжний мʼяз", () => {
    expect(pick([SQUAT], red("hamstrings")).size).toBe(0);
  });

  it("мовчить, коли мʼязи майже відновились", () => {
    const by = { gluteus_maximus: { status: "yellow" as const } };
    expect(
      pickFreshReplacements([item(SQUAT)], EXERCISES, {
        by,
        injurySites: none,
        canReplace: () => true,
      }).size,
    ).toBe(0);
  });

  it("не чіпає вправу із зарахованими підходами", () => {
    expect(pick([SQUAT], tiredGlutes, { canReplace: () => false }).size).toBe(
      0,
    );
  });

  it("не радить вправу на зону з позначкою болю", () => {
    const sites = new Set<InjurySiteId>(["knee"]);
    const before = pick([SQUAT], tiredGlutes).get(`row-${SQUAT}`);
    const after = pick([SQUAT], tiredGlutes, { injurySites: sites }).get(
      `row-${SQUAT}`,
    );
    expect(before).toBeDefined();
    expect(after?.id).not.toBe(before?.id);
  });

  it("двом рядкам дає різні вправи й не повторює наявних у сесії", () => {
    const ids = [SQUAT, "leg_press"];
    const picked = [...pick(ids, tiredGlutes).values()].map((e) => e.id);
    expect(picked).toHaveLength(2);
    expect(new Set([...picked, ...ids]).size).toBe(4);
  });

  it("тримає тип виміру рядка з урахуванням памʼяті людини", () => {
    const first = pick([SQUAT], tiredGlutes).get(`row-${SQUAT}`)?.id ?? "";
    expect(
      pick([SQUAT], tiredGlutes, { measurePrefs: { [first]: "time" } }).get(
        `row-${SQUAT}`,
      )?.id,
    ).not.toBe(first);
    const timed = { ...item(SQUAT), type: "time" as const, measure: "time" };
    expect(
      pickFreshReplacements([timed], EXERCISES, {
        by: tiredGlutes,
        injurySites: none,
        canReplace: () => true,
        measurePrefs: { [first]: "time" },
      }).get(timed.id)?.id,
    ).toBe(first);
  });

  it("тримається обладнання програми", () => {
    const fresh = pick([SQUAT], tiredGlutes, {
      allowedEquipment: PROGRAM_EQUIPMENT_ALLOWED.bands,
    }).get(`row-${SQUAT}`);
    expect(
      fresh?.equipment?.some((e) => ["band", "bodyweight"].includes(e)),
    ).toBe(true);
  });
});
