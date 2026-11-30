/** @vitest-environment jsdom */
/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Гість із наявними звичками не бачить «Звичок ще немає», доки локальний
 * read-boot не дав першого рішення; на збої й після рішення порожній стан
 * правдивий; стеля не дає застрягти.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import {
  RoutineEmptyGate,
  ROUTINE_LOCAL_LOADING_TITLE,
} from "./RoutineEmptyGate";
import {
  ROUTINE_READ_BOOT_CEILING_MS,
  __resetRoutineReadBootStateForTests,
  expectRoutineReadBootNow,
  settleRoutineReadBoot,
} from "../lib/readBootState";
import {
  __resetInitialPullStateForTests,
  markFirstPullPending,
} from "../../../core/syncEngine/initialPullState";

const EMPTY = "Звичок ще немає";

beforeEach(() => {
  vi.useFakeTimers();
  __resetRoutineReadBootStateForTests();
  __resetInitialPullStateForTests();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  __resetRoutineReadBootStateForTests();
  __resetInitialPullStateForTests();
});

describe("RoutineEmptyGate", () => {
  it("без очікуваного boot показує порожній стан одразу", () => {
    render(<RoutineEmptyGate>{EMPTY}</RoutineEmptyGate>);
    expect(screen.getByText(EMPTY)).toBeTruthy();
  });

  it("поки boot не дав рішення, замість порожнього стану завантаження", () => {
    expectRoutineReadBootNow();
    render(<RoutineEmptyGate>{EMPTY}</RoutineEmptyGate>);
    expect(screen.getByText(ROUTINE_LOCAL_LOADING_TITLE)).toBeTruthy();
    expect(screen.queryByText(EMPTY)).toBeNull();

    act(() => settleRoutineReadBoot());
    expect(screen.getByText(EMPTY)).toBeTruthy();
    expect(screen.queryByText(ROUTINE_LOCAL_LOADING_TITLE)).toBeNull();
  });

  it("стеля: boot, що так і не стартував, не тримає завантаження вічно", () => {
    expectRoutineReadBootNow();
    render(<RoutineEmptyGate>{EMPTY}</RoutineEmptyGate>);
    expect(screen.queryByText(EMPTY)).toBeNull();
    act(() => {
      vi.advanceTimersByTime(ROUTINE_READ_BOOT_CEILING_MS + 1);
    });
    expect(screen.getByText(EMPTY)).toBeTruthy();
  });

  it("хмарна фаза має пріоритет: «Завантажую з хмари…», а не локальний підпис", () => {
    expectRoutineReadBootNow();
    render(<RoutineEmptyGate>{EMPTY}</RoutineEmptyGate>);
    act(() => markFirstPullPending());
    expect(screen.getByText("Завантажую з хмари…")).toBeTruthy();
    expect(screen.queryByText(ROUTINE_LOCAL_LOADING_TITLE)).toBeNull();
  });
});
