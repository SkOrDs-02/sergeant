// @vitest-environment jsdom
/**
 * Інваріант імпорту бекапу: кожен зріз `FizrukDualWriteState` або покритий
 * файлом, або переноситься з `prev` без змін. Раніше `exercisePrefs` і
 * `programs` губились, і diff слав `exercise-pref-delete` на кожен рядок
 * (вимір вправ стирався на всіх пристроях, навіть у режимі `merge`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const writeSpy = vi.hoisted(() => vi.fn());

vi.mock("./sqliteWriter/index", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./sqliteWriter/index")>();
  return {
    ...actual,
    isFizrukDualWriteRegistered: () => true,
    dualWriteFizrukState: writeSpy,
  };
});

import {
  applyFizrukFullBackupPayload,
  buildFizrukFullBackupPayload,
} from "./fizrukStorage";
import { EMPTY_FIZRUK_DUAL_WRITE_STATE } from "./fizrukDualWriteState";
import { diffFizrukDualWriteOps } from "./sqliteWriter/diff/index";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "./sqliteReader";

function seedCache() {
  __setFizrukSqliteCacheForTests({
    exercisePrefs: { "ex-run": "time", "ex-plank": "time" },
    exerciseNotes: { "ex-run": "Старі кросівки" },
    programs: { activeProgramId: "prog-1" },
    measurements: [{ id: "m1", at: "2026-01-01T00:00:00.000Z", weightKg: 80 }],
    injuries: [
      {
        id: "i1",
        site: "knee",
        startedAt: "2026-01-01T00:00:00.000Z",
        clearedAt: null,
        note: "",
      },
    ],
  } as never);
}

describe("імпорт повного бекапу не губить зрізи, яких файл не везе", () => {
  beforeEach(() => {
    writeSpy.mockReset();
    writeSpy.mockResolvedValue({ status: "ok" });
    seedCache();
  });
  afterEach(() => clearFizrukSqliteCache());

  for (const mode of ["merge", "replace"] as const) {
    it(`порожній data (${mode}): next == prev, diff порожній`, async () => {
      await applyFizrukFullBackupPayload({ data: {} }, mode);
      const [prev, next] = writeSpy.mock.calls[0]!;
      expect(next).toEqual(prev);
      expect(diffFizrukDualWriteOps(prev, next)).toEqual([]);
      expect(prev.exercisePrefs).toHaveLength(2);
      expect(prev.programs).toEqual({ activeProgramId: "prog-1" });
    });
  }

  it("кожен ключ FizrukDualWriteState присутній у next (покритий файлом або з prev)", async () => {
    await applyFizrukFullBackupPayload({ data: {} }, "replace");
    const [, next] = writeSpy.mock.calls[0]!;
    expect(Object.keys(next).sort()).toEqual(
      Object.keys(EMPTY_FIZRUK_DUAL_WRITE_STATE).sort(),
    );
  });

  it("merge: pref з файлу додається, наявний не перезаписується", async () => {
    await applyFizrukFullBackupPayload(
      {
        data: {
          fizruk_exercise_prefs_v1: JSON.stringify({
            "ex-run": "reps",
            "ex-bike": "time",
          }),
        },
      },
      "merge",
    );
    const [, next] = writeSpy.mock.calls[0]!;
    const byId = Object.fromEntries(
      next.exercisePrefs.map((p: { id: string; measure: string }) => [
        p.id,
        p.measure,
      ]),
    );
    expect(byId).toEqual({
      "ex-run": "time",
      "ex-plank": "time",
      "ex-bike": "time",
    });
  });

  it("replace: prefs і програма беруться з файлу", async () => {
    await applyFizrukFullBackupPayload(
      {
        data: {
          fizruk_exercise_prefs_v1: JSON.stringify({ "ex-bike": "time" }),
          fizruk_programs_v1: JSON.stringify({ activeProgramId: "prog-2" }),
        },
      },
      "replace",
    );
    const [, next] = writeSpy.mock.calls[0]!;
    expect(next.exercisePrefs).toEqual([{ id: "ex-bike", measure: "time" }]);
    expect(next.programs).toEqual({ activeProgramId: "prog-2" });
  });

  it("експорт везе exercisePrefs і programs, і імпорт їх round-trip-ить", async () => {
    const payload = buildFizrukFullBackupPayload();
    expect(JSON.parse(payload.data["fizruk_exercise_prefs_v1"]!)).toEqual({
      "ex-run": "time",
      "ex-plank": "time",
    });
    expect(JSON.parse(payload.data["fizruk_programs_v1"]!)).toEqual({
      activeProgramId: "prog-1",
    });
    await applyFizrukFullBackupPayload(payload, "replace");
    const [prev, next] = writeSpy.mock.calls[0]!;
    expect(diffFizrukDualWriteOps(prev, next)).toEqual([]);
  });

  it("невалідний тип виміру в prefs відхиляє файл, а не стирає prefs", async () => {
    await expect(
      applyFizrukFullBackupPayload(
        {
          data: {
            fizruk_exercise_prefs_v1: JSON.stringify({ "ex-run": "bogus" }),
          },
        },
        "replace",
      ),
    ).rejects.toThrow(/Пошкоджений файл/);
    expect(writeSpy).not.toHaveBeenCalled();
  });

  it("нотатки: merge береже наявну, replace бере з файлу, без ключа не чіпає", async () => {
    const file = {
      data: {
        fizruk_exercise_notes_v1: JSON.stringify({
          "ex-run": "З файлу",
          "ex-row": "Сидіння на 4",
        }),
      },
    };
    await applyFizrukFullBackupPayload(file, "merge");
    await applyFizrukFullBackupPayload(file, "replace");
    await applyFizrukFullBackupPayload({ data: {} }, "replace");
    const [merged, replaced, untouched] = writeSpy.mock.calls.map(
      ([, next]) => next.exerciseNotes,
    );
    expect(merged).toEqual(
      expect.arrayContaining([
        { id: "ex-run", note: "Старі кросівки" },
        { id: "ex-row", note: "Сидіння на 4" },
      ]),
    );
    expect(merged).toHaveLength(2);
    expect(replaced).toEqual([
      { id: "ex-row", note: "Сидіння на 4" },
      { id: "ex-run", note: "З файлу" },
    ]);
    expect(untouched).toEqual([{ id: "ex-run", note: "Старі кросівки" }]);
  });

  it("нотатки: текст null лишає поточні, порожній обʼєкт очищає", async () => {
    for (const raw of ["null", "{}"]) {
      await applyFizrukFullBackupPayload(
        { data: { fizruk_exercise_notes_v1: raw } },
        "replace",
      );
    }
    expect(writeSpy.mock.calls.map(([, next]) => next.exerciseNotes)).toEqual([
      [{ id: "ex-run", note: "Старі кросівки" }],
      [],
    ]);
  });

  it("нотатка не текстом відхиляє файл", async () => {
    await expect(
      applyFizrukFullBackupPayload(
        { data: { fizruk_exercise_notes_v1: JSON.stringify({ a: 5 }) } },
        "replace",
      ),
    ).rejects.toThrow(/Пошкоджений файл/);
    expect(writeSpy).not.toHaveBeenCalled();
  });

  it("programs: null у файлі (поле або текст null) лишає поточну програму", async () => {
    await applyFizrukFullBackupPayload(
      { data: { fizruk_programs_v1: null } },
      "replace",
    );
    await applyFizrukFullBackupPayload(
      { data: { fizruk_programs_v1: "null" } },
      "replace",
    );
    for (const [, next] of writeSpy.mock.calls) {
      expect(next.programs).toEqual({ activeProgramId: "prog-1" });
    }
  });
});
