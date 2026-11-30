/** @vitest-environment jsdom */
/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Справжній потік «boot settle + дані»: `useSqliteReadBoot` -> `emit` ->
 * слухач `ROUTINE_EVENT` робить `setState` (DefaultLane), а гейт слухає
 * `settleRoutineReadBoot` через `useSyncExternalStore` (SyncLane). Гейт не має
 * віддати порожній стан у жодному проміжному рендері.
 */
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";

let disk: string[] = [];
let cache: string[] = [];
let resolveBoot: (v: boolean) => void = () => {};

vi.mock("../../../core/auth/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u1" }, status: "authenticated" }),
}));
vi.mock("../lib/sqliteReadBoot", () => ({
  prepareRoutineReadPathForUser: () => false,
  bootSqliteReadPath: () =>
    new Promise<boolean>((resolve) => {
      resolveBoot = (v) => {
        if (v) cache = [...disk];
        resolve(v);
      };
    }),
}));

import { RoutineEmptyGate } from "./RoutineEmptyGate";
import { useSqliteReadBoot } from "../hooks/useSqliteReadBoot";
import { ROUTINE_EVENT } from "../lib/routineStorage";
import { __resetRoutineReadBootStateForTests } from "../lib/readBootState";
import { __resetInitialPullStateForTests } from "../../../core/syncEngine/initialPullState";

const EMPTY = "Звичок ще немає";

function Screen() {
  useSqliteReadBoot();
  const [habits, setHabits] = useState<string[]>(() => cache);
  useEffect(() => {
    const sync = () => setHabits(cache);
    window.addEventListener(ROUTINE_EVENT, sync);
    return () => window.removeEventListener(ROUTINE_EVENT, sync);
  }, []);
  if (habits.length > 0) return <ul>{habits.join(",")}</ul>;
  return <RoutineEmptyGate>{EMPTY}</RoutineEmptyGate>;
}

/** Збирає текст body після кожної DOM-мутації (кожен рендер/коміт). */
function recordTexts(): { texts: string[]; stop: () => void } {
  const texts: string[] = [];
  const observer = new MutationObserver(() =>
    texts.push(document.body.textContent ?? ""),
  );
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
  });
  return { texts, stop: () => observer.disconnect() };
}

beforeEach(() => {
  disk = [];
  cache = [];
  __resetRoutineReadBootStateForTests();
  __resetInitialPullStateForTests();
});
afterEach(() => {
  cleanup();
  __resetRoutineReadBootStateForTests();
  __resetInitialPullStateForTests();
});

describe("RoutineEmptyGate x read-boot flow", () => {
  it("не показує порожній стан у проміжному рендері, коли на диску є звички", async () => {
    disk = ["Читати", "Біг"];
    const { texts, stop } = recordTexts();
    const { container } = render(<Screen />);
    expect(container.textContent).toContain("Завантажую звички");

    resolveBoot(true);
    await waitFor(() => expect(container.textContent).toBe("Читати,Біг"));
    stop();

    expect(texts.filter((t) => t.includes(EMPTY))).toEqual([]);
  });

  it("справді порожній користувач бачить порожній стан одразу після буту", async () => {
    const { container } = render(<Screen />);
    expect(container.textContent).toContain("Завантажую звички");

    resolveBoot(true);
    await waitFor(() => expect(container.textContent).toContain(EMPTY));
  });

  it("збій буту відпускає гейт на порожній стан", async () => {
    const { container } = render(<Screen />);
    resolveBoot(false);
    await waitFor(() => expect(container.textContent).toContain(EMPTY));
  });
});
