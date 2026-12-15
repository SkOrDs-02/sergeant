import { describe, expect, it } from "vitest";
import { isExerciseMeasure } from "@sergeant/shared";
import {
  EQUIPMENT_UK,
  EXERCISES,
  MUSCLES_BY_PRIMARY_GROUP,
  MUSCLES_UK,
  PRIMARY_GROUPS_UK,
  normalizeExerciseQuery,
} from "./index";
import frozenIds from "./exercises.ids.snapshot.json";

// Гейти для поповнення каталогу: кожен запис мусить мати всі поля, які
// читають відновлення, калорії, пошук і фільтри. Наявні перевірки (аліаси,
// зони травм, унікальні id) живуть у `exercises.test.ts`.

const LONG_DASH = String.fromCharCode(0x2014);
const DESCRIPTION_MIN = 150;
const DESCRIPTION_MAX = 240;

// Записи, чия група не збігається з `musclesByPrimaryGroup`. Їх виправлення
// зсуне числа відновлення в людей, тож це окреме рішення власника (спека
// `fizruk-catalogs-and-stress.md`, «Поза скоупом»). Новий запис сюди не йде.
const GROUP_MISMATCH_EXCEPTIONS = new Set<string>([
  "adductor_machine",
  "farmers_walk",
]);

// Група з порожнім списком мʼязів (кардіо) не має з чим звіряти, тож гейт
// її пропускає. Список таких груп зафіксовано, щоб нова група не проскочила.
const GROUPS_WITHOUT_MUSCLES = ["cardio"];

function offenders(pick: (ex: (typeof EXERCISES)[number]) => boolean) {
  return EXERCISES.filter(pick).map((ex) => ex.id);
}

describe("catalog entry gates", () => {
  it("uses a known measure type", () => {
    expect(offenders((ex) => !isExerciseMeasure(ex.measure))).toEqual([]);
  });

  it("has a finite positive MET", () => {
    expect(
      offenders((ex) => !(typeof ex.met === "number" && ex.met > 0)),
    ).toEqual([]);
    expect(offenders((ex) => !Number.isFinite(ex.met))).toEqual([]);
  });

  it("belongs to a labelled primary group", () => {
    expect(offenders((ex) => !PRIMARY_GROUPS_UK[ex.primaryGroup])).toEqual([]);
  });

  it("names at least one primary muscle, all of them labelled", () => {
    expect(offenders((ex) => !ex.muscles?.primary?.length)).toEqual([]);
    expect(
      offenders((ex) =>
        [...(ex.muscles?.primary ?? []), ...(ex.muscles?.secondary ?? [])].some(
          (m) => !MUSCLES_UK[m],
        ),
      ),
    ).toEqual([]);
  });

  it("lists labelled equipment", () => {
    expect(offenders((ex) => !ex.equipment?.length)).toEqual([]);
    expect(
      offenders((ex) => (ex.equipment ?? []).some((eq) => !EQUIPMENT_UK[eq])),
    ).toEqual([]);
  });

  it("has unique non-empty Ukrainian and English names", () => {
    for (const lang of ["uk", "en"] as const) {
      const names = EXERCISES.map((ex) => ex.name[lang]?.trim() ?? "");
      expect(names.filter((n) => !n)).toEqual([]);
      const seen = new Set<string>();
      const dupes = names.filter((n) => {
        const key = normalizeExerciseQuery(n);
        if (seen.has(key)) return true;
        seen.add(key);
        return false;
      });
      expect(dupes).toEqual([]);
    }
  });

  it(`keeps technique descriptions within ${DESCRIPTION_MIN}-${DESCRIPTION_MAX} characters`, () => {
    expect(
      EXERCISES.filter((ex) => {
        const len = ex.description?.trim().length ?? 0;
        return len < DESCRIPTION_MIN || len > DESCRIPTION_MAX;
      }).map((ex) => `${ex.id}:${ex.description?.trim().length ?? 0}`),
    ).toEqual([]);
  });

  it("has no long dash in the Ukrainian name or description", () => {
    expect(
      offenders((ex) =>
        `${ex.name.uk} ${ex.description ?? ""}`.includes(LONG_DASH),
      ),
    ).toEqual([]);
  });

  it("works a primary muscle of its own group", () => {
    const mismatched = offenders((ex) => {
      const allowed = MUSCLES_BY_PRIMARY_GROUP[ex.primaryGroup] ?? [];
      if (allowed.length === 0) return false;
      return !(ex.muscles?.primary ?? []).some((m) => allowed.includes(m));
    });
    expect(
      mismatched.filter((id) => !GROUP_MISMATCH_EXCEPTIONS.has(id)),
    ).toEqual([]);
    expect(
      [...GROUP_MISMATCH_EXCEPTIONS].filter((id) => !mismatched.includes(id)),
    ).toEqual([]);
  });

  it("leaves only the known groups without a muscle list", () => {
    expect(
      Object.keys(PRIMARY_GROUPS_UK).filter(
        (g) => (MUSCLES_BY_PRIMARY_GROUP[g] ?? []).length === 0,
      ),
    ).toEqual(GROUPS_WITHOUT_MUSCLES);
  });
});

// Id тримають тренування, шаблони, програми й `fizruk_exercise_prefs`;
// механізму перейменування немає. Додавати можна, прибирати ні.
describe("exercise id snapshot", () => {
  it("keeps every frozen id in the catalog", () => {
    const ids = new Set(EXERCISES.map((ex) => ex.id));
    expect(frozenIds.filter((id) => !ids.has(id))).toEqual([]);
  });

  it("freezes each id once", () => {
    expect(new Set(frozenIds).size).toBe(frozenIds.length);
    expect(frozenIds.length).toBeGreaterThanOrEqual(199);
  });

  // Нова вправа дописується в знімок тим самим PR: інакше її зникнення
  // наступним PR пройшло б непоміченим.
  it("freezes every catalog id", () => {
    const frozen = new Set(frozenIds);
    expect(
      EXERCISES.map((ex) => ex.id).filter((id) => !frozen.has(id)),
    ).toEqual([]);
  });
});
