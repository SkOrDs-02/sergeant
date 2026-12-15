import { describe, expect, it } from "vitest";

import { findExerciseById } from "../../data/index.js";
import { PROGRAM_CATALOGUE } from "./catalogue.js";
import slotsSnapshot from "./catalogue.slots.snapshot.json";
import { PROGRAM_EQUIPMENT_UK, PROGRAM_LEVEL_UK } from "./format.js";
import type { ProgramEquipment } from "./types.js";

/**
 * Обладнання вправи в каталозі це перелік варіантів («штанга або гантелі»),
 * тож вправа підходить мітці, коли хоч один варіант з дозволених: та сама
 * логіка, що й у `getExerciseLocations`. Лави тут немає навмисно: вона
 * опора, а не снаряд, тож «штанга або лава» мітку гантелей не проходить.
 * Турніка й брусів окремим ключем у словнику немає, вони під `bodyweight`.
 */
const EQUIPMENT_ALLOWED: Readonly<
  Record<Exclude<ProgramEquipment, "gym">, readonly string[]>
> = {
  dumbbells: ["dumbbell", "bodyweight"],
  kettlebell: ["kettlebell", "bodyweight"],
  bands: ["band", "bodyweight"],
  bodyweight: ["bodyweight"],
};

const sessionsOf = (p: (typeof PROGRAM_CATALOGUE)[number]) =>
  Object.entries(p.sessions);

describe("гейти каталогу програм", () => {
  it("id програм унікальні", () => {
    const ids = PROGRAM_CATALOGUE.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("день тижня в програмі не повторюється", () => {
    for (const p of PROGRAM_CATALOGUE) {
      const days = p.schedule.map((e) => e.day);
      expect(new Set(days).size, p.id).toBe(days.length);
    }
  });

  it("кожна сесія стоїть у розкладі, сиріт немає", () => {
    for (const p of PROGRAM_CATALOGUE) {
      const used = new Set(p.schedule.map((e) => e.sessionKey));
      const orphans = Object.keys(p.sessions).filter((k) => !used.has(k));
      expect(orphans, p.id).toEqual([]);
    }
  });

  it("сесія непорожня і без повтору вправи", () => {
    for (const p of PROGRAM_CATALOGUE) {
      for (const [key, s] of sessionsOf(p)) {
        expect(s.exerciseIds.length, `${p.id}:${key}`).toBeGreaterThan(0);
        expect(new Set(s.exerciseIds).size, `${p.id}:${key}`).toBe(
          s.exerciseIds.length,
        );
      }
    }
  });

  it("рівень і обладнання з дозволених наборів, кожне має підпис", () => {
    for (const p of PROGRAM_CATALOGUE) {
      expect(Object.keys(PROGRAM_LEVEL_UK), p.id).toContain(p.level);
      expect(Object.keys(PROGRAM_EQUIPMENT_UK), p.id).toContain(p.equipment);
    }
    for (const label of [
      ...Object.values(PROGRAM_LEVEL_UK),
      ...Object.values(PROGRAM_EQUIPMENT_UK),
    ]) {
      expect(label.trim()).not.toBe("");
    }
  });

  it("жодної вправи мобільності в програмах", () => {
    const mobility = PROGRAM_CATALOGUE.flatMap((p) =>
      sessionsOf(p).flatMap(([, s]) =>
        s.exerciseIds
          .filter((id) => findExerciseById(id)?.primaryGroup === "mobility")
          .map((id) => `${p.id}:${id}`),
      ),
    );
    expect(mobility).toEqual([]);
  });

  it("кожна мітка обладнання, крім залу, має хоч одну програму", () => {
    for (const label of Object.keys(EQUIPMENT_ALLOWED)) {
      expect(
        PROGRAM_CATALOGUE.filter((p) => p.equipment === label).length,
        label,
      ).toBeGreaterThan(0);
    }
  });

  it("вправи програми відповідають мітці обладнання", () => {
    const offenders: string[] = [];
    for (const p of PROGRAM_CATALOGUE) {
      if (p.equipment === "gym") continue;
      const allowed = EQUIPMENT_ALLOWED[p.equipment];
      for (const [, s] of sessionsOf(p)) {
        for (const id of s.exerciseIds) {
          const eq = findExerciseById(id)?.equipment ?? [];
          if (!eq.some((e) => allowed.includes(e))) {
            offenders.push(`${p.id}:${id}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  // Слот курсора це індекс у `schedule`, і він зберігається в тренуваннях
  // людини (`programRef.slot`): зниклий id чи переставлений слот зсуває
  // історію. Нова програма дописується в знімок тим самим PR.
  it("id і порядок слотів розкладу збігаються зі знімком", () => {
    const actual = Object.fromEntries(
      PROGRAM_CATALOGUE.map((p) => [p.id, p.schedule.map((e) => e.sessionKey)]),
    );
    expect(Object.keys(slotsSnapshot).sort()).toEqual(
      Object.keys(actual).sort(),
    );
    for (const [id, slots] of Object.entries(slotsSnapshot)) {
      expect(actual[id], id).toEqual(slots);
    }
  });
});
