/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";

const readiness = vi.hoisted(() => ({
  block: null as "loading" | "sync" | "storage" | null,
  modules: [] as string[],
}));
vi.mock("../hub/hubBackupReadiness", () => ({
  getHubRestoreBlock: () => "loading",
  getHubRestoreModuleBlock: (module: string) => {
    readiness.modules.push(module);
    return readiness.block;
  },
}));
vi.mock("./StrongImportEntry", () => ({
  StrongImportEntry: ({ onClose }: { onClose: () => void }) => (
    <button type="button" onClick={onClose}>
      закрити імпорт
    </button>
  ),
}));

import { externalImportMessages as t } from "@shared/i18n/uk.externalImport";
import { ExternalImportRows } from "./ExternalImportRows";
import {
  isStrongImportRequested,
  requestStrongImport,
} from "./strongImportRequest";

const row = () => screen.getByRole("button", { name: /^Strong/ });

describe("ExternalImportRows", () => {
  beforeEach(() => {
    readiness.block = null;
    readiness.modules = [];
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("відкриває імпорт Strong і прибирає його після закриття", async () => {
    render(<ExternalImportRows />);
    fireEvent.click(row());
    fireEvent.click(await screen.findByText("закрити імпорт"));
    expect(screen.queryByText("закрити імпорт")).toBeNull();
  });

  it("на запит із Фізрука відкриває імпорт сам, але один раз", async () => {
    requestStrongImport();
    render(<ExternalImportRows />);
    expect(await screen.findByText("закрити імпорт")).toBeInTheDocument();
    expect(isStrongImportRequested()).toBe(false);

    cleanup();
    render(<ExternalImportRows />);
    expect(screen.queryByText("закрити імпорт")).toBeNull();
  });

  it("чекає готовності самого Фізрука, а не всіх модулів", () => {
    vi.useFakeTimers();
    readiness.block = "loading";
    render(<ExternalImportRows />);
    expect(row()).toBeDisabled();
    expect(screen.getByText(t.waitingLoad)).toBeInTheDocument();

    readiness.block = "sync";
    act(() => void vi.advanceTimersByTime(500));
    expect(row()).toBeDisabled();
    expect(screen.getByText(t.waitingSync)).toBeInTheDocument();

    readiness.block = null;
    act(() => void vi.advanceTimersByTime(500));
    expect(row()).toBeEnabled();
    expect(screen.getByText(t.strongCaption)).toBeInTheDocument();
    expect(new Set(readiness.modules)).toEqual(new Set(["fizruk"]));
  });

  it("пояснює, чому імпорт Strong недоступний у тимчасовому сховищі", () => {
    readiness.block = "storage";
    requestStrongImport();
    render(<ExternalImportRows />);

    expect(row()).toBeDisabled();
    expect(screen.getByText(/Сховище браузера не відкрилось/)).toBeVisible();
    expect(screen.queryByText(t.waitingLoad)).not.toBeInTheDocument();
    expect(screen.queryByText("закрити імпорт")).not.toBeInTheDocument();
  });
});
