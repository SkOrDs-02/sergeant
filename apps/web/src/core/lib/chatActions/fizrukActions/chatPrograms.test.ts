import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUILTIN_PROGRAMS } from "@sergeant/fizruk-domain";
import { INJURY_SITE_IDS } from "@sergeant/fizruk-domain/data";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../../../../modules/fizruk/lib/sqliteReader";

vi.mock("./shared", () => ({
  readFizrukWorkouts: vi.fn(() => []),
  readFizrukInjuries: vi.fn(() => []),
  persistFizrukWorkouts: vi.fn(),
  deleteFizrukWorkout: vi.fn(),
}));
vi.mock("../../../../modules/fizruk/lib/sqliteWriter/index", () => ({
  isFizrukDualWriteRegistered: vi.fn(() => true),
  triggerFizrukDualWrite: vi.fn(),
}));

import { triggerFizrukDualWrite } from "../../../../modules/fizruk/lib/sqliteWriter/index";
import {
  deleteFizrukWorkout,
  persistFizrukWorkouts,
  readFizrukInjuries,
  readFizrukWorkouts,
} from "./shared";
import {
  describePrograms,
  setActiveProgram,
  startWorkoutFromProgramDay,
} from "./chatPrograms";

const program = BUILTIN_PROGRAMS[0];
if (!program) throw new Error("каталог програм порожній");

function seedCache(activeProgramId: string | null) {
  clearFizrukSqliteCache();
  __setFizrukSqliteCacheForTests({ programs: { activeProgramId } } as never);
}

const set = (program_id?: string | null) =>
  setActiveProgram({ name: "set_active_program", input: { program_id } });
const start = () =>
  startWorkoutFromProgramDay({
    name: "start_workout",
    input: { program_day: true },
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readFizrukInjuries).mockReturnValue([]);
  localStorage.clear();
  seedCache(null);
});
afterEach(() => clearFizrukSqliteCache());

describe("describePrograms", () => {
  it("без активної програми каже про це й підказує set_active_program", () => {
    const out = describePrograms();
    expect(out).toContain(`id:${program.id}`);
    expect(out).toContain("Активної програми немає");
    expect(out).toContain("set_active_program");
  });

  it("з активною показує її і день програми", () => {
    seedCache(program.id);
    const out = describePrograms();
    expect(out).toContain(`Активна: «${program.name}»`);
    expect(out).toMatch(/день \d+ з \d+/);
    expect(out).toContain("program_day");
  });
});

describe("setActiveProgram", () => {
  it("активує програму й пише в dual-write", () => {
    const out = set(program.id);
    expect(out).toMatchObject({
      result: expect.stringContaining(program.name),
    });
    expect(triggerFizrukDualWrite).toHaveBeenCalledTimes(1);
    const [prev, next] = vi.mocked(triggerFizrukDualWrite).mock.calls[0] ?? [];
    expect(prev?.programs?.activeProgramId).toBeNull();
    expect(next?.programs?.activeProgramId).toBe(program.id);
  });

  it("undo повертає попередню програму", () => {
    const out = set(program.id);
    if (typeof out === "string") throw new Error("очікував undo");
    vi.mocked(triggerFizrukDualWrite).mockClear();
    out.undo?.();
    const [prev, next] = vi.mocked(triggerFizrukDualWrite).mock.calls[0] ?? [];
    expect(prev?.programs?.activeProgramId).toBe(program.id);
    expect(next?.programs?.activeProgramId).toBeNull();
  });

  it("без program_id знімає активну, undo вертає її", () => {
    seedCache(program.id);
    const out = set(null);
    if (typeof out === "string") throw new Error("очікував undo");
    const [, next] = vi.mocked(triggerFizrukDualWrite).mock.calls[0] ?? [];
    expect(next?.programs?.activeProgramId).toBeNull();
    vi.mocked(triggerFizrukDualWrite).mockClear();
    out.undo?.();
    const [, restored] = vi.mocked(triggerFizrukDualWrite).mock.calls[0] ?? [];
    expect(restored?.programs?.activeProgramId).toBe(program.id);
  });

  it("невідомий id і зняття без активної не пишуть нічого", () => {
    expect(set("nope")).toContain("не знайдено");
    expect(set()).toContain("й так немає");
    expect(triggerFizrukDualWrite).not.toHaveBeenCalled();
  });

  it("бачить нову програму каталогу: перелік, активація, старт дня", () => {
    expect(describePrograms()).toContain("id:kettlebell_full_body");
    const out = set("kettlebell_full_body");
    expect(out).toMatchObject({
      result: expect.stringContaining("«Гиря: все тіло»"),
    });
    const [, next] = vi.mocked(triggerFizrukDualWrite).mock.calls[0] ?? [];
    expect(next?.programs?.activeProgramId).toBe("kettlebell_full_body");

    seedCache("kettlebell_full_body");
    const started = start();
    if (typeof started === "string") throw new Error(started);
    const saved = vi.mocked(persistFizrukWorkouts).mock.calls[0]?.[0][0];
    expect(saved?.programRef?.programId).toBe("kettlebell_full_body");
    expect(saved?.items.length).toBeGreaterThan(0);
    expect(
      saved?.items.some((i) => i.exerciseId.startsWith("kettlebell_")),
    ).toBe(true);
  });

  it("повторна активація тієї ж програми нічого не пише", () => {
    seedCache(program.id);
    expect(set(program.id)).toContain("уже активна");
    expect(triggerFizrukDualWrite).not.toHaveBeenCalled();
  });
});

describe("startWorkoutFromProgramDay", () => {
  it("без активної програми підказує set_active_program", () => {
    expect(start()).toContain("Активної програми немає");
    expect(persistFizrukWorkouts).not.toHaveBeenCalled();
  });

  it("не стартує поверх активного тренування", () => {
    seedCache(program.id);
    localStorage.setItem("fizruk_active_workout_id_v1", "w_open");
    vi.mocked(readFizrukWorkouts).mockReturnValue([
      { id: "w_open", startedAt: "2026-12-01T10:00:00.000Z", endedAt: null },
    ] as never);
    expect(start()).toContain("Вже є активне тренування");
    expect(persistFizrukWorkouts).not.toHaveBeenCalled();
  });

  it("створює тренування з привʼязкою до слота програми, undo його прибирає", () => {
    seedCache(program.id);
    const out = start();
    if (typeof out === "string") throw new Error(`очікував undo: ${out}`);
    expect(persistFizrukWorkouts).toHaveBeenCalledTimes(1);
    const saved = vi.mocked(persistFizrukWorkouts).mock.calls[0]?.[0][0];
    expect(saved?.programRef?.programId).toBe(program.id);
    expect(saved?.items.length).toBeGreaterThan(0);
    expect(saved?.endedAt).toBeNull();
    out.undo?.();
    expect(deleteFizrukWorkout).toHaveBeenCalledWith(saved);
    expect(out.result).not.toContain("травм");
  });

  // UI (`useFizrukProgramStart`) на активній позначці травми питає
  // підтвердження до старту; чат до 2026-12-15 стартував мовчки.
  it("називає вправи дня на зони з активною травмою і не мовчить про них", () => {
    seedCache(program.id);
    vi.mocked(readFizrukInjuries).mockReturnValue(
      INJURY_SITE_IDS.map((site, i) => ({
        id: `inj_${i}`,
        site,
        startedAt: "2026-12-01T10:00:00.000Z",
        clearedAt: null,
      })) as never,
    );
    const out = start();
    if (typeof out === "string") throw new Error(`очікував undo: ${out}`);
    expect(out.result).toContain("активною травмою");
    const saved = vi.mocked(persistFizrukWorkouts).mock.calls[0]?.[0][0];
    expect(out.result).toContain(saved!.items[0]!.nameUk);
  });

  it("знята позначка травми застереження не дає", () => {
    seedCache(program.id);
    vi.mocked(readFizrukInjuries).mockReturnValue(
      INJURY_SITE_IDS.map((site, i) => ({
        id: `inj_${i}`,
        site,
        startedAt: "2026-12-01T10:00:00.000Z",
        clearedAt: "2026-12-05T10:00:00.000Z",
      })) as never,
    );
    const out = start();
    if (typeof out === "string") throw new Error(`очікував undo: ${out}`);
    expect(out.result).not.toContain("травм");
  });

  describe("тижні програми", () => {
    const ss = BUILTIN_PROGRAMS.find((p) => p.id === "starting_strength")!;
    const START = "2027-01-04T08:00:00.000Z";
    const done = (n: number) =>
      Array.from({ length: n }, (_, i) => {
        const at = Date.parse(START) + i * 86_400_000;
        return {
          id: `w${i}`,
          startedAt: new Date(at).toISOString(),
          endedAt: new Date(at + 2_400_000).toISOString(),
          items: ss.sessions["ss_a"]!.exerciseIds.map((exerciseId) => ({
            exerciseId,
            type: "strength",
            sets: Array.from({ length: 3 }, () => ({
              weightKg: 60,
              reps: 5,
              done: true,
            })),
          })),
          programRef: { programId: ss.id, slot: i % ss.schedule.length },
        };
      });
    const seed = (n: number, lighterWeeks = {}) => {
      __setFizrukSqliteCacheForTests({
        programs: {
          activeProgramId: ss.id,
          run: { programId: ss.id, startedAt: START, lighterWeeks },
        },
      } as never);
      vi.mocked(readFizrukWorkouts).mockReturnValue(done(n) as never);
    };

    it("старт із чату в легший тиждень дає половину підходів і минулу вагу", () => {
      const perWeek = ss.schedule.length;
      seed(4 * perWeek, { "5": true });
      expect(describePrograms()).toContain(
        `тиждень 5 з ${ss.durationWeeks}, легший`,
      );
      start();
      const saved = vi.mocked(persistFizrukWorkouts).mock.calls[0]?.[0][0];
      const squat = saved?.items.find((i) => i.exerciseId === "squat_barbell");
      expect(squat?.sets?.map((x) => x.weightKg)).toEqual([60, 60]);
    });

    it("пройдену програму не стартує, повторна активація починає спочатку", () => {
      seed(ss.schedule.length * ss.durationWeeks);
      expect(start()).toContain("пройдено");
      expect(persistFizrukWorkouts).not.toHaveBeenCalled();
      expect(set(ss.id)).toMatchObject({
        result: expect.stringContaining(ss.name),
      });
      const [, next] = vi.mocked(triggerFizrukDualWrite).mock.calls[0] ?? [];
      expect(next?.programs?.run?.startedAt).not.toBe(START);
    });
  });
});
