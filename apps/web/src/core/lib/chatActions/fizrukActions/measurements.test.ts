import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../modules/fizruk/lib/sqliteWriter/index", () => ({
  triggerFizrukDualWrite: vi.fn(),
}));
vi.mock("../../../../modules/fizruk/lib/fizrukDualWriteState", () => ({
  EMPTY_FIZRUK_DUAL_WRITE_STATE: { measurements: [] },
  extractMeasurementSnapshots: vi.fn(),
  peekFizrukDualWriteState: vi.fn(),
}));
vi.mock("../../../../modules/fizruk/lib/sqliteReader", () => ({
  getCachedFizrukSqliteState: vi.fn(),
}));
vi.mock("../../../profile/recordBodyWeight", () => ({
  recordBodyWeight: vi.fn(),
}));

import { triggerFizrukDualWrite } from "../../../../modules/fizruk/lib/sqliteWriter/index";
import type { FizrukDualWriteState } from "../../../../modules/fizruk/lib/sqliteWriter/index";
import {
  extractMeasurementSnapshots,
  peekFizrukDualWriteState,
} from "../../../../modules/fizruk/lib/fizrukDualWriteState";
import { getCachedFizrukSqliteState } from "../../../../modules/fizruk/lib/sqliteReader";
import type { SqliteFizrukCache } from "../../../../modules/fizruk/lib/sqliteReader";
import { recordBodyWeight } from "../../../profile/recordBodyWeight";
import { logMeasurement } from "./measurements";
import type { LogMeasurementAction } from "../types.fizruk";

const mockTriggerDualWrite = vi.mocked(triggerFizrukDualWrite);
const mockPeekState = vi.mocked(peekFizrukDualWriteState);
const mockExtract = vi.mocked(extractMeasurementSnapshots);
const mockGetCached = vi.mocked(getCachedFizrukSqliteState);
const mockRecordBodyWeight = vi.mocked(recordBodyWeight);

function emptyCache(
  overrides: Partial<SqliteFizrukCache> = {},
): SqliteFizrukCache {
  return {
    workouts: [],
    customExercises: [],
    customActivities: [],
    measurements: [],
    dailyLog: [],
    monthlyPlan: null,
    programs: null,
    workoutTemplates: [],
    injuries: [],
    refreshedAt: null,
    ...overrides,
  };
}

function emptyDualWriteState(
  overrides: Partial<FizrukDualWriteState> = {},
): FizrukDualWriteState {
  return {
    workouts: [],
    customExercises: [],
    measurements: [],
    dailyLog: [],
    monthlyPlan: null,
    workoutTemplates: [],
    injuries: [],
    ...overrides,
  };
}

function makeAction(
  input: LogMeasurementAction["input"],
): LogMeasurementAction {
  return { name: "log_measurement", input };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetCached.mockReturnValue(emptyCache());
  mockPeekState.mockReturnValue(null);
  mockExtract.mockReturnValue([]);
});

describe("logMeasurement", () => {
  it("returns error when no valid fields are provided", () => {
    const result = logMeasurement({ name: "log_measurement", input: {} });
    expect(result).toContain("Немає жодного валідного поля");
    expect(mockTriggerDualWrite).not.toHaveBeenCalled();
  });

  it("ignores zero values", () => {
    const result = logMeasurement({
      name: "log_measurement",
      input: { weight_kg: 0 },
    });
    expect(result).toContain("Немає жодного валідного поля");
  });

  it("ignores negative values", () => {
    const result = logMeasurement({
      name: "log_measurement",
      input: { weight_kg: -70 },
    });
    expect(result).toContain("Немає жодного валідного поля");
  });

  it("ignores non-finite values", () => {
    const result = logMeasurement({
      name: "log_measurement",
      input: { weight_kg: NaN },
    });
    expect(result).toContain("Немає жодного валідного поля");
  });

  it("records weight_kg and returns success message with field name", () => {
    const result = logMeasurement({
      name: "log_measurement",
      input: { weight_kg: 82.5 },
    });
    expect(typeof result).toBe("string");
    expect(result).toContain("вага 82,5 кг");
    expect(mockTriggerDualWrite).toHaveBeenCalledOnce();
  });

  it("записує передпліччя і не показує внутрішні ключі у відповіді", () => {
    const result = logMeasurement({
      name: "log_measurement",
      input: { forearm_l_cm: 28, waist_cm: 82 },
    }) as string;
    expect(result).toContain("ліве передпліччя 28 см");
    expect(result).toContain("талія 82 см");
    expect(result).not.toMatch(/Cm=|Kg=/);
  });

  // Аудит стверджував, що на холодному кеші запис «перезаписує» заміри.
  // Хибно: `peekFizrukDualWriteState` будується з того самого кешу, тож
  // холодний (порожній) prev дає лише upsert нового рядка, без delete.
  it("на холодному кеші будує next лише з нового рядка (без видалень)", () => {
    logMeasurement({ name: "log_measurement", input: { waist_cm: 80 } });
    const arg = mockExtract.mock.calls[0]?.[0] as unknown as Array<{
      waistCm?: number;
    }>;
    expect(arg).toHaveLength(1);
    expect(arg[0]?.waistCm).toBe(80);
  });

  // W1-WEIGHT-SOT стадія 2: до цього патча мосту не було взагалі — тул
  // писав у `fizruk_measurements` і мовчки не оновлював КБЖВ-цілі.
  it("дзеркалить вагу через спільний funnel recordBodyWeight", () => {
    logMeasurement(makeAction({ weight_kg: 82.5 }));
    expect(mockRecordBodyWeight).toHaveBeenCalledTimes(1);
    const arg = mockRecordBodyWeight.mock.calls[0]![0];
    expect(arg.weightKg).toBe(82.5);
    expect(typeof arg.at).toBe("string");
  });

  it("не чіпає вагу профілю, коли weight_kg не передали", () => {
    logMeasurement(makeAction({ waist_cm: 90 }));
    expect(mockTriggerDualWrite).toHaveBeenCalledOnce();
    expect(mockRecordBodyWeight).not.toHaveBeenCalled();
  });

  it("records multiple valid measurement fields", () => {
    const result = logMeasurement({
      name: "log_measurement",
      input: { weight_kg: 80, waist_cm: 90, body_fat_pct: 18 },
    });
    expect(result).toContain("вага 80 кг");
    expect(result).toContain("талія 90 см");
    expect(result).toContain("відсоток жиру 18 %");
    expect(mockTriggerDualWrite).toHaveBeenCalledOnce();
  });

  it("uses existing cached measurements when cache is warm", () => {
    const existing = [
      { id: "m1", at: "2026-04-01T09:00:00.000Z", weightKg: 79 },
    ];
    mockGetCached.mockReturnValue(
      emptyCache({
        refreshedAt: "2026-04-01T09:00:00.000Z",
        measurements: existing,
      }),
    );
    logMeasurement(makeAction({ weight_kg: 80 }));
    const extractArg = mockExtract.mock.calls[0]![0] as unknown[];
    expect(extractArg.length).toBe(2);
    expect((extractArg[1] as { id: string }).id).toBe("m1");
  });

  it("uses EMPTY state when peekFizrukDualWriteState returns null", () => {
    mockPeekState.mockReturnValue(null);
    logMeasurement(makeAction({ weight_kg: 75 }));
    const [prevDw] = mockTriggerDualWrite.mock.calls[0]!;
    expect(prevDw).toEqual({ measurements: [] });
  });

  it("passes existing dual-write state when peek returns non-null", () => {
    const existing = emptyDualWriteState({
      measurements: [
        { id: "s1", at: "2026-04-01T09:00:00.000Z", weightKg: 70 },
      ],
    });
    mockPeekState.mockReturnValue(existing);
    logMeasurement(makeAction({ weight_kg: 75 }));
    const [prevDw] = mockTriggerDualWrite.mock.calls[0]!;
    expect(prevDw).toBe(existing);
  });

  it("ignores empty string field values", () => {
    const result = logMeasurement({
      name: "log_measurement",
      input: { weight_kg: "" },
    });
    expect(result).toContain("Немає жодного валідного поля");
  });

  it("maps neck_cm to neckCm key", () => {
    const result = logMeasurement({
      name: "log_measurement",
      input: { neck_cm: 38 },
    });
    expect(result).toContain("шия 38 см");
  });

  // Канонічна межа MEASUREMENT_BOUNDS.weightKg = {20, 400} — сервер
  // реджектить УВЕСЬ рядок заміру на `invalid_weight_kg`, тож клієнт має
  // відмовити заздалегідь, а не мовчки застрягнути несинхронізованим.
  describe("weight_kg canonical bound (MEASUREMENT_BOUNDS.weightKg)", () => {
    it("rejects weight just under the lower bound", () => {
      const result = logMeasurement({
        name: "log_measurement",
        input: { weight_kg: 19 },
      });
      expect(result).toContain("Вага має бути від 20 до 400 кг");
      expect(mockTriggerDualWrite).not.toHaveBeenCalled();
    });

    it("rejects weight just above the upper bound", () => {
      const result = logMeasurement({
        name: "log_measurement",
        input: { weight_kg: 401 },
      });
      expect(result).toContain("Вага має бути від 20 до 400 кг");
      expect(mockTriggerDualWrite).not.toHaveBeenCalled();
    });

    it("accepts weight exactly at the lower boundary", () => {
      const result = logMeasurement({
        name: "log_measurement",
        input: { weight_kg: 20 },
      });
      expect(result).toContain("вага 20 кг");
      expect(mockTriggerDualWrite).toHaveBeenCalledOnce();
    });

    it("accepts weight exactly at the upper boundary", () => {
      const result = logMeasurement({
        name: "log_measurement",
        input: { weight_kg: 400 },
      });
      expect(result).toContain("вага 400 кг");
      expect(mockTriggerDualWrite).toHaveBeenCalledOnce();
    });

    it("out-of-bound weight blocks the whole entry, even with other valid fields", () => {
      const result = logMeasurement({
        name: "log_measurement",
        input: { weight_kg: 900, waist_cm: 90 },
      });
      expect(result).toContain("Вага має бути від 20 до 400 кг");
      expect(mockTriggerDualWrite).not.toHaveBeenCalled();
    });

    it("still ignores NaN weight via the existing finite check (no bound rejection)", () => {
      const result = logMeasurement({
        name: "log_measurement",
        input: { weight_kg: NaN },
      });
      expect(result).toContain("Немає жодного валідного поля");
      expect(result).not.toContain("Вага має бути");
    });

    it("still ignores negative weight via the existing positivity check (no bound rejection)", () => {
      const result = logMeasurement({
        name: "log_measurement",
        input: { weight_kg: -70 },
      });
      expect(result).toContain("Немає жодного валідного поля");
      expect(result).not.toContain("Вага має бути");
    });
  });
});

// data-23: сервер (`applyMisc.ts`) реджектить УВЕСЬ рядок заміру, якщо будь-яке
// поле поза `MEASUREMENT_BOUNDS`; клієнт мусить відмовити до запису.
describe("logMeasurement · межі MEASUREMENT_BOUNDS", () => {
  it.each([
    ["waist_cm", 500, "Талія"],
    ["body_fat_pct", 0.15, "Відсоток жиру"],
    ["neck_cm", 5, "Шия"],
    ["bicep_l_cm", 400, "Лівий біцепс"],
    ["weight_kg", 1000, "Вага"],
  ])("%s=%s → відмова, нічого не пишемо", (key, value, label) => {
    const result = logMeasurement(
      makeAction({ [key]: value } as LogMeasurementAction["input"]),
    );
    expect(result).toContain(`${label} має бути від`);
    expect(mockTriggerDualWrite).not.toHaveBeenCalled();
    expect(mockRecordBodyWeight).not.toHaveBeenCalled();
  });

  it("одне поле поза межами відхиляє весь виклик, навіть якщо інші валідні", () => {
    const result = logMeasurement(makeAction({ waist_cm: 90, chest_cm: 999 }));
    expect(result).toContain("Груди має бути від");
    expect(mockTriggerDualWrite).not.toHaveBeenCalled();
  });

  it("значення на межах приймаються", () => {
    const result = logMeasurement(
      makeAction({ waist_cm: 300, body_fat_pct: 1, weight_kg: 20 }),
    );
    expect(result).toContain("талія 300 см");
    expect(mockTriggerDualWrite).toHaveBeenCalledOnce();
  });
});
