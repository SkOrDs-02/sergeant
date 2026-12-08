import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./shared", () => ({
  readFizrukWorkouts: vi.fn(),
  deleteFizrukWorkout: vi.fn(),
  persistFizrukWorkouts: vi.fn(),
}));
vi.mock("@shared/lib/storage/storage", () => ({
  safeReadStringLS: vi.fn(() => null),
}));

import { safeReadStringLS } from "@shared/lib/storage/storage";
import {
  deleteFizrukWorkout,
  persistFizrukWorkouts,
  readFizrukWorkouts,
} from "./shared";
import { deleteWorkout } from "./deleteWorkout";
import type { ChatActionUndoableResult } from "../types";

const W = {
  id: "w1",
  startedAt: "2026-12-01T10:00:00.000Z",
  endedAt: "2026-12-01T11:00:00.000Z",
  items: [{ nameUk: "Жим лежачи" }],
};

const run = (id: string) =>
  deleteWorkout({ name: "delete_workout", input: { workout_id: id } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readFizrukWorkouts).mockReturnValue([W] as never);
  vi.mocked(safeReadStringLS).mockReturnValue(null as never);
});

describe("deleteWorkout", () => {
  it("видаляє і undo повертає знімок", () => {
    const out = run("w1") as ChatActionUndoableResult;
    expect(out.result).toContain("Жим лежачи");
    expect(deleteFizrukWorkout).toHaveBeenCalledWith(W);
    vi.mocked(readFizrukWorkouts).mockReturnValue([] as never);
    out.undo!();
    expect(persistFizrukWorkouts).toHaveBeenCalledWith([W]);
  });

  it("не знаходить невідомий id", () => {
    expect(run("zzz")).toContain("не знайдено");
    expect(deleteFizrukWorkout).not.toHaveBeenCalled();
  });

  it("вимагає id", () => {
    expect(run("")).toContain("Потрібен workout_id");
  });

  it("не видаляє активне тренування", () => {
    vi.mocked(safeReadStringLS).mockReturnValue("w1" as never);
    expect(run("w1")).toContain("активне тренування");
    expect(deleteFizrukWorkout).not.toHaveBeenCalled();
  });
});
